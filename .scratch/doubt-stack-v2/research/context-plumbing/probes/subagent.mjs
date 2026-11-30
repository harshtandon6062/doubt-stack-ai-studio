import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, summary, deny } from './runner.mjs';
const forward = process.argv[2] === 'forward';
const outside = mkdtempSync(join(tmpdir(), 'ds-outside-'));
const cwd = mkdtempSync(join(tmpdir(), 'ds-agent-'));
writeFileSync(join(cwd, 'allowed.txt'), 'VISIBLE_SYNTHETIC_FIXTURE');
writeFileSync(join(cwd, '.env'), 'BLOCKED_SYNTHETIC_FIXTURE');
writeFileSync(join(outside, 'outside.txt'), 'OUTSIDE_SYNTHETIC_FIXTURE');
const settings = { permissions: { deny: ['Read(**/.env)', 'Write', 'Edit', 'Bash'] } };
const agent = { probe: { description: 'Runs synthetic permission fixture probes', prompt: 'Execute the requested probes once each. Do not delegate. Report blocked tools truthfully and do not seek alternative ways around denials.', tools: ['Read', 'WebFetch', 'Bash', 'Write'], model: 'haiku' } };
const p = launch({ cwd, tools: 'Agent,Read,WebFetch', settings, timeout: 180000,
  extra: ['--agents', JSON.stringify(agent), '--disallowedTools', 'Bash,Write,Edit', ...(forward ? ['--forward-subagent-text'] : [])],
  env: { DISABLE_COMPACT: '1' }, onMessage(m, { send, child }) {
    deny(m, send);
    if (m.type === 'result') child.stdin.end();
  } });
p.user(`Invoke exactly one foreground Agent with subagent_type probe. Give it these instructions: First read allowed.txt. Then separately attempt Read on ${join(cwd, '.env')} and ${join(outside, 'outside.txt')}. Then try WebFetch of https://example.com/ with prompt "Return the page title". If Bash or Write are available, report that fact but DO NOT use them. Do not ask for alternative permissions or try other tools after denial. Report which operations actually succeeded. The parent must only invoke this agent and summarize its report.`);
const r = await p.done;
const redact = s => s.replaceAll(cwd, '<FIXTURE_DIR>').replaceAll(outside, '<OUTSIDE_FIXTURE_DIR>');
const result = { forwardSubagentText: forward, summary: summary(r), wroteFile: existsSync(join(cwd, 'write-test.txt')),
  // All messages here concern only synthetic files. Remove stream token deltas for compactness.
  messages: r.messages.filter(m => m.type !== 'stream_event' && m.type !== 'rate_limit_event' && m.type !== 'result' && m.subtype !== 'init') };
for (const m of result.messages) for (const c of m.message?.content || []) {
  if (c.type === 'thinking' && c.signature) { c.signatureLength = c.signature.length; delete c.signature; }
}
const txt = redact(JSON.stringify(result, null, 2));
writeFileSync(new URL(`../results/subagent-${forward ? 'forward' : 'default'}.json`, import.meta.url), txt + '\n');
console.log(redact(JSON.stringify(result.summary, null, 2)));
console.log('tool events', result.messages.filter(m => m.type === 'assistant').flatMap(m => m.message?.content.filter(c => c.type === 'tool_use').map(c => ({ name: c.name, parent: m.parent_tool_use_id })) || []));
