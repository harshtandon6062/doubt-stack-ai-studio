// One fresh synthetic Source per invocation; uses existing Pro login. No private content.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { launch, deny, summary } from './runner.mjs';
const count = Number(process.argv[2] || 0);
const maxTurns = Number(process.argv[4] || 2);
const output = process.argv[3] || new URL(`../results/cache-live-${count}.json`, import.meta.url);
const nonce = randomBytes(12).toString('hex');
const content = Array.from({ length: Math.max(count, 1) }, (_, i) => ({ type: 'text', text: `Synthetic fixture ${nonce}, part ${i}.\n` + Array.from({ length: 500 }, (_, j) => `Item ${j}: the reader examines an example and records a short question about the chapter.\n`).join(''), ...(i < count ? { cache_control: { type: 'ephemeral', ttl: '1h' } } : {}) }));
content.push({ type: 'text', text: 'Reply only READY. Do not summarize the fixture.' });
let turn = 0;
const p = launch({ env: { DISABLE_COMPACT: '1' }, extra: process.env.PROBE_MODEL ? ['--model', process.env.PROBE_MODEL] : [], onMessage(m, { send, child }) {
  deny(m, send);
  if (m.type === 'result') {
    turn++;
    if (m.is_error || turn === maxTurns) child.stdin.end();
    else p.user('Reply only DONE.');
  }
} });
p.user(content);
const result = summary(await p.done);
result.explicitBookmarks = count; result.fixtureCharacters = JSON.stringify(content).length;
writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
