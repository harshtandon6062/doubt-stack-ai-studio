// Usage: LESSON_DIR=<empty folder> node connector-call.mjs <extra-args-json> <prompt> [allow|deny] [wait-for-mcp 1|0]
// Env XENV='{"ENABLE_TOOL_SEARCH":"true"}' adds environment variables.
// Lockdown + claude.ai connectors: wait for them to connect, send a prompt, log tools seen and permission requests.
// argv: extraArgsJSON prompt decision(allow|deny)
import { spawn } from 'node:child_process';
import readline from 'node:readline';
const C = process.env.CLAUDE_BIN || process.env.HOME + '/.local/share/doubtstack/claude/2.1.332/claude';
const LESSON = process.env.LESSON_DIR || process.cwd();
const [extraJ, prompt, decision = 'deny', waitFirst = '1'] = process.argv.slice(2);
const args = ['-p', '--restricted', '--tools', 'Read', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--permission-prompt-tool', 'stdio', '--no-session-persistence', '--disable-slash-commands', '--model', 'haiku',
  '--system-prompt', 'You are a test harness. Do exactly what the user asks, using the tools named. Keep replies to one line.', ...JSON.parse(extraJ)];
const child = spawn(C, args, { cwd: LESSON, env: { ...process.env, DISABLE_AUTOUPDATER: '1', ...JSON.parse(process.env.XENV || '{}') }, stdio: ['pipe', 'pipe', 'pipe'] });
let err = ''; child.stderr.on('data', (d) => (err += d));
const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
const t0 = Date.now(); let sent = false, polls = 0;
const sendPrompt = () => { if (sent) return; sent = true; console.log(`send prompt at ${Date.now() - t0} ms`); send({ type: 'user', message: { role: 'user', content: prompt } }); };
readline.createInterface({ input: child.stdout }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_response' && String(m.response?.request_id).startsWith('st')) {
    const s = (m.response.response?.mcpServers || []);
    const ok = s.length && s.every((x) => x.status !== 'pending');
    if (ok || polls > 25) { console.log('servers:', s.map((x) => `${x.name}=${x.status}`).join(', ')); sendPrompt(); }
    else setTimeout(() => send({ type: 'control_request', request_id: 'st' + ++polls, request: { subtype: 'mcp_status' } }), 1000);
    return;
  }
  if (m.type === 'system' && m.subtype === 'init') {
    const mcp = m.tools.filter((t) => t.startsWith('mcp__'));
    console.log('init tools:', m.tools.filter((t) => !t.startsWith('mcp__')).join(','), '| mcp tools:', mcp.length, mcp.filter((t) => /Gmail/.test(t)).map((t) => t.split('__')[2]).join(','));
  }
  if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
    console.log('PERMISSION REQUEST:', m.request.tool_name, JSON.stringify(m.request.input));
    const response = decision === 'allow' ? { behavior: 'allow', updatedInput: m.request.input } : { behavior: 'deny', message: 'The student denied this.' };
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
  }
  if (m.type === 'assistant') for (const c of m.message.content) { if (c.type === 'tool_use') console.log('tool_use:', c.name, JSON.stringify(c.input)); if (c.type === 'text') console.log('text:', c.text.slice(0, 200)); }
  if (m.type === 'user') for (const c of m.message.content || []) if (c.type === 'tool_result') { const s = typeof c.content === 'string' ? c.content : JSON.stringify(c.content); console.log('tool_result: is_error=', !!c.is_error, 'chars=', s.length, c.is_error ? s.slice(0, 200) : ''); }
  if (m.type === 'result') { const u = m.usage; console.log('result:', m.subtype, 'in=', u.input_tokens, 'cache_w=', u.cache_creation_input_tokens, 'cache_r=', u.cache_read_input_tokens, 'out=', u.output_tokens, 'usd=', m.total_cost_usd); child.kill('SIGTERM'); }
});
send({ type: 'control_request', request_id: 'init1', request: { subtype: 'initialize' } });
if (waitFirst === '1') send({ type: 'control_request', request_id: 'st0', request: { subtype: 'mcp_status' } }); else sendPrompt();
setTimeout(() => { console.log('timeout; stderr:', err.slice(-500)); child.kill('SIGTERM'); }, 120000).unref();
