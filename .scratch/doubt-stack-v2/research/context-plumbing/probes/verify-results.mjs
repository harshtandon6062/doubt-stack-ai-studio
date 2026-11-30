// Verify the saved research evidence; makes no model or network calls.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../results/', import.meta.url);
const get = name => JSON.parse(readFileSync(new URL(name + '.json', root), 'utf8'));
let checks = 0;
const check = (condition, message) => { assert(condition, message); checks++; };
for (const name of ['default', 'disable-auto', 'disable-all', 'setting-off', 'window', 'slash-disabled']) {
  const j = get('control-' + name);
  const value = j.responses.find(r => r.request === 'context').value;
  check(value.isAutoCompactEnabled === ['default', 'window', 'slash-disabled'].includes(name), `automatic state: ${name}`);
  const commands = j.responses.find(r => r.request === 'init').commands;
  check(commands.includes('compact') === !['disable-all', 'slash-disabled'].includes(name), `compact command list: ${name}`);
  if (name === 'window') check(value.maxTokens === 100000 && value.autoCompactThreshold === 67000, 'window and trigger');
}
for (const name of ['default', 'disable-auto', 'disable-all', 'slash-disabled']) {
  const j = get('compact-command-' + name).summary;
  check(j.compactions.some(m => m.subtype === 'compact_boundary') === ['default', 'disable-auto'].includes(name), `manual dispatch: ${name}`);
}
for (const name of ['cache-live-0', 'cache-live-1', 'cache-sonnet-1-six-turns']) {
  const j = get(name);
  check(j.code === 0 && j.results.every(r => !r.is_error), `cache success: ${name}`);
  check(j.results.slice(1).every(r => r.usage.cache_read_input_tokens > 10000), `actual cache reads: ${name}`);
}
check(get('cache-sonnet-1-six-turns').results.length === 6, 'six Sonnet turns');
for (const [name, expected] of [['cache-live-2', 5], ['cache-live-3', 6], ['cache-sonnet-2', 5]]) {
  const j = get(name);
  check(j.results[0].is_error && j.results[0].result.includes(`Found ${expected}.`), `server breakpoint count: ${name}`);
}
for (const name of ['default', 'forward']) {
  const j = get('subagent-' + name);
  const uses = j.messages.filter(m => m.type === 'assistant').flatMap(m => (m.message.content || []).filter(c => c.type === 'tool_use').map(c => ({ ...c, parent: m.parent_tool_use_id })));
  const agent = uses.find(c => c.name === 'Agent');
  check(!!agent && uses.filter(c => c.parent === agent.id).length >= 4, `nested calls: ${name}`);
  const perm = j.messages.find(m => m.type === 'control_request' && m.request.tool_name === 'WebFetch');
  check(!!perm?.request.agent_id && !!perm.request.tool_use_id, `child permission identity: ${name}`);
  const results = j.messages.filter(m => m.type === 'user' && Array.isArray(m.message.content)).flatMap(m => m.message.content.filter(c => c.type === 'tool_result'));
  check(results.some(c => c.tool_use_id === perm.request.tool_use_id && c.is_error && c.content.includes('permission denied')), `host deny round-trip: ${name}`);
  check(results.some(c => c.is_error && String(c.content).includes('--restricted confines')), `restricted boundary: ${name}`);
  check(results.some(c => c.is_error && String(c.content).includes('denied by your permission settings')), `explicit deny: ${name}`);
}
const mem = get('memory');
check(mem.processCount === 4 && mem.runs.every(r => r.code === 0 && !r.timedOut), 'four memory processes exited cleanly');
check(mem.runs[0].results.length === 5 && mem.runs[0].results.every(r => !r.is_error), 'five memory workload turns');
check(mem.runs[0].results[1].usage.cache_creation_input_tokens > 70000, 'representative Source size');
check(get('pro-allowance').state === 'stopped-on-error', 'meter limitation retained');
check(get('lifetime-interrupted').state === 'interrupted-by-host-restart', 'host-restart confounder retained');
for (const name of readdirSync(root).filter(n => n.endsWith('.json') && n !== 'pro-accounting.json')) {
  const raw = readFileSync(new URL(name, root), 'utf8');
  JSON.parse(raw);
  check(!/sk-ant-[A-Za-z0-9_-]{12}|Bearer\s+[A-Za-z0-9_.-]{12}/.test(raw), `no credential-shaped values: ${name}`);
}
console.log(`${checks} evidence checks passed`);
