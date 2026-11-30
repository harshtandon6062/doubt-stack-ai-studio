import { launch, summary, deny } from './runner.mjs';
import { writeFileSync } from 'node:fs';
const variant = process.argv[2] || 'default';
const env = {};
if (variant === 'disable-auto') env.DISABLE_AUTO_COMPACT = '1';
if (variant === 'disable-all') env.DISABLE_COMPACT = '1';
let turn = 0;
const p = launch({ env, slashDisabled: variant === 'slash-disabled', tools: 'Read', timeout: 60000, onMessage(m, { send, child }) {
  deny(m, send);
  if (m.type === 'result') {
    if (++turn === 1) p.user('/compact');
    else child.stdin.end();
  }
} });
p.user('Remember the synthetic study topic: binary search halves a sorted interval each step. No tools needed. Reply with a short explanation in three sentences.');
const r = await p.done;
const result = { variant, summary: summary(r), messages: r.messages.filter(m => m.type === 'user' || m.type === 'assistant').map(m => ({ type: m.type, content: m.message?.content })) };
writeFileSync(new URL(`../results/compact-command-${variant}.json`, import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(variant, JSON.stringify({ code: r.code, compactions: result.summary.compactions, results: result.summary.results.map(m => ({ subtype: m.subtype, is_error: m.is_error, result: m.result })) }));
