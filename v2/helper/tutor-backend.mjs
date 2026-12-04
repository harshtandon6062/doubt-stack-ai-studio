// Single Tutor backend dividing line for Doubt Stack v2.
// Callers hand over { key, lessonId, doubtId, turnId, attempt, cwd, question, source,
// snapshotFile, path, anchor, history, model, effort, systemPrompt } and receive a typed
// event stream (start, first, text, thinking, tool, tool_result, tool_error, permission,
// limits, done, error).
//
// This implementation runs the pinned `claude` binary on the student's Pro subscription with
// DISABLE_AUTOUPDATER=1, DISABLE_COMPACT=1, and CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1,
// capping warm processes at 4 with 10-minute idle eviction and rebuilding from saved Turns
// after eviction or settings change. Other backends can implement the exact same shape.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { TUTOR_PROMPT, buildFirstMessage } from './prompt.mjs';

const TOOLS = 'WebSearch,WebFetch,Read,Glob,Grep';
const DEFAULT_SETTINGS = {
  permissions: {
    allow: ['WebSearch'],
    deny: [
      'Read(**/.env)', 'Read(**/.env.*)', 'Read(**/*.pem)', 'Read(**/*.key)',
      'Read(**/id_rsa*)', 'Read(**/id_ed25519*)', 'Read(**/.ssh/**)',
      'Read(**/.aws/**)', 'Read(**/.config/gh/**)', 'Read(**/.git-credentials)',
      'Read(**/.netrc)', 'Read(**/.npmrc)',
    ],
  },
};
const MODELS = new Set(['haiku', 'sonnet', 'opus']);
const EFFORTS = new Set(['low', 'medium', 'high']);
export const DEFAULT_MAX_LIVE = 4;
export const DEFAULT_IDLE_MS = 10 * 60 * 1000;

export function buildClaudeEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    DISABLE_AUTOUPDATER: '1',
    DISABLE_COMPACT: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

export function claudeArgs({ systemPrompt = TUTOR_PROMPT, model = 'sonnet', effort, settings = DEFAULT_SETTINGS } = {}) {
  const args = [
    '-p',
    '--restricted',
    '--strict-mcp-config',
    '--tools', TOOLS,
    '--system-prompt', systemPrompt,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool', 'stdio',
    '--settings', JSON.stringify(settings),
    '--no-session-persistence',
    '--disable-slash-commands',
    '--model', MODELS.has(model) ? model : 'sonnet',
  ];
  if (EFFORTS.has(effort)) args.push('--effort', effort);
  return args;
}

export function createTutorBackend({
  claudePath,
  log = () => {},
  env = process.env,
  maxLive = DEFAULT_MAX_LIVE,
  idleMs = DEFAULT_IDLE_MS,
  idleCheckMs = 60_000,
} = {}) {
  const live = new Map(); // key -> proc record
  const launchEnv = buildClaudeEnv(env);

  function emitTurn(rec, ev) {
    const turn = rec.turn;
    const base = turn ? { turnId: turn.turnId, attempt: turn.attempt } : {};
    rec.emit({ ...base, ...ev });
  }

  function spawnFor(key, { cwd, model, effort, systemPrompt }, emit) {
    const args = claudeArgs({ model, effort, systemPrompt });
    const t0 = Date.now();
    const isJsScript = /\.(?:m?js|cjs)$/i.test(String(claudePath || ''));
    const bin = isJsScript ? process.execPath : claudePath;
    const spawnArgs = isJsScript ? [claudePath, ...args] : args;
    const child = spawn(bin, spawnArgs, { cwd, env: launchEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    const rec = {
      key, child, cwd, model, effort,
      busy: false, turn: null, pending: new Map(),
      lastUsed: t0, spawnedAt: t0, emit, stderr: '',
    };
    live.set(key, rec);
    log(`spawn ${key} pid=${child.pid} model=${model} cwd=${cwd}`);

    child.stderr.on('data', (d) => { rec.stderr = (rec.stderr + d).slice(-4000); });
    child.on('error', (e) => {
      log(`spawn error ${key}: ${e.message}`);
      const turn = rec.turn;
      rec.busy = false;
      rec.turn = null;
      rec.emit({
        ev: 'error',
        turnId: turn?.turnId,
        attempt: turn?.attempt,
        message: `Couldn't start claude at ${claudePath}: ${e.message}. Run the helper's install script again.`,
      });
      if (live.get(key) === rec) live.delete(key);
    });
    child.on('exit', (code, sig) => {
      log(`exit ${key} code=${code} sig=${sig}`);
      if (live.get(key) === rec) live.delete(key);
      if (rec.busy) {
        const turn = rec.turn;
        rec.busy = false;
        rec.turn = null;
        const hint = /login|log in|not logged/i.test(rec.stderr) ? ' Run `claude` in a terminal and log in, then try again.' : '';
        rec.emit({
          ev: 'error',
          turnId: turn?.turnId,
          attempt: turn?.attempt,
          message: `claude stopped (exit ${code ?? sig}) before finishing.${hint}`,
          text: turn?.text || '',
          stderr: rec.stderr.slice(-800),
        });
      }
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      onMessage(rec, m);
    });
    return rec;
  }

  function onMessage(rec, m) {
    const turn = rec.turn;
    const now = Date.now();
    if (m.type === 'system' && m.subtype === 'init') {
      if (turn && !turn.initAt) turn.initAt = now;
      rec.sessionModel = m.model;
      return;
    }
    if (m.type === 'rate_limit_event') {
      const i = m.rate_limit_info || {};
      rec.emit({ ev: 'limits', status: i.status, window: i.rateLimitType, utilization: i.utilization, resetsAt: i.resetsAt });
      return;
    }
    if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
      const toolName = m.request.tool_name;
      // Defense in depth: WebSearch runs automatically without asking.
      if (toolName === 'WebSearch') {
        const response = { behavior: 'allow', updatedInput: m.request.input };
        rec.child.stdin.write(JSON.stringify({
          type: 'control_response',
          response: { subtype: 'success', request_id: m.request_id, response },
        }) + '\n');
        return;
      }
      // WebFetch and other gated tools prompt in extension-owned side panel UI.
      rec.pending.set(m.request_id, {
        input: m.request.input,
        tool: toolName,
        turnId: turn?.turnId,
        attempt: turn?.attempt,
      });
      emitTurn(rec, {
        ev: 'permission',
        requestId: m.request_id,
        tool: toolName,
        input: m.request.input,
        description: m.request.description,
      });
      return;
    }
    if (!turn) return;
    if (m.type === 'stream_event') {
      const e = m.event;
      if (e.type === 'content_block_start' && e.content_block?.type === 'text' && turn.text) {
        turn.text += '\n\n';
        emitTurn(rec, { ev: 'text', text: '\n\n' });
      } else if (e.type === 'content_block_delta') {
        if (!turn.firstDeltaAt) turn.firstDeltaAt = now;
        if (e.delta?.type === 'text_delta') {
          if (!turn.firstTextAt) {
            turn.firstTextAt = now;
            emitTurn(rec, { ev: 'first', ms: now - turn.sentAt, warm: turn.warm });
          }
          turn.text += e.delta.text;
          emitTurn(rec, { ev: 'text', text: e.delta.text });
        } else if (e.delta?.type === 'thinking_delta') {
          emitTurn(rec, { ev: 'thinking', text: e.delta.thinking || '' });
        }
      }
      return;
    }
    if (m.type === 'assistant') {
      for (const c of m.message?.content || []) {
        if (c.type === 'tool_use') {
          turn.tools.push({ id: c.id, name: c.name, input: c.input });
          emitTurn(rec, { ev: 'tool', id: c.id, name: c.name, input: c.input });
        }
      }
      return;
    }
    if (m.type === 'user') {
      for (const c of m.message?.content || []) {
        if (c.type === 'tool_result') {
          const text = String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content));
          if (c.is_error) {
            emitTurn(rec, { ev: 'tool_error', toolUseId: c.tool_use_id, message: text.slice(0, 300) });
          } else {
            emitTurn(rec, { ev: 'tool_result', toolUseId: c.tool_use_id, content: text.slice(0, 500) });
          }
        }
      }
      return;
    }
    if (m.type === 'result') {
      rec.busy = false;
      rec.lastUsed = now;
      rec.turn = null;
      rec.pending.clear();
      const u = m.usage || {};
      const timing = {
        warm: turn.warm,
        sentToInitMs: turn.initAt ? turn.initAt - turn.sentAt : null,
        firstDeltaMs: turn.firstDeltaAt ? turn.firstDeltaAt - turn.sentAt : null,
        firstTextMs: turn.firstTextAt ? turn.firstTextAt - turn.sentAt : null,
        totalMs: now - turn.sentAt,
      };
      const usage = {
        input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
        output: u.output_tokens || 0,
        webSearches: u.server_tool_use?.web_search_requests || 0,
        costUsd: m.total_cost_usd,
      };
      log(`done ${rec.key} subtype=${m.subtype} is_error=${!!m.is_error} ${JSON.stringify(timing)} ${JSON.stringify(usage)}`);
      // Check both subtype and is_error: API errors can arrive with subtype: "success", is_error: true.
      const isApiError = !!m.is_error;
      if ((m.subtype === 'success' && !isApiError) || turn.stopped) {
        rec.emit({
          ev: 'done',
          turnId: turn.turnId,
          attempt: turn.attempt,
          text: turn.text || m.result || '',
          stopped: !!turn.stopped,
          timing,
          usage,
          model: rec.sessionModel,
          tools: turn.tools,
        });
      } else {
        const detail = (m.errors || []).join(' ') || (isApiError && m.result ? String(m.result) : '');
        rec.emit({
          ev: 'error',
          turnId: turn.turnId,
          attempt: turn.attempt,
          message: `The tutor couldn't finish (${m.subtype || 'error'}). ${detail}`.trim(),
          text: turn.text,
          timing,
        });
      }
    }
  }

  function evictIfNeeded() {
    const idle = [...live.values()].filter((r) => !r.busy).sort((a, b) => a.lastUsed - b.lastUsed);
    while (live.size >= maxLive && idle.length) {
      kill(idle.shift().key, 'too many warm processes');
    }
  }

  function kill(key, why) {
    const r = live.get(key);
    if (!r) return;
    log(`kill ${key}: ${why}`);
    live.delete(key);
    r.busy = false;
    r.turn = null;
    try { r.child.stdin.end(); } catch {}
    setTimeout(() => { try { r.child.kill('SIGTERM'); } catch {} }, 1500).unref();
  }

  function evictIdle(now = Date.now()) {
    for (const r of [...live.values()]) {
      if (!r.busy && now - r.lastUsed > idleMs) kill(r.key, 'idle');
    }
  }

  const idleTimer = setInterval(() => evictIdle(), idleCheckMs);
  idleTimer.unref();

  return {
    ask(req, emit) {
      let rec = live.get(req.key);
      if (rec?.busy) {
        return emit({
          ev: 'error',
          turnId: req.turnId,
          attempt: req.attempt || 1,
          busy: true,
          message: 'This doubt is still answering. Wait for it or press Stop.',
        });
      }
      if (rec && (rec.model !== req.model || rec.effort !== req.effort)) {
        kill(req.key, 'settings changed');
        rec = null;
      }
      const warm = !!rec;
      if (!rec) {
        evictIfNeeded();
        rec = spawnFor(req.key, req, emit);
      }
      rec.emit = emit;
      const content = req.contentBlocks || (warm ? req.question : buildFirstMessage(req));
      rec.busy = true;
      rec.turn = {
        turnId: req.turnId || null,
        attempt: req.attempt || 1,
        lessonId: req.lessonId,
        doubtId: req.doubtId,
        sentAt: Date.now(),
        warm,
        text: '',
        tools: [],
        initAt: null,
        firstDeltaAt: null,
        firstTextAt: null,
      };
      emitTurn(rec, { ev: 'start', warm, pid: rec.child.pid });
      rec.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    },
    permissionReply(key, requestId, allow, turnId = null) {
      const r = live.get(key);
      if (!r || !r.pending.has(requestId)) return false;
      const entry = r.pending.get(requestId);
      if (turnId && entry.turnId && entry.turnId !== turnId) return false;
      r.pending.delete(requestId);
      const response = allow
        ? { behavior: 'allow', updatedInput: entry.input }
        : { behavior: 'deny', message: 'The student denied this.' };
      r.child.stdin.write(JSON.stringify({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response },
      }) + '\n');
      return true;
    },
    stop(key, turnId = null) {
      const r = live.get(key);
      if (!r?.busy) return false;
      if (turnId && r.turn?.turnId && r.turn.turnId !== turnId) return false;
      r.turn.stopped = true;
      r.child.stdin.write(JSON.stringify({
        type: 'control_request',
        request_id: 'int-' + crypto.randomUUID(),
        request: { subtype: 'interrupt' },
      }) + '\n');
      return true;
    },
    isRunning(key, turnId = null, attempt = null) {
      const r = live.get(key);
      if (!r?.busy || !r.turn) return false;
      if (turnId && r.turn.turnId && r.turn.turnId !== turnId) return false;
      if (attempt != null && r.turn.attempt != null && Number(r.turn.attempt) !== Number(attempt)) return false;
      return true;
    },
    activeTurns() {
      const out = [];
      for (const r of live.values()) {
        if (r.busy && r.turn) {
          out.push({
            key: r.key,
            lessonId: r.turn.lessonId,
            doubtId: r.turn.doubtId,
            turnId: r.turn.turnId,
            attempt: r.turn.attempt,
            text: r.turn.text,
            tools: [...r.turn.tools],
          });
        }
      }
      return out;
    },
    forget(key) { kill(key, 'forgotten'); },
    evictIdle,
    closeAll() {
      clearInterval(idleTimer);
      for (const k of [...live.keys()]) kill(k, 'helper closing');
    },
    liveCount: () => live.size,
  };
}
