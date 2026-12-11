// Single Tutor backend dividing line for Doubt Stack v2.
// Callers hand over { key, lessonId, doubtId, turnId, attempt, cwd, question, source,
// snapshotFile, path, anchor, history, model, effort, systemPrompt, contentBlocks,
// canReuseWarm, buildColdContent, buildWarmContent, onWarmCommit } and receive a typed
// event stream (start, first, text, thinking, tool, tool_result, tool_error, permission,
// limits, done, error).
//
// This implementation runs the pinned `claude` binary on the student's Pro subscription with
// DISABLE_AUTOUPDATER=1, DISABLE_COMPACT=1, and CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1,
// defaulting to Sonnet 5.5, capping warm processes at 4 with 10-minute idle eviction,
// rebuilding cleanly on settings/prefix invalidation or HTTP 400 cache-marker errors,
// and parsing one-line Takeaways on Turn completion.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  TUTOR_PROMPT,
  buildFirstMessage,
  parseTakeaway,
  extractSources,
  stripCacheMarkers,
} from './prompt.mjs';
import { prepareSandbox, inspectSandboxHost, normalizeDomain, readDomainDecisions, saveDomainDecision, PACKAGE_DOMAINS, scratchState } from './bash-sandbox.mjs';
import { stripGitHubTokensFromEnv } from './github.mjs';

export const DEFAULT_TOOLS = 'WebSearch,WebFetch,Read,Glob,Grep';
export const BTW_TOOLS = 'WebSearch,WebFetch';
const TOOLS = DEFAULT_TOOLS;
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

// Closed provider/name pairs. Unknown names fail closed, including tools whose
// descriptions claim they are read-only. Add aliases only after verifying their API.
const CONNECTOR_TOOLS = {
  gmail: { server: 'claude_ai_Gmail', tools: ['gmail_search_messages', 'gmail_read_message', 'gmail_read_thread', 'gmail_list_labels'] },
  drive: { server: 'claude_ai_Google_Drive', tools: ['search', 'fetch', 'google_drive_search', 'google_drive_fetch'] },
  calendar: { server: 'claude_ai_Google_Calendar', tools: ['gcal_list_calendars', 'gcal_list_events', 'gcal_get_event', 'gcal_find_my_free_time', 'gcal_find_meeting_times'] },
  sheets: { server: 'claude_ai_Google_Sheets', tools: ['gsheets_get_spreadsheet', 'gsheets_read_range', 'gsheets_list_spreadsheets'] },
  docs: { server: 'claude_ai_Claude_Docs', tools: ['search', 'fetch'] },
};
export function normalizeConnectors(value) {
  return [...new Set((Array.isArray(value) ? value : []).filter(id => Object.hasOwn(CONNECTOR_TOOLS, id)))].sort();
}
function connectorToolNames(connectors) {
  return connectors.flatMap(id => CONNECTOR_TOOLS[id].tools.map(name => `mcp__${CONNECTOR_TOOLS[id].server}__${name}`));
}
const quoteArg = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
function optInSettings(settings, connectors, subagents) {
  if (!connectors.length && !subagents) return settings;
  const command = `${quoteArg(process.execPath)} ${quoteArg(fileURLToPath(new URL('./approval-hook.mjs', import.meta.url)))}`;
  return { ...settings, permissions: { ...settings.permissions,
    ask: [...(settings.permissions?.ask || []), ...connectorToolNames(connectors), ...(subagents ? ['Agent'] : [])],
  }, hooks: { ...settings.hooks, PreToolUse: [...(settings.hooks?.PreToolUse || []), {
    matcher: 'mcp__.*|Agent', hooks: [{ type: 'command', command }],
  }] } };
}

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
const MODEL_RE = /^[a-zA-Z0-9._:-]{1,64}$/;
const EFFORTS = new Set(['low', 'medium', 'high']);
export const DEFAULT_MAX_LIVE = 4;
export const DEFAULT_IDLE_MS = 10 * 60 * 1000;

export function normalizeModel(model) {
  const m = String(model || '').trim();
  return MODEL_RE.test(m) ? m : DEFAULT_MODEL;
}

export function normalizeEffort(effort) {
  const e = String(effort || '').trim().toLowerCase();
  return EFFORTS.has(e) ? e : '';
}

export function isCacheMarker400Error(m) {
  const isErr = !!m?.is_error || (m?.subtype && m.subtype !== 'success');
  if (!isErr) return false;
  const detail = [...(m?.errors || []), m?.result || ''].join(' ');
  return /\b400\b/.test(detail) && /cache[_\s-]?control|cache\s*breakpoint|ephemeral/i.test(detail);
}

export function buildClaudeEnv(baseEnv = process.env) {
  return {
    ...stripGitHubTokensFromEnv(baseEnv),
    DISABLE_AUTOUPDATER: '1',
    DISABLE_COMPACT: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

export function claudeArgs({ systemPrompt = TUTOR_PROMPT, model = DEFAULT_MODEL, effort = '', settings = DEFAULT_SETTINGS, tools = TOOLS, connectors = [], subagents = false } = {}) {
  const resolvedModel = normalizeModel(model);
  const resolvedEffort = normalizeEffort(effort);
  const resolvedTools = typeof tools === 'string' ? tools : TOOLS;
  const args = [
    '-p',
    '--restricted',
    '--setting-sources', '',
    ...(connectors.length ? [] : ['--strict-mcp-config']),
    '--tools', resolvedTools,
    '--system-prompt', systemPrompt,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool', 'stdio',
    '--settings', JSON.stringify(settings),
    '--no-session-persistence',
    '--disable-slash-commands',
    '--model', resolvedModel,
  ];
  if (connectors.length || subagents) args.push('--permission-mode', 'manual');
  if (subagents) args.push('--forward-subagent-text', '--agents', JSON.stringify({
    'doubt-verifier': { description: 'Read-only verification within the current Lesson and its approved attachments.',
      prompt: 'Verify the assigned question. Inherit the parent directory and secret-file boundaries. Connector reads always require side-panel approval. Return a concise finding; never write or send anything.',
      tools: [...resolvedTools.split(',').filter(t => t !== 'Agent'), ...connectorToolNames(connectors)],
      model: 'inherit', omitClaudeMd: true,
      disallowedTools: ['Bash', 'Write', 'Edit', 'NotebookEdit', 'Agent'], permissionMode: 'default',
    },
  }));
  if (resolvedEffort) args.push('--effort', resolvedEffort);
  return args;
}

export function createTutorBackend({
  claudePath,
  sandboxHost = inspectSandboxHost,
  log = () => {},
  env = process.env,
  maxLive = DEFAULT_MAX_LIVE,
  idleMs = DEFAULT_IDLE_MS,
  idleCheckMs = 60_000,
} = {}) {
  const networkPending = new Map();
  const live = new Map(); // key -> proc record
  const launchEnv = buildClaudeEnv(env);

  function emitTurn(rec, ev) {
    const turn = rec.turn;
    const base = turn ? { turnId: turn.turnId, attempt: turn.attempt } : {};
    const tool = ev.tool || ev.name;
    const redacted = String(tool || '').startsWith('mcp__') && ev.ev !== 'permission';
    rec.emit({ ...base, ...ev, ...(redacted && ev.input ? { input: { redacted: true } } : {}) });
  }

  function spawnFor(key, { cwd, model, effort, systemPrompt, tools = TOOLS, settings = DEFAULT_SETTINGS, sandbox = null, sandboxPolicy = null, connectors = [], subagents = false }, emit) {
    if (sandbox) {
      settings = { ...settings, ...sandbox.settings, permissions: { ...settings.permissions, ask: [...new Set([...(settings.permissions?.ask || []), 'Bash'])] } };
      cwd = sandbox.cwd;
    }
    const settingsJson = JSON.stringify(settings);
    const args = claudeArgs({ model, effort, systemPrompt, tools, settings, connectors, subagents });
    const t0 = Date.now();
    const isJsScript = /\.(?:m?js|cjs)$/i.test(String(claudePath || ''));
    const bin = isJsScript ? process.execPath : claudePath;
    const spawnArgs = isJsScript ? [claudePath, ...args] : args;
    const child = spawn(bin, spawnArgs, { cwd, env: sandbox?.env || launchEnv, detached: !!sandbox, stdio: ['pipe', 'pipe', 'pipe'] });
    const rec = {
      key, child, cwd, sandbox, sandboxPolicy, model, effort, systemPrompt, tools, settings, settingsJson, connectors, subagents,
      mcpReady: !connectors.length, mcpStartedAt: t0, statusRequest: null, readinessTimer: null,
      warmMeta: null,
      busy: false, turn: null, pending: new Map(), children: new Map(), agentParents: new Map(),
      lastUsed: t0, spawnedAt: t0, emit, stderr: '',
    };
    live.set(key, rec);
    log(`spawn ${key} pid=${child.pid} model=${model} effort=${effort || 'default'} tools=${tools} cwd=${cwd}`);

    child.stderr.on('data', (d) => { rec.stderr = (rec.stderr + d).slice(-4000); });
    child.on('error', (e) => {
      log(`spawn error ${key}: ${e.message}`);
      sandbox?.cleanup();
      cancelNetwork(rec);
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
      if (sandbox) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} sandbox.cleanup(); }
      cancelNetwork(rec);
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
          message: `claude stopped (exit ${code ?? sig}) before finishing.${hint}${sandbox ? ' Bash stayed fail-closed. Open Setup / diagnostics to check bubblewrap/AppArmor.' : ''}`,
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

  function sendContent(rec, content) {
    rec.queuedContent = content;
    if (rec.mcpReady) {
      rec.queuedContent = null;
      rec.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    } else {
      requestMcpStatus(rec);
    }
  }

  function requestMcpStatus(rec) {
    if (!rec.busy || rec.statusRequest) return;
    if (Date.now() - rec.mcpStartedAt > Number(env.DOUBTSTACK_MCP_TIMEOUT_MS || 10000)) {
      onMessage(rec, { type: 'result', subtype: 'error', errors: ['Connectors did not become ready. Check their connection in Claude and try again.'] });
      kill(rec.key, 'MCP readiness failed');
      return;
    }
    rec.statusRequest = 'mcp-' + crypto.randomUUID();
    rec.child.stdin.write(JSON.stringify({ type: 'control_request', request_id: rec.statusRequest, request: { subtype: 'mcp_status' } }) + '\n');
    // Keep this id until its reply; a slow reply must not be superseded by a poll.
    const remaining = Number(env.DOUBTSTACK_MCP_TIMEOUT_MS || 10000) - (Date.now() - rec.mcpStartedAt);
    rec.readinessTimer = setTimeout(() => {
      onMessage(rec, { type: 'result', subtype: 'error', errors: ['Connectors did not become ready. Check their connection in Claude and try again.'] });
      kill(rec.key, 'MCP readiness timed out');
    }, Math.max(1, remaining));
  }

  function rebuildWithoutCacheMarkers(oldRec, turn) {
    const req = turn.req;
    const emit = oldRec.emit;
    const key = oldRec.key;
    log(`cache-marker 400 on ${key}; restarting and rebuilding cleanly without caller markers`);
    kill(key, 'cache-marker 400 rebuild');

    evictIfNeeded();
    const fresh = spawnFor(key, {
      cwd: oldRec.cwd,
      model: oldRec.model,
      effort: oldRec.effort,
      systemPrompt: oldRec.systemPrompt,
      tools: oldRec.tools,
      settings: oldRec.settings,
      sandboxPolicy: oldRec.sandboxPolicy,
      sandbox: oldRec.sandbox ? prepareSandbox({ lessonDir: oldRec.sandbox.lessonDir, policy: oldRec.sandboxPolicy, claudePath, env, inspect: () => oldRec.sandbox.host }) : null,
      connectors: oldRec.connectors, subagents: oldRec.subagents,
    }, emit);

    fresh.lessonCwd = oldRec.lessonCwd; fresh.policyKey = oldRec.policyKey; fresh.baseSettingsJson = oldRec.baseSettingsJson; fresh.requestTools = oldRec.requestTools;
    let content;
    let nextWarmMeta = null;
    if (typeof req.buildColdContent === 'function') {
      const built = req.buildColdContent({ disableCacheMarkers: true });
      content = stripCacheMarkers(built.content);
      nextWarmMeta = { ...(built.nextWarmMeta || {}), cacheMarkersDisabled: true };
    } else if (Array.isArray(req.contentBlocks)) {
      content = stripCacheMarkers(req.contentBlocks);
      nextWarmMeta = { cacheMarkersDisabled: true };
    } else {
      content = buildFirstMessage(req);
      nextWarmMeta = { cacheMarkersDisabled: true };
    }

    fresh.busy = true;
    fresh.turn = {
      turnId: turn.turnId,
      attempt: turn.attempt,
      lessonId: turn.lessonId,
      doubtId: turn.doubtId,
      req,
      pendingWarmMeta: nextWarmMeta,
      sentAt: Date.now(),
      warm: false,
      text: '',
      tools: [],
      initAt: null,
      firstDeltaAt: null,
      firstTextAt: null,
      retriedWithoutMarkers: true,
      cacheMarkerFallback: true,
      scratchBefore: fresh.sandbox ? scratchState(fresh.sandbox.cwd) : null,
    };

    req.onContentBuilt?.({ systemPrompt: oldRec.systemPrompt, content, warm: false });
    sendContent(fresh, content);
  }

  function emitTurnFor(turn, rec, ev) {
    rec.emit({ turnId: turn.turnId, attempt: turn.attempt, ...ev });
  }
  function boundedBashInput(input) {
    return { ...input, run_in_background: false, timeout: Math.min(120000, Math.max(1, Number(input.timeout) || 120000)),
      command: `/usr/bin/prlimit --as=17179869184 --cpu=120 -- /bin/bash -c ${quoteArg(input.command || '')}` };
  }
  function respond(rec, requestId, tool, input, allow, reason, domain = null, correlation = {}) {
    const response = allow ? { behavior: 'allow', updatedInput: tool === 'Bash' ? boundedBashInput(input) : input,
      ...(domain ? { updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'WebFetch', ruleContent: `domain:${domain}` }], behavior: 'allow', destination: 'session' }] } : {}) }
      : { behavior: 'deny', message: reason };
    if (!rec.child.stdin.destroyed) rec.child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } }) + '\n');
    emitTurn(rec, { ...correlation, ev: 'decision', requestId, tool, input, decision: allow ? 'allow' : 'deny', source: 'sandbox', reason });
  }
  function resolveNetwork(key, allow, persist) {
    const group = networkPending.get(key);
    if (!group) return;
    if (persist) {
      try { saveDomainDecision(group.lessonDir, group.host, allow); }
      catch { allow = false; } // A failed durable decision never grants access.
    }
    networkPending.delete(key);
    for (const { rec, id, input } of group.waiters) {
      rec.pending.delete(id);
      respond(rec, id, 'SandboxNetworkAccess', input, allow, allow ? 'Domain approved for this Lesson' : 'Network blocked: domain not approved', group.host);
    }
  }
  function cancelNetwork(rec) {
    for (const [key, group] of networkPending) {
      if (group.waiters.some(w => w.rec === rec)) resolveNetwork(key, false, false);
    }
  }
  function handleSandboxRequest(rec, m) {
    const tool = m.request.tool_name, input = m.request.input || {}, id = m.request_id;
    if ((tool === 'Bash' || tool === 'SandboxNetworkAccess') && (m.request.parent_tool_use_id || m.parent_tool_use_id || m.request.agent_id || m.agent_id)) {
      respond(rec, id, tool, input, false, 'Verification children are read-only; Bash and direct network are disabled', null, { toolUseId: m.request.tool_use_id || null, parentToolUseId: m.request.parent_tool_use_id || m.parent_tool_use_id || null, agentId: m.request.agent_id || m.agent_id || null }); return true;
    }
    if (tool === 'Bash') {
      if (!rec.sandbox) { respond(rec, id, tool, input, false, 'Sandboxed Bash is off'); return true; }
      if (input.dangerouslyDisableSandbox) { respond(rec, id, tool, input, false, 'Unsandboxed commands are disabled'); return true; }
      input.run_in_background = false;
      input.timeout = Math.min(120000, Math.max(1, Number(input.timeout) || 120000));
      // Shell programs can hide an install behind eval or another script. With registry
      // access enabled, every Bash invocation requires approval, covering all installs.
      if (rec.sandbox.confined && !rec.sandboxPolicy.packages) {
        respond(rec, id, tool, input, true, 'Confined Bash; 120-second timeout and inherited memory/CPU limits'); return true;
      }
      m.request.description = rec.sandboxPolicy.packages ? 'Package installs enabled: review this command and its scratch/ destination.' : 'Read confinement could not be verified: review this command.';
      return false;
    }
    if (tool !== 'SandboxNetworkAccess') return false;
    const host = normalizeDomain(input.host);
    if (!rec.sandbox || !host) { respond(rec, id, tool, input, false, 'Network blocked: Bash off or invalid domain'); return true; }
    const policy = rec.sandboxPolicy;
    if (policy.packages && PACKAGE_DOMAINS.includes(host)) { respond(rec, id, tool, input, true, 'Package registry (command approval required)', host); return true; }
    if (!policy.internet) { respond(rec, id, tool, input, false, 'Network blocked: Internet in Bash is off'); return true; }
    const cached = readDomainDecisions(rec.sandbox.lessonDir)[host];
    if (typeof cached === 'boolean') { respond(rec, id, tool, input, cached, cached ? 'Domain approved for this Lesson' : 'Network blocked: domain not approved', host); return true; }
    const key = rec.sandbox.lessonDir + ':' + host;
    const existing = networkPending.get(key);
    rec.pending.set(id, { input, tool, turnId: rec.turn?.turnId, networkKey: key });
    if (existing) existing.waiters.push({ rec, id, input });
    else {
      networkPending.set(key, { lessonDir: rec.sandbox.lessonDir, host, waiters: [{ rec, id, input }] });
      emitTurn(rec, { ev: 'permission', requestId: id, tool, input,
        description: 'Internet in Bash: remember Allow or Deny for this domain in this Lesson.',
        privacyWarning: rec.sandboxPolicy.privacy !== 'public' ? 'Private Lesson: this connection can send private Lesson content to this domain.' : '' });
    }
    return true;
  }

  function onMessage(rec, m) {
    const turn = rec.turn;
    const now = Date.now();
    if (m.type === 'control_response' && m.response?.request_id === rec.statusRequest) {
      clearTimeout(rec.readinessTimer);
      rec.statusRequest = null;
      const servers = m.response?.response?.mcpServers;
      const ready = m.response?.subtype === 'success' && Array.isArray(servers)
        && rec.connectors.every(id => servers.some(s => String(s.name || '').replace(/[^a-zA-Z0-9_-]/g, '_') === CONNECTOR_TOOLS[id].server && s.status === 'connected'));
      if (ready) { rec.mcpReady = true; sendContent(rec, rec.queuedContent); }
      else rec.readinessTimer = setTimeout(() => requestMcpStatus(rec), 50);
      return;
    }
    if (m.type === 'system' && m.subtype === 'init') {
      if (turn && !turn.initAt) turn.initAt = now;
      rec.sessionModel = m.model;
      return;
    }
    if (m.type === 'system' && m.subtype === 'task_started' && turn && ['local_agent', 'remote_agent'].includes(m.task_type)) {
      rec.children.delete(m.tool_use_id);
      rec.children.set(m.task_id, m.tool_use_id);
      rec.agentParents.set(m.task_id, m.tool_use_id);
      emitTurn(rec, { ev: 'agent_status', agentId: m.task_id, toolUseId: m.tool_use_id, status: 'running' });
      return;
    }
    if (m.type === 'system' && m.subtype === 'task_notification' && rec.children.has(m.task_id)) {
      rec.children.delete(m.task_id);
      emitTurn(rec, { ev: 'agent_status', agentId: m.task_id, toolUseId: m.tool_use_id || rec.agentParents.get(m.task_id), status: m.status });
      if (!rec.children.size && turn?.parentResult) onMessage(rec, turn.parentResult);
      return;
    }
    if (m.type === 'system' && m.subtype === 'background_tasks_changed' && turn && Array.isArray(m.tasks)) {
      // This is the authoritative live set, including recovery after missed task events.
      rec.children = new Map(m.tasks.filter(t => !t.ambient && ['local_agent', 'remote_agent'].includes(t.task_type))
        .map(t => [t.task_id, rec.agentParents.get(t.task_id) || null]));
      if (!rec.children.size && turn.parentResult) onMessage(rec, turn.parentResult);
      return;
    }
    if (m.agent_id && !m.parent_tool_use_id) m = { ...m, parent_tool_use_id: rec.agentParents.get(m.agent_id) || null };
    if (m.type === 'rate_limit_event') {
      const i = m.rate_limit_info || {};
      rec.emit({ ev: 'limits', status: i.status, window: i.rateLimitType, utilization: i.utilization, resetsAt: i.resetsAt });
      return;
    }
    if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
      const toolName = m.request.tool_name;
      if (!turn) {
        rec.child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'No active Doubt Turn.' } } }) + '\n');
        return;
      }
      const correlation = { toolUseId: m.request.tool_use_id || null, parentToolUseId: m.request.parent_tool_use_id || m.parent_tool_use_id || null, agentId: m.request.agent_id || m.agent_id || null };
      let backendVerdict;
      if (String(toolName).startsWith('mcp__')) {
        backendVerdict = connectorToolNames(rec.connectors).includes(toolName)
          ? { action: 'prompt', reason: 'Connector reads require approval for every call' }
          : { action: 'deny', reason: 'Connector is disabled or tool is not on the read-only allowlist' };
      } else if (toolName === 'Agent') {
        backendVerdict = rec.subagents && m.request.input?.subagent_type === 'doubt-verifier' && !correlation.parentToolUseId && !correlation.agentId
          ? { action: 'allow', reason: 'Enabled read-only verification agent' }
          : { action: 'deny', reason: 'Subagents are disabled or this child policy is not allowed' };
      }
      if (backendVerdict?.action === 'deny' || backendVerdict?.action === 'allow') {
        const allow = backendVerdict.action === 'allow';
        if (!allow && toolName === 'Agent') rec.children.delete(m.request.tool_use_id);
        rec.child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id,
          response: allow ? { behavior: 'allow', updatedInput: m.request.input } : { behavior: 'deny', message: backendVerdict.reason } } }) + '\n');
        emitTurn(rec, { ev: 'decision', requestId: m.request_id, tool: toolName, input: m.request.input,
          decision: allow ? 'allow' : 'deny', source: 'policy', reason: backendVerdict.reason, ...correlation });
        return;
      }
      if (handleSandboxRequest(rec, m)) return;
      // Defense in depth: WebSearch runs automatically without asking.
      if (toolName === 'WebSearch') {
        const response = { behavior: 'allow', updatedInput: m.request.input };
        rec.child.stdin.write(JSON.stringify({
          type: 'control_response',
          response: { subtype: 'success', request_id: m.request_id, response },
        }) + '\n');
        emitTurn(rec, {
          ...correlation, ev: 'decision',
          requestId: m.request_id,
          tool: toolName,
          input: m.request.input,
          decision: 'allow',
          source: 'policy',
          reason: 'WebSearch always runs automatically',
        });
        return;
      }
      if (toolName !== 'Bash' && !backendVerdict && typeof turn?.req?.evaluateToolRequest === 'function') {
        const verdict = turn.req.evaluateToolRequest({
          tool: toolName,
          input: m.request.input,
          requestId: m.request_id,
          description: m.request.description,
        });
        if (verdict?.action === 'allow') {
          const response = { behavior: 'allow', updatedInput: m.request.input };
          rec.child.stdin.write(JSON.stringify({
            type: 'control_response',
            response: { subtype: 'success', request_id: m.request_id, response },
          }) + '\n');
          emitTurn(rec, {
            ...correlation, ev: 'decision',
            requestId: m.request_id,
            tool: toolName,
            input: m.request.input,
            decision: 'allow',
            source: verdict.source || 'policy',
            reason: verdict.reason || '',
          });
          return;
        }
        if (verdict?.action === 'deny') {
          const denyMsg = verdict.message || 'Blocked by Doubt Stack policy.';
          const response = { behavior: 'deny', message: denyMsg };
          rec.child.stdin.write(JSON.stringify({
            type: 'control_response',
            response: { subtype: 'success', request_id: m.request_id, response },
          }) + '\n');
          emitTurn(rec, {
            ...correlation, ev: 'decision',
            requestId: m.request_id,
            tool: toolName,
            input: m.request.input,
            decision: 'deny',
            source: verdict.source || 'policy',
            reason: verdict.reason || denyMsg,
          });
          return;
        }
      }
      // WebFetch and other gated tools prompt in extension-owned side panel UI.
      rec.pending.set(m.request_id, {
        ...correlation,
        input: m.request.input,
        tool: toolName,
        turnId: turn?.turnId,
        attempt: turn?.attempt,
      });
      emitTurn(rec, {
        ...correlation,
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
      // Forwarded child prose must never become the parent's answer or thinking.
      if (m.parent_tool_use_id || m.agent_id) return;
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
          if (c.name === 'Agent' && c.input?.run_in_background && rec.subagents) rec.children.set(c.id, c.id);
          const input = String(c.name).startsWith('mcp__') ? { redacted: true } : c.input;
          turn.tools.push({ id: c.id, name: c.name, input, parentToolUseId: m.parent_tool_use_id || null, agentId: m.agent_id || null });
          emitTurn(rec, {
            ev: 'tool',
            id: c.id,
            name: c.name,
            input,
            agentId: m.agent_id || null,
            parentToolUseId: m.parent_tool_use_id || null,
          });
        }
      }
      return;
    }
    if (m.type === 'user') {
      for (const c of m.message?.content || []) {
        if (c.type === 'tool_result') {
          const tool = turn.tools.find(t => t.id === c.tool_use_id);
          const content = (String(tool?.name || '').startsWith('mcp__') || (tool?.name === 'Agent' && rec.connectors.length)) ? '[Connector result omitted; fetched on demand only]' : c.content;
          turn.req?.onToolResult?.({ toolUseId: c.tool_use_id, content, isError: !!c.is_error });
          const text = String(typeof content === 'string' ? content : JSON.stringify(content));
          if (tool?.name === 'Bash' && /403|network.*block|domain.*not.*allow|connection.*denied|could not resolve|name or service not known|network is unreachable|CONNECT tunnel failed/i.test(text)) {
            const command = String(tool.input?.command || '');
            const host = /https?:\/\/([^/\s:]+)/.exec(command)?.[1] || /(?:curl|wget)\s+([a-z0-9.-]+)/i.exec(command)?.[1] || null;
            emitTurn(rec, { ev: 'blocked_network', tool: 'Bash', host, reason: `Network blocked: ${command} (domain not approved)` });
          }
          const correlation = { parentToolUseId: m.parent_tool_use_id || tool?.parentToolUseId || null, agentId: m.agent_id || tool?.agentId || null };
          if (tool?.name === 'Agent' && c.is_error) rec.children.delete(c.tool_use_id);
          if (c.is_error) {
            emitTurn(rec, { ...correlation, ev: 'tool_error', toolUseId: c.tool_use_id, message: text.slice(0, 300) });
          } else {
            emitTurn(rec, { ...correlation, ev: 'tool_result', toolUseId: c.tool_use_id, content: text.slice(0, 500) });
          }
        }
      }
      return;
    }
    if (m.type === 'result') {
      if (m.parent_tool_use_id || m.agent_id) return;
      if (!turn.stopped && rec.children.size) { turn.parentResult = m; return; }
      // Automatic cache-marker HTTP 400 recovery: restart & rebuild cleanly without caller markers.
      if (!turn.stopped && !turn.retriedWithoutMarkers && isCacheMarker400Error(m)) {
        try { rebuildWithoutCacheMarkers(rec, turn); }
        catch (e) {
          kill(rec.key, 'cache-marker rebuild failed');
          emitTurnFor(turn, rec, { ev: 'error', message: `Couldn't restart the Tutor. ${e.message}`, text: turn.text });
        }
        return;
      }

      rec.busy = false;
      rec.lastUsed = now;
      rec.turn = null;
      cancelNetwork(rec);
      rec.pending.clear();
      if (rec.sandbox && turn.scratchBefore) {
        for (const [file, stamp] of scratchState(rec.sandbox.cwd)) if (turn.scratchBefore.get(file) !== stamp) emitTurnFor(turn, rec, { ev: 'scratch_write', path: file, tool: 'Bash' });
      }
      rec.children.clear();
      rec.agentParents.clear();
      const u = m.usage || {};
      const timing = {
        warm: turn.warm,
        cacheMarkerFallback: !!turn.cacheMarkerFallback,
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
        if (turn.pendingWarmMeta) {
          rec.warmMeta = turn.pendingWarmMeta;
        }
        if (typeof turn.req?.onWarmCommit === 'function' && rec.warmMeta) {
          rec.warmMeta = turn.req.onWarmCommit(rec.warmMeta) || rec.warmMeta;
        }
        const rawText = turn.text || m.result || '';
        const parsed = parseTakeaway(rawText);
        rec.emit({
          ev: 'done',
          turnId: turn.turnId,
          attempt: turn.attempt,
          text: parsed.text,
          takeaway: parsed.takeaway,
          sources: extractSources({ tools: turn.tools }),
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
    cancelNetwork(r);
    clearTimeout(r.readinessTimer);
    r.busy = false;
    r.turn = null;
    try { r.child.stdin.end(); } catch {}
    if (r.sandbox) {
      // Native-host shutdown exits shortly after closeAll: do not leave a detached
      // sandbox or its writable temp alias alive behind that exit.
      try { process.kill(-r.child.pid, 'SIGKILL'); } catch {}
      r.sandbox.cleanup();
      return;
    }
    setTimeout(() => { try { if (r.sandbox) process.kill(-r.child.pid, 'SIGTERM'); else r.child.kill('SIGTERM'); } catch {} }, 1500).unref();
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
      const model = normalizeModel(req.model);
      const effort = normalizeEffort(req.effort);
      const systemPrompt = req.systemPrompt ?? TUTOR_PROMPT;
      let tools = typeof req.tools === 'string' ? req.tools : TOOLS;
      if (req.mode !== 'btw' && req.subagents === true) tools += ',Agent';
      const connectors = req.mode === 'btw' ? [] : normalizeConnectors(req.connectors);
      const subagents = req.mode !== 'btw' && req.subagents === true;
      const settings = optInSettings(req.settings || DEFAULT_SETTINGS, connectors, subagents);
      const policy = req.mode !== 'btw' && req.sandboxPolicy?.enabled ? req.sandboxPolicy : null;
      const policyKey = JSON.stringify(policy);
      const settingsJson = JSON.stringify(settings);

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
      if (rec) {
        const settingsChanged = rec.model !== model
          || rec.effort !== effort
          || rec.systemPrompt !== systemPrompt
          || (rec.requestTools || rec.tools) !== tools
          || rec.lessonCwd !== req.cwd
          || rec.policyKey !== policyKey
          || rec.baseSettingsJson !== settingsJson
          || JSON.stringify(rec.connectors) !== JSON.stringify(connectors) || rec.subagents !== subagents;
        const prefixInvalidated = typeof req.canReuseWarm === 'function' && !req.canReuseWarm(rec.warmMeta);
        if (settingsChanged || prefixInvalidated) {
          kill(req.key, settingsChanged ? 'settings or preferences changed' : 'prefix changed');
          rec = null;
        }
      }

      const warm = !!rec;
      if (!rec) {
        evictIfNeeded();
        if (live.size >= maxLive) return emit({ ev: 'error', turnId: req.turnId, attempt: req.attempt || 1, busy: true, message: 'All Tutor processes are busy. Wait for an answer or background verification to finish.' });
        let sandbox;
        try { sandbox = policy ? prepareSandbox({ lessonDir: req.cwd, policy, claudePath, env, inspect: sandboxHost }) : null; }
        catch (e) { return emit({ ev: 'error', turnId: req.turnId, attempt: req.attempt || 1, message: e.message }); }
        const sandboxTools = policy ? [...new Set((tools + ',Bash').split(','))].join(',') : tools;
        rec = spawnFor(req.key, { cwd: req.cwd, model, effort, systemPrompt, tools: sandboxTools, settings, sandbox, sandboxPolicy: policy, connectors, subagents }, emit);
        rec.lessonCwd = req.cwd; rec.policyKey = policyKey; rec.baseSettingsJson = settingsJson; rec.requestTools = tools;
      }
      rec.emit = emit;
      if (connectors.length) { rec.mcpReady = false; rec.mcpStartedAt = Date.now(); }

      let content;
      let nextWarmMeta = rec.warmMeta;
      if (warm && typeof req.buildWarmContent === 'function') {
        const built = req.buildWarmContent(rec.warmMeta);
        content = built.content;
        nextWarmMeta = built.nextWarmMeta;
      } else if (!warm && typeof req.buildColdContent === 'function') {
        const built = req.buildColdContent({ disableCacheMarkers: !!req.disableCacheMarkers });
        content = built.content;
        nextWarmMeta = built.nextWarmMeta;
      } else {
        content = req.contentBlocks || (warm ? req.question : buildFirstMessage(req));
      }

      rec.busy = true;
      rec.turn = {
        turnId: req.turnId || null,
        attempt: req.attempt || 1,
        lessonId: req.lessonId,
        doubtId: req.doubtId,
        req,
        pendingWarmMeta: nextWarmMeta,
        sentAt: Date.now(),
        warm,
        text: '',
        scratchBefore: rec.sandbox ? scratchState(rec.sandbox.cwd) : null,
        tools: [],
        initAt: null,
        firstDeltaAt: null,
        firstTextAt: null,
        retriedWithoutMarkers: false,
        cacheMarkerFallback: false,
      };
      req.onContentBuilt?.({ systemPrompt, content, warm });
      emitTurn(rec, { ev: 'start', warm, pid: rec.child.pid });
      sendContent(rec, content);
    },
    permissionReply(key, requestId, allow, turnId = null) {
      const r = live.get(key);
      if (!r || !r.pending.has(requestId)) return false;
      const entry = r.pending.get(requestId);
      if (turnId && entry.turnId && entry.turnId !== turnId) return false;
      if (entry.networkKey) {
        resolveNetwork(entry.networkKey, !!allow, true);
        return true;
      }
      r.pending.delete(requestId);
      const response = allow
        ? { behavior: 'allow', updatedInput: entry.tool === 'Bash' ? boundedBashInput(entry.input) : entry.input }
        : { behavior: 'deny', message: 'The student denied this.' };
      r.child.stdin.write(JSON.stringify({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response },
      }) + '\n');
      emitTurn(r, {
        toolUseId: entry.toolUseId, parentToolUseId: entry.parentToolUseId, agentId: entry.agentId,
        ev: 'decision',
        requestId,
        tool: entry.tool,
        input: entry.input,
        decision: allow ? 'allow' : 'deny',
        source: 'panel',
        reason: allow ? 'Allowed by student in panel' : 'Denied by student in panel',
      });
      return true;
    },
    stop(key, turnId = null) {
      const r = live.get(key);
      if (!r?.busy) return false;
      if (turnId && r.turn?.turnId && r.turn.turnId !== turnId) return false;
      r.turn.stopped = true;
      if (r.turn.parentResult || !r.mcpReady) {
        onMessage(r, { type: 'result', subtype: 'interrupted', result: r.turn.text || r.turn.parentResult?.result || '' });
        kill(key, 'stopped background work or connector startup');
        return true;
      }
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
