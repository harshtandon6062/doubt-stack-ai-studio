// Usage: node lifetime.mjs [idle-seconds=7200] [output.json]
import { writeFileSync } from 'node:fs';
import { launch, memory, deny, summary } from './runner.mjs';
const idleSeconds = Number(process.argv[2] || 7200);
const output = process.argv[3] || new URL('../results/lifetime.json', import.meta.url);
const observations = []; let turns = 0; let idleTimer;
const save = extra => writeFileSync(output, JSON.stringify({ startedAt: new Date(p.started).toISOString(), pid: p.child.pid, idleSeconds, observations, ...extra }, null, 2) + '\n');
const p = launch({ tools: 'Read', timeout: (idleSeconds + 180) * 1000, env: { DISABLE_COMPACT: '1' }, onMessage(m, { send, child, elapsedMs }) {
  deny(m, send);
  if (m.type === 'result') {
    turns++;
    observations.push({ phase: `turn-${turns}`, elapsedMs, memory: memory(child.pid), subtype: m.subtype, result: m.result, usage: m.usage });
    save({ state: turns === 1 ? 'idling' : 'finished' });
    console.log(JSON.stringify(observations.at(-1)));
    if (turns === 1) idleTimer = setTimeout(() => p.user('What synthetic word did I give you earlier? Reply with only that word.'), idleSeconds * 1000);
    else child.stdin.end();
  }
} });
observations.push({ phase: 'spawn', elapsedMs: 0, memory: memory(p.child.pid) });
const sampler = setInterval(() => { observations.push({ phase: 'idle-sample', elapsedMs: Date.now() - p.started, memory: memory(p.child.pid) }); save({ state: 'idling' }); }, 60000);
p.user('Remember the synthetic word ORCHID. Reply only READY.');
const r = await p.done;
clearInterval(sampler); clearTimeout(idleTimer);
save({ state: 'exited', summary: summary(r) });
console.log('finished', r.code, r.signal, r.elapsedMs);
