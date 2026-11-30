// Minimal codex app-server client used for ticket 16 (timing, lockdown, approvals, helper-defined tools).
// usage: node codex-as.mjs <spec.json>   spec: {cwd, thread:{...ThreadStartParams}, turns:[{text, images?:[path], effort?}], decide:'decline'|'accept', cliArgs?:[], log}
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
function require_path(p) {
  try {
    const root = fs.realpathSync(spec.cwd);
    const real = fs.realpathSync(path.resolve(root, String(p || '')));
    if (real !== root && !real.startsWith(root + path.sep)) return { ok: false, why: 'Refused: outside the Lesson folder.' };
    if (/(^|\/)\.env(\.|$)/.test(real)) return { ok: false, why: 'Refused: credentials file.' };
    return { ok: true, real };
  } catch (e) { return { ok: false, why: 'Not found.' }; }
}
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const t0 = performance.now();
const ts = () => ((performance.now() - t0) / 1000).toFixed(2);
const logf = fs.createWriteStream(spec.log);
const L = (s) => { logf.write(`${ts()}\t${s}\n`); };
const child = spawn('codex', ['app-server', ...(spec.cliArgs || [])], { cwd: spec.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = ''; child.stderr.on('data', d => stderr += d);
let id = 0; const waiters = new Map(); const listeners = [];
const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
const req = (method, params) => new Promise((res, rej) => { const i = ++id; waiters.set(i, { res, rej }); send({ jsonrpc: '2.0', id: i, method, params }); });
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { L('RAW ' + line.slice(0, 300)); return; }
  if (m.id != null && !m.method) { const w = waiters.get(m.id); waiters.delete(m.id); if (m.error) { L('ERR ' + JSON.stringify(m.error).slice(0, 600)); w?.rej(m.error); } else w?.res(m.result); return; }
  if (m.id != null && m.method) { // server request (approval etc.)
    L(`SERVER_REQUEST ${m.method} ${JSON.stringify(m.params).slice(0, 700)}`);
    let result;
    if (m.method.endsWith('requestApproval')) result = { decision: spec.decide || 'decline' };
    else if (m.method === 'mcpServer/elicitation/request') result = { action: spec.decide === 'accept' ? 'accept' : 'decline', content: null, _meta: null };
    else if (m.method === 'item/tool/call') {
      // Helper-side tool: read a file only if it resolves inside the Lesson folder.
      const pth = require_path(m.params.arguments?.path);
      result = pth.ok ? { success: true, contentItems: [{ type: 'inputText', text: fs.readFileSync(pth.real, 'utf8').slice(0, 20000) }] }
                      : { success: false, contentItems: [{ type: 'inputText', text: pth.why }] };
      L('TOOL_RESULT ' + JSON.stringify(result).slice(0, 200));
    }
    else result = {};
    send({ jsonrpc: '2.0', id: m.id, result }); return;
  }
  const p = m.params || {};
  if (m.method === 'item/agentMessage/delta') { if (!globalThis.firstDelta) { globalThis.firstDelta = ts(); L('FIRST_DELTA'); } globalThis.deltas = (globalThis.deltas || 0) + 1; }
  else if (m.method === 'item/started' || m.method === 'item/completed') {
    const it = p.item || {}; let extra = '';
    if (it.type === 'agentMessage') extra = m.method === 'item/completed' ? JSON.stringify(it.text) : '';
    else if (it.type === 'commandExecution') extra = JSON.stringify({ command: it.command, status: it.status, exit: it.exitCode, out: (it.aggregatedOutput || '').slice(0, 300) });
    else if (it.type === 'webSearch') extra = JSON.stringify(it).slice(0, 400);
    else if (it.type === 'reasoning' || it.type === 'userMessage') extra = '';
    else extra = JSON.stringify(it).slice(0, 500);
    L(`${m.method} ${it.type} ${extra}`);
  } else if (/delta/i.test(m.method)) { /* skip noisy */ }
  else L(`NOTE ${m.method} ${JSON.stringify(p).slice(0, 400)}`);
  for (const f of listeners) f(m);
});
const turnDone = () => new Promise(res => { const f = (m) => { if (m.method === 'turn/completed') { listeners.splice(listeners.indexOf(f), 1); res(m.params); } }; listeners.push(f); });
try {
  await req('initialize', { clientInfo: { name: 'ds-probe', title: null, version: '0.0.1' }, capabilities: { experimentalApi: true, requestAttestation: false } });
  send({ jsonrpc: '2.0', method: 'initialized' });
  L('INIT_DONE');
  const rl0 = await req('account/rateLimits/read', {}).catch(e => ({ err: e }));
  L('RATE_BEFORE ' + JSON.stringify(rl0).slice(0, 1500));
  const th = await req('thread/start', spec.thread);
  const threadId = th.thread?.id || th.threadId || th.id;
  L('THREAD ' + threadId + ' ' + JSON.stringify(th).slice(0, 600));
  for (const t of spec.turns) {
    globalThis.firstDelta = null; globalThis.deltas = 0;
    const tStart = ts();
    const input = [{ type: 'text', text: t.text, text_elements: [] }, ...(t.images || []).map(p => ({ type: 'localImage', path: p }))];
    const done = turnDone();
    await req('turn/start', { threadId, input, ...(t.effort ? { effort: t.effort } : {}) });
    const r = await Promise.race([done, new Promise(r => setTimeout(() => r({ timeout: true }), (spec.timeoutS || 150) * 1000))]);
    L(`TURN_DONE start=${tStart} firstDelta=${globalThis.firstDelta} deltas=${globalThis.deltas} ${JSON.stringify(r).slice(0, 600)}`);
  }
  const rl1 = await req('account/rateLimits/read', {}).catch(e => ({ err: e }));
  L('RATE_AFTER ' + JSON.stringify(rl1).slice(0, 1500));
} catch (e) { L('FATAL ' + JSON.stringify(e).slice(0, 800)); }
L('STDERR ' + stderr.slice(-1500));
child.kill(); logf.end(); setTimeout(() => process.exit(0), 300);
