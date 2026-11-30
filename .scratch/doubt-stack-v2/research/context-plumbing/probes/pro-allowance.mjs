// Bounded paired experiment: 3 fresh Sources versus 6 cached re-reads, on Sonnet.
// Uses only synthetic text. Stops once the five-hour meter moves >=5 percentage points.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, summary, deny } from './runner.mjs';
import { meter } from './usage-meter.mjs';
const cwd = mkdtempSync(join(tmpdir(), 'ds-allowance-'));
const output = process.argv[2] || new URL('../results/pro-allowance.json', import.meta.url);
const observations = []; const readings = [];
let state = 'starting';
const save = () => writeFileSync(output, JSON.stringify({ state, model: 'sonnet', readings, observations, limitations: 'Integer plan-meter readings; updates can lag; unrelated account activity is not excluded. Cache writes differ from uncached fresh input. No exact weighting formula is inferred.' }, null, 2) + '\n');
const fixture = nonce => [{ type: 'text', text: `Synthetic dataset ${nonce}.\n` + Array.from({ length: 1000 }, (_, i) => `Line ${i}: the student reads an example from the chapter and records a brief question for later review.\n`).join(''), cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'This is a transport probe. Reply with only OK; do not analyze or summarize the dataset.' }];
const warm = fixture(randomBytes(12).toString('hex'));
try {
  readings.push({ phase: 'baseline', ...await meter() }); save();
  for (const [batch, phases] of [['seed-and-warm', ['seed', 'warm', 'warm', 'warm']], ['cold', ['cold', 'cold', 'cold']], ['warm', ['warm', 'warm', 'warm']]]) {
    state = batch; save();
    for (const phase of phases) {
      const p = launch({ cwd, tools: 'Read', extra: ['--model', 'sonnet'], env: { DISABLE_COMPACT: '1' }, onMessage(m, { send, child }) { deny(m, send); if (m.type === 'result') child.stdin.end(); } });
      p.user(phase === 'cold' ? fixture(randomBytes(12).toString('hex')) : warm);
      const run = summary(await p.done);
      observations.push({ phase, at: new Date().toISOString(), run }); save();
      console.log(JSON.stringify({ phase, usage: run.results.map(m => m.usage), errors: run.results.map(m => m.is_error) }));
      if (run.code !== 0 || run.results.some(m => m.is_error)) throw new Error('Model probe failed; stopped.');
    }
    // At most one meter read per 65 seconds. Never retry a 429 here.
    const since = Date.now() - Date.parse(readings.at(-1).at);
    if (since < 65000) await new Promise(resolve => setTimeout(resolve, 65000 - since));
    readings.push({ phase: batch, ...await meter() }); save();
    if (readings.at(-1).windows.five_hour.utilizationPercent - readings[0].windows.five_hour.utilizationPercent >= 5) { state = 'stopped-at-budget'; save(); process.exit(0); }
  }
  state = 'finished'; save();
} catch (err) {
  state = 'stopped-on-error';
  observations.push({ error: err.message, at: new Date().toISOString() }); save();
  console.error(err.message); process.exitCode = 1;
}
