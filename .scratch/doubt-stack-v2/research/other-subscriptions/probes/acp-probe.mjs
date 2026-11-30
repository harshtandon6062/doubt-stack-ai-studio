// Minimal ACP client for `agy acp` (ticket 16 follow-up): images, streaming, permission requests, client fs.
// usage: node acp-probe.mjs <spec.json>  spec: {bin, args:[], cwd, log, decide:'reject'|'allow', prompts:[{text, image?}], fs:true|false, model?}
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const t0 = performance.now();
const ts = () => ((performance.now() - t0) / 1000).toFixed(2);
const logf = fs.createWriteStream(spec.log);
const L = (s) => logf.write(`${ts()}\t${s}\n`);
function inside(p) {
  try {
    const root = fs.realpathSync(spec.cwd);
    const real = fs.realpathSync(path.resolve(root, String(p || '')));
    if (real !== root && !real.startsWith(root + path.sep)) return { ok: false, why: 'outside the Lesson folder' };
    if (/(^|\/)\.env(\.|$)/.test(real)) return { ok: false, why: 'credentials file' };
    return { ok: true, real };
  } catch { return { ok: false, why: 'not found' }; }
}
const child = spawn(spec.bin, ['acp', ...(spec.args || [])], { cwd: spec.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = ''; child.stderr.on('data', d => stderr += d);
let id = 0; const waiters = new Map();
const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
const req = (method, params) => new Promise((res, rej) => { const i = ++id; waiters.set(i, { res, rej }); send({ jsonrpc: '2.0', id: i, method, params }); });
let turn = null;
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { L('RAW ' + line.slice(0, 300)); return; }
  if (m.id != null && !m.method) { const w = waiters.get(m.id); waiters.delete(m.id); if (m.error) { L('ERR ' + JSON.stringify(m.error).slice(0, 500)); w?.rej(m.error); } else w?.res(m.result); return; }
  if (m.id != null && m.method) {
    let result, error;
    if (m.method === 'session/request_permission') {
      const opts = m.params.options || [];
      const want = spec.decide === 'allow' ? /allow_once/ : /reject_once/;
      const o = opts.find(o => want.test(o.kind)) || opts.find(o => /reject/.test(o.kind));
      result = { outcome: { outcome: 'selected', optionId: o?.optionId } };
      L(`PERMISSION ${JSON.stringify({ tool: m.params.toolCall?.title || m.params.toolCall?.kind, raw: m.params.toolCall?.rawInput, options: opts.map(o => o.kind) }).slice(0, 500)} -> ${o?.kind}`);
    } else if (m.method === 'fs/read_text_file') {
      const r = inside(m.params.path);
      if (r.ok) result = { content: fs.readFileSync(r.real, 'utf8').slice(0, 20000) }; else error = { code: -32000, message: 'Refused: ' + r.why };
      L(`FS_READ ${m.params.path} -> ${r.ok ? 'ok' : 'refused (' + r.why + ')'}`);
    } else if (m.method === 'fs/write_text_file') {
      error = { code: -32000, message: 'Refused: writes are off' }; L(`FS_WRITE ${m.params.path} -> refused`);
    } else { error = { code: -32601, message: 'not supported' }; L(`CLIENT_REQ ${m.method} ${JSON.stringify(m.params).slice(0, 300)}`); }
    send(error ? { jsonrpc: '2.0', id: m.id, error } : { jsonrpc: '2.0', id: m.id, result }); return;
  }
  if (m.method === 'session/update') {
    const u = m.params.update || {};
    if (u.sessionUpdate === 'agent_message_chunk') { if (turn && !turn.first) { turn.first = ts(); L('FIRST_TEXT'); } if (turn) turn.text += u.content?.text || ''; }
    else if (u.sessionUpdate === 'agent_thought_chunk') { if (turn && !turn.thought) { turn.thought = ts(); L('FIRST_THOUGHT'); } }
    else if (u.sessionUpdate === "tool_call_update") L(`TOOL_UPDATE ${u.title} ${u.status} out=${JSON.stringify(u.rawOutput ?? u.content ?? null).slice(0, 300)}`); else if (u.sessionUpdate === "tool_call") L(`TOOL_CALL ${u.name} ${u.title}`); else if (!/usage_update|available_commands|session_info/.test(u.sessionUpdate)) L(`UPDATE ${u.sessionUpdate} ${JSON.stringify(u).slice(0, 300)}`);
    return;
  }
  L(`NOTE ${m.method} ${JSON.stringify(m.params).slice(0, 300)}`);
});
try {
  const init = await req('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: !!spec.fs, writeTextFile: !!spec.fs }, terminal: false }, clientInfo: { name: 'ds-probe', version: '0.0.1' } });
  L('INIT ' + JSON.stringify(init).slice(0, 1200));
  const sess = await req('session/new', { cwd: spec.cwd, mcpServers: [] });
  L('SESSION ' + JSON.stringify(sess).slice(0, 2500));
  if (spec.model) { const r = await req('session/set_model', { sessionId: sess.sessionId, modelId: spec.model }).catch(e => ({ err: e })); L('SET_MODEL ' + JSON.stringify(r).slice(0, 300)); }
  for (const p of spec.prompts) {
    turn = { start: ts(), first: null, thought: null, text: '' };
    const prompt = [{ type: 'text', text: p.text }];
    if (p.image) prompt.push({ type: 'image', mimeType: 'image/png', data: fs.readFileSync(p.image).toString('base64') });
    const r = await Promise.race([req('session/prompt', { sessionId: sess.sessionId, prompt }), new Promise(r => setTimeout(() => r({ timeout: true }), 150000))]);
    L(`TURN_DONE start=${turn.start} firstThought=${turn.thought} firstText=${turn.first} result=${JSON.stringify(r)} text=${JSON.stringify(turn.text).slice(0, 900)}`);
  }
} catch (e) { L('FATAL ' + JSON.stringify(e).slice(0, 600)); }
L('STDERR ' + stderr.slice(-800));
child.kill(); logf.end(); setTimeout(() => process.exit(0), 300);
