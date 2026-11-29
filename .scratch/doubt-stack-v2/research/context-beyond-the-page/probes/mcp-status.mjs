// Which MCP servers a claude -p process loads under the given flags, without calling the model.
// Usage: node mcp-status.mjs '["--restricted","--tools","Read"]' ['{"ENV":"value"}']   (env WAIT=ms, default 12000)
// Start claude (no message sent, so no model call), wait, then ask for MCP status over the control channel.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
const C = process.env.CLAUDE_BIN || process.env.HOME + '/.local/share/doubtstack/claude/2.1.332/claude';
const LESSON = process.env.LESSON_DIR || process.cwd();
const extra = JSON.parse(process.argv[2] || '[]');
const env = { ...process.env, DISABLE_AUTOUPDATER: '1', ...JSON.parse(process.argv[3] || '{}') };
const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--no-session-persistence', '--disable-slash-commands', '--model', 'haiku', '--system-prompt', 'x', ...extra];
const child = spawn(C, args, { cwd: LESSON, env, stdio: ['pipe', 'pipe', 'pipe'] });
let err = ''; child.stderr.on('data', (d) => (err += d));
const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
readline.createInterface({ input: child.stdout }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_response' && m.response?.request_id === 'st1') {
    const r = m.response?.response || m.response;
    const servers = r?.mcpServers || r?.servers || r;
    if (Array.isArray(servers)) for (const s of servers) console.log(s.name, s.status, (s.tools || []).map((t) => t.name || t).join(',').slice(0, 400));
    else console.log(JSON.stringify(m).slice(0, 1500));
    child.kill('SIGTERM');
  } else if (m.type !== 'stream_event' && m.type !== 'control_response') console.log('msg', m.type, m.subtype || '');
});
send({ type: 'control_request', request_id: 'init1', request: { subtype: 'initialize' } });
setTimeout(() => send({ type: 'control_request', request_id: 'st1', request: { subtype: 'mcp_status' } }), Number(process.env.WAIT || 12000));
setTimeout(() => { console.log('timeout; stderr:', err.slice(-500)); child.kill('SIGTERM'); }, 40000).unref();
