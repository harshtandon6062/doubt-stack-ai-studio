#!/usr/bin/env node
// Fake `claude -p --input-format stream-json --output-format stream-json --include-partial-messages`
// binary for offline Doubt Stack v2 tests (no subscription, internet, or personal Chrome profile needed).
import readline from 'node:readline';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.332-fake (Fake Claude)');
  process.exit(0);
}

const modelIdx = args.indexOf('--model');
const model = modelIdx >= 0 ? args[modelIdx + 1] : 'sonnet';
const settingsIdx = args.indexOf('--settings');
let parsedSettings = {};
try { parsedSettings = settingsIdx >= 0 ? JSON.parse(args[settingsIdx + 1]) : {}; } catch {}

const defaultDelayMs = Number(process.env.FAKE_CLAUDE_CHUNK_MS || 15);
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let turnCount = 0;
let activeAbort = null;
const permWaiters = new Map();

function emitInit() {
  send({ type: 'system', subtype: 'init', model: `claude-${model}-fake`, cwd: process.cwd() });
  send({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.14, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
  });
}

async function runTurn(content) {
  turnCount++;
  const textIn = typeof content === 'string' ? content : JSON.stringify(content);
  const aborted = { stopped: false };
  activeAbort = aborted;

  if (turnCount === 1) emitInit();

  const slowMatch = /\[SLOW:(\d+)\]/.exec(textIn);
  const chunkMs = slowMatch ? Number(slowMatch[1]) : defaultDelayMs;

  if (/\[CRASH\]/.test(textIn)) {
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Partial before crash. ' } } });
    await sleep(Math.max(10, chunkMs));
    process.stderr.write('Simulated crash in fake-claude\n');
    process.exit(1);
  }

  if (/\[API_ERROR\]/.test(textIn)) {
    await sleep(Math.max(5, chunkMs));
    send({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'API Error 400: simulated invalid request',
      usage: { input_tokens: 50, output_tokens: 0 },
      total_cost_usd: 0,
    });
    activeAbort = null;
    return;
  }

  const wsMatch = /\[WEBSEARCH:([^\]]+)\]/.exec(textIn);
  if (wsMatch) {
    const query = wsMatch[1];
    const allowedInSettings = Array.isArray(parsedSettings?.permissions?.allow) &&
      parsedSettings.permissions.allow.includes('WebSearch');
    if (!allowedInSettings) {
      // Simulate CLI requesting permission if WebSearch wasn't allowed in --settings.
      const reqId = 'ws-' + crypto.randomUUID();
      const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
      send({
        type: 'control_request',
        request_id: reqId,
        request: { subtype: 'can_use_tool', tool_name: 'WebSearch', input: { query }, description: `Search ${query}` },
      });
      await waitDecision;
    }
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-ws', name: 'WebSearch', input: { query } }] } });
    const out = `WebSearch ran automatically (${allowedInSettings ? 'allowed-by-settings' : 'allowed-by-stdio'}) for "${query}".`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 100, output_tokens: 25, server_tool_use: { web_search_requests: 1 } }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const permMatch = /\[PERM:([^\]]+)\]/.exec(textIn);
  if (permMatch) {
    const url = permMatch[1];
    const reqId = 'perm-' + crypto.randomUUID();
    const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
    send({
      type: 'control_request',
      request_id: reqId,
      request: { subtype: 'can_use_tool', tool_name: 'WebFetch', input: { url }, description: `Fetch ${url}` },
    });
    const decision = await waitDecision;
    const verdict = decision?.behavior === 'allow' ? `Allowed fetch of ${url}.` : `Denied fetch of ${url}.`;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-wf', name: 'WebFetch', input: { url } }] } });
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: verdict } } });
    send({ type: 'result', subtype: 'success', result: verdict, usage: { input_tokens: 120, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  let chunks;
  const largeMatch = /\[LARGE:(\d+)\]/.exec(textIn);
  if (largeMatch) {
    const size = Number(largeMatch[1]);
    const block = 'A'.repeat(4000) + '\n';
    const count = Math.ceil(size / block.length);
    chunks = Array.from({ length: count }, () => block);
  } else if (/\[ECHO_ENV\]/.test(textIn)) {
    const info = {
      pid: process.pid,
      turnCount,
      model,
      DISABLE_AUTOUPDATER: process.env.DISABLE_AUTOUPDATER || '',
      DISABLE_COMPACT: process.env.DISABLE_COMPACT || '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC || '',
      hasHistory: textIn.includes('Earlier in this same doubt:'),
    };
    chunks = [JSON.stringify(info)];
  } else if (/\[ECHO_PROMPT\]/.test(textIn)) {
    const snap = (/Saved snapshot: ([^\n]+)/.exec(textIn) || [])[1] || 'none';
    const passage = (/<passage>\n([\s\S]*?)\n<\/passage>/.exec(textIn) || [])[1] || 'none';
    const cwdName = path.basename(process.cwd());
    const hasHistory = textIn.includes('Earlier in this same doubt:');
    chunks = [
      `Echo from ${cwdName} (pid=${process.pid}, turn=${turnCount}, history=${hasHistory}). `,
      `Snapshot=${snap}. `,
      `Passage=${passage}.`,
    ];
  } else {
    const qMatch = /Student's question:\s*([^\n]+)/.exec(textIn);
    const q = (qMatch ? qMatch[1] : textIn).replace(/\[[A-Z_]+(?::[^\]]+)?\]/g, '').trim().slice(0, 80);
    const cwdName = path.basename(process.cwd());
    chunks = [
      `Tutor answer (turn ${turnCount}, ${cwdName}): `,
      `regarding "${q}". `,
      'This second sentence gives a clear anchor for nested doubts.',
    ];
  }

  let acc = '';
  for (const ch of chunks) {
    if (aborted.stopped) break;
    await sleep(chunkMs);
    if (aborted.stopped) break;
    acc += ch;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ch } } });
  }

  send({
    type: 'result',
    subtype: aborted.stopped ? 'interrupted' : 'success',
    result: acc,
    usage: { input_tokens: 150, output_tokens: Math.max(10, Math.ceil(acc.length / 4)) },
    total_cost_usd: 0,
  });
  activeAbort = null;
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'user') {
    const content = msg.message?.content ?? '';
    void runTurn(content);
  } else if (msg.type === 'control_response') {
    const id = msg.response?.request_id;
    const resolve = permWaiters.get(id);
    if (resolve) {
      permWaiters.delete(id);
      resolve(msg.response?.response);
    }
  } else if (msg.type === 'control_request' && msg.request?.subtype === 'interrupt') {
    if (activeAbort) activeAbort.stopped = true;
  }
});
rl.on('close', () => process.exit(0));
