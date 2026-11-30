// Fresh processes, one moving end-of-log marker, synthetic Source/log only.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, deny, summary } from './runner.mjs';
const cwd = mkdtempSync(join(tmpdir(), 'ds-log-lookback-'));
const nonce = randomBytes(12).toString('hex');
const source = n => `Synthetic Source ${n}.\n` + Array.from({ length: 500 }, (_, i) => `Paragraph ${i}: the student examines a sorted interval and asks why binary search discards half of the remaining values.\n`).join('');
const entries = Array.from({ length: 5 }, (_, i) => ({ type: 'text', text: `<doubt id="${i + 1}">\nQuestion: explain example ${i + 1}.\n` + Array.from({ length: 100 }, (_, j) => `Answer line ${j}: compare the middle value with the target and retain the half that can contain the answer.\n`).join('') + `Takeaway: keep the remaining interval sorted.\nSources: synthetic fixture.\n</doubt>` }));
const runs = [];
for (const [name, count, sourceNonce] of [['seed', 3, nonce], ['append-one', 4, nonce], ['append-again', 5, nonce], ['changed-source-control', 5, randomBytes(12).toString('hex')]]) {
  const content = [{ type: 'text', text: source(sourceNonce) }, ...entries.slice(0, count).map((entry, i) => ({ ...entry, ...(i === count - 1 ? { cache_control: { type: 'ephemeral', ttl: '1h' } } : {}) })), { type: 'text', text: `New doubt tail ${name}. Reply only OK; do not summarize the fixture.` }];
  const p = launch({ cwd, extra: ['--model', 'sonnet'], env: { DISABLE_COMPACT: '1' }, onMessage(m, { send, child }) { deny(m, send); if (m.type === 'result') child.stdin.end(); } });
  p.user(content);
  const run = summary(await p.done);
  const row = { name, logEntries: count, markerBlockIndex: count, sourceCharacters: content[0].text.length, logCharacters: entries.slice(0, count).reduce((n, b) => n + b.text.length, 0), run };
  runs.push(row);
  writeFileSync(new URL('../results/log-lookback.json', import.meta.url), JSON.stringify({ model: 'sonnet', freshProcessEachTime: true, sameCwd: true, note: 'Each log entry is a separate block; the sole caller marker moves to the appended last entry. Rules, tools, Source and earlier entry bytes stay stable except in the changed-Source control.', runs }, null, 2) + '\n');
  console.log(JSON.stringify({ name, code: run.code, results: run.results.map(r => ({ is_error: r.is_error, result: r.result, usage: r.usage })) }));
  assert(run.code === 0 && run.results.length === 1 && !run.results[0].is_error, `${name} failed`);
}
