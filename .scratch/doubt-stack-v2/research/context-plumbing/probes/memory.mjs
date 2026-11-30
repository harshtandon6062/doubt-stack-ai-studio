import { readFileSync, writeFileSync } from 'node:fs';
import { launch, memory, deny, summary } from './runner.mjs';
const output = new URL('../results/memory.json', import.meta.url);
const samples = []; const pool = []; let turn = 0;
const observe = phase => {
  const rows = pool.map(p => ({ pid: p.child.pid, memory: memory(p.child.pid) }));
  samples.push({ phase, elapsedMs: Date.now() - start, processes: rows, sumRssKiB: rows.reduce((n, r) => n + (r.memory?.RssKiB || 0), 0), sumPssKiB: rows.reduce((n, r) => n + (r.memory?.PssKiB || 0), 0) });
};
const start = Date.now();
// All four processes are initialized; only the first makes model calls.
for (let i = 0; i < 4; i++) {
  const p = launch({ tools: 'Read', env: { DISABLE_COMPACT: '1' }, timeout: 180000, onMessage(m, { send, child }) {
    deny(m, send);
    if (i !== 0 || m.type !== 'result') return;
    observe(`turn-${++turn}-done`);
    if (turn === 1) p.user('Synthetic Source follows.\n' + Array.from({ length: 2000 }, (_, j) => `Paragraph ${j}: the student reads a sorted list, checks the middle value, and divides the remaining interval in half.\n`).join('') + '\nReply only SOURCE_READY.');
    else if (turn < 5) p.user('Reply only OK.');
    else for (const rec of pool) rec.child.stdin.end();
  } });
  pool.push(p);
  p.send({ type: 'control_request', request_id: `init-${i}`, request: { subtype: 'initialize' } });
}
await new Promise(resolve => setTimeout(resolve, 2500));
observe('initialized');
const sampler = setInterval(() => observe('sample'), 200);
pool[0].user('Remember the word IRIS. Reply only READY.');
const runs = await Promise.all(pool.map(p => p.done)); clearInterval(sampler);
const result = { startedAt: new Date(start).toISOString(), binaryVersion: '2.1.332', processCount: pool.length, memTotalKiB: Number(readFileSync('/proc/meminfo', 'utf8').match(/^MemTotal:\s+(\d+)/m)[1]), samples, runs: runs.map(summary) };
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ peakSumRssKiB: Math.max(...samples.map(s => s.sumRssKiB)), peakSumPssKiB: Math.max(...samples.map(s => s.sumPssKiB)), peakSingleRssKiB: Math.max(...samples.flatMap(s => s.processes.map(p => p.memory?.RssKiB || 0))), runs: runs.map(r => ({ code: r.code, timeout: r.timedOut, results: r.messages.filter(m => m.type === 'result').map(m => ({ error: m.is_error, result: m.result, usage: m.usage })) })) }, null, 2));
