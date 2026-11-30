// Local fake Messages server: no real API calls, credentials or account data logged.
// Usage: node mock-wire.mjs cache [0|1|2|3]
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { launch, summary, deny } from './runner.mjs';
const mode = process.argv[2] || 'cache';
if (mode !== 'cache') throw new Error('Only cache wire-shape experiments are supported.');
const variant = process.argv[3] || '0';
const requests = [];
const markers = (obj, path = '') => {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj).flatMap(([k, v]) => k === 'cache_control' ? [{ path: `${path}.${k}`, value: v }] : markers(v, `${path}.${k}`));
};
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  let body; try { body = JSON.parse(raw); } catch { body = {}; }
  if (!req.url.includes('/messages')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); return; }
  const index = requests.length;
  requests.push({ path: req.url, model: body.model, stream: body.stream, markers: markers(body), tools: body.tools?.map(x => x.name), topLevelCache: body.cache_control,
    messages: body.messages?.map(m => ({ role: m.role, blocks: typeof m.content === 'string' ? [{ type: 'text', chars: m.content.length, prefix: m.content.slice(0, 100) }] : m.content?.map(c => ({ type: c.type, chars: c.text?.length, prefix: c.text?.slice(0, 100) })) })) });
  const inputTokens = 32;
  const usage = { input_tokens: inputTokens, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const msg = { id: `msg_fixture_${index}`, type: 'message', role: 'assistant', content: [{ type: 'text', text: 'OK' }], model: body.model, stop_reason: 'end_turn', stop_sequence: null, usage };
  if (!body.stream) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(msg)); return; }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const emit = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  emit({ type: 'message_start', message: { ...msg, content: [], stop_reason: null, usage: { ...usage, output_tokens: 0 } } });
  emit({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  emit({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } });
  emit({ type: 'content_block_stop', index: 0 });
  emit({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage });
  emit({ type: 'message_stop' }); res.end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const env = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: 'synthetic-not-a-secret', CLAUDE_CODE_PROMPT_CACHE_TTL: '1h', CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL: '1h' };
const settings = { idleCompaction: false, precomputeCompactionEnabled: false };
let turn = 0;
const p = launch({ env, settings, timeout: 45000, onMessage(m, { send, child }) {
  deny(m, send);
  if (m.type === 'result') {
    if (++turn === 2 || m.is_error) child.stdin.end();
    else p.user('Reply OK again.');
  }
} });
const n = mode === 'cache' ? Number(variant) : 0;
p.user([...Array.from({ length: n }, (_, i) => ({ type: 'text', text: `Fixture bookmark ${i}. ` + 'Synthetic source sentence. '.repeat(100), cache_control: { type: 'ephemeral', ttl: '1h' } })), { type: 'text', text: 'Reply only OK.' }]);
const run = await p.done;
server.close();
const result = { mode, variant, mock: true, note: 'Fake API-key endpoint with forced 1h TTL. Shows local request construction only; account routing differs from Pro. Not evidence of server acceptance or Pro accounting.', requests, summary: summary(run) };
writeFileSync(new URL(`../results/mock-${mode}-${variant}.json`, import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
