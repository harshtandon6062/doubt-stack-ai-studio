// Synthetic fixtures only. Never logs environment values, auth headers or account metadata.
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
export const binary = process.env.CLAUDE_BIN || `${process.env.HOME}/.local/share/doubtstack/claude/2.1.332/claude`;
export function memory(pid) {
  try {
    const txt = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    return Object.fromEntries(['Rss', 'Pss', 'Private_Clean', 'Private_Dirty'].map(k => [k + 'KiB', Number(txt.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1] || 0)]));
  } catch { return null; }
}
export function launch({ cwd = mkdtempSync(join(tmpdir(), 'ds-context-')), tools = 'Read,Glob,Grep,WebSearch,WebFetch', settings = {}, extra = [], env = {}, timeout = 120000, onMessage = () => {}, slashDisabled = true } = {}) {
  const args = ['-p', '--restricted', '--strict-mcp-config', '--tools', tools, '--system-prompt', 'You are a probe using only synthetic test files. Follow the user instructions exactly. Keep replies short.', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--no-session-persistence', '--model', 'haiku', '--effort', 'low', '--settings', JSON.stringify(settings), ...(slashDisabled ? ['--disable-slash-commands'] : []), ...extra];
  const childEnv = { ...process.env, DISABLE_AUTOUPDATER: '1', ENABLE_CLAUDEAI_MCP_SERVERS: '0', ...env };
  // These probes deliberately use the existing Pro login, unless a mock caller supplies a fake key.
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDECODE']) if (!(key in env)) delete childEnv[key];
  const child = spawn(binary, args, { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  const started = Date.now();
  const messages = []; let stderr = ''; let stopped = false;
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  child.stderr.on('data', d => stderr = (stderr + d).slice(-2000));
  readline.createInterface({ input: child.stdout }).on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    // Initialization can hold account identity: retain only protocol details.
    if (msg.type === 'control_response' && msg.response?.response?.account) {
      msg.response.response.account = { redacted: true };
    }
    messages.push(msg);
    onMessage(msg, { send, child, elapsedMs: Date.now() - started });
  });
  const timer = setTimeout(() => { stopped = true; child.kill('SIGTERM'); }, timeout);
  const done = new Promise(resolve => child.on('exit', (code, signal) => {
    clearTimeout(timer); resolve({ code, signal, timedOut: stopped, elapsedMs: Date.now() - started, messages, stderr });
  }));
  return { child, send, user: content => send({ type: 'user', message: { role: 'user', content } }), done, started, cwd, args };
}
export function deny(msg, send) {
  if (msg.type === 'control_request' && msg.request?.subtype === 'can_use_tool') send({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { behavior: 'deny', message: 'Synthetic test: permission denied.' } } });
}
export function summary(run) {
  return { code: run.code, signal: run.signal, timedOut: run.timedOut, elapsedMs: run.elapsedMs, stderr: run.stderr,
    init: run.messages.filter(m => m.type === 'system' && m.subtype === 'init').map(m => ({ model: m.model, tools: m.tools, slash_commands: m.slash_commands, permissionMode: m.permissionMode, apiKeySource: m.apiKeySource })),
    limits: run.messages.filter(m => m.type === 'rate_limit_event').map(m => m.rate_limit_info),
    results: run.messages.filter(m => m.type === 'result').map(m => ({ subtype: m.subtype, is_error: m.is_error, result: m.result, errors: m.errors, usage: m.usage, modelUsage: m.modelUsage, total_cost_usd: m.total_cost_usd, num_turns: m.num_turns })),
    compactions: run.messages.filter(m => m.subtype === 'compact_boundary' || m.type === 'autocompact_state') };
}
