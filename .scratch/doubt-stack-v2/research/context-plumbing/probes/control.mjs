// Usage: node control.mjs default|disable-auto|disable-all|setting-off|window
import { launch, summary, deny } from './runner.mjs';
import { writeFileSync } from 'node:fs';
const variant = process.argv[2] || 'default';
const env = {}; const settings = {};
if (variant === 'disable-auto') env.DISABLE_AUTO_COMPACT = '1';
if (variant === 'disable-all') env.DISABLE_COMPACT = '1';
if (variant === 'setting-off') settings.autoCompactEnabled = false;
if (variant === 'window') env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '100000';
const responses = [];
const p = launch({ env, settings, timeout: 45000, slashDisabled: variant === 'slash-disabled', tools: 'Read', onMessage(m, { send, child }) {
  deny(m, send);
  if (m.type === 'control_response') {
    responses.push(m);
    if (m.response?.request_id === 'init') {
      send({ type: 'control_request', request_id: 'context', request: { subtype: 'get_context_usage', detail: 'summary' } });
      send({ type: 'control_request', request_id: 'settings', request: { subtype: 'get_settings' } });
    }
    if (responses.length === 3) child.stdin.end();
  }
} });
p.send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } });
const run = await p.done;
// Keep no account metadata, file paths, user settings or configured environment values.
const result = { variant, summary: summary(run), responses: responses.map(m => {
  const r = m.response; const v = r?.response;
  if (r?.request_id === 'init') return { request: 'init', subtype: r.subtype, commands: v?.commands?.map(c => c.name) };
  if (r?.request_id === 'settings') return { request: 'settings', subtype: r.subtype, keys: Object.keys(v || {}), autoCompactEnabled: v?.effective?.autoCompactEnabled, error: r.error };
  return { request: r?.request_id, subtype: r?.subtype, value: v && Object.fromEntries(['maxTokens', 'rawMaxTokens', 'autocompactSource', 'autoCompactThreshold', 'isAutoCompactEnabled', 'model', 'apiUsage'].map(k => [k, v[k]])), error: r?.error };
}) };
writeFileSync(new URL(`../results/control-${variant}.json`, import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
