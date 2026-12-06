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

const argValue = (flag, fallback = '') => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const model = argValue('--model', 'claude-sonnet-5-5');
const effort = argValue('--effort', '');
const systemPrompt = argValue('--system-prompt', '');
const toolsArg = argValue('--tools', '');
let parsedSettings = {};
try {
  const rawSettings = argValue('--settings', '');
  parsedSettings = rawSettings ? JSON.parse(rawSettings) : {};
} catch {}

const defaultDelayMs = Number(process.env.FAKE_CLAUDE_CHUNK_MS || 15);
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let turnCount = 0;
let lifetimeCacheMarkerCount = 0;
let activeAbort = null;
const permWaiters = new Map();

function emitInit() {
  send({ type: 'system', subtype: 'init', model: `claude-${model}-fake`, cwd: process.cwd() });
  send({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.14, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
  });
}

function inspectContent(content) {
  const isArray = Array.isArray(content);
  const blocks = isArray
    ? content.map((b, index) => ({
        index,
        type: b?.type || 'text',
        text: typeof b?.text === 'string' ? b.text : '',
        cache_control: b?.cache_control ? { ...b.cache_control } : null,
        ...(b?.type === 'image' ? { mediaType: b.source?.media_type || '', sourceType: b.source?.type || '', dataLength: String(b.source?.data || '').length } : {}),
      }))
    : [{ index: 0, type: 'text', text: String(content ?? ''), cache_control: null }];
  const cacheMarkers = blocks
    .filter((b) => b.cache_control != null)
    .map((b) => ({ index: b.index, cache_control: b.cache_control }));
  return { isArray, blocks, cacheMarkers };
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((b) => (typeof b?.text === 'string' ? b.text : JSON.stringify(b))).join('\n');
  }
  return JSON.stringify(content ?? '');
}

async function runTurn(content) {
  turnCount++;
  const inspected = inspectContent(content);
  lifetimeCacheMarkerCount += inspected.cacheMarkers.length;
  const textIn = extractTextFromContent(content);
  const tailText = inspected.blocks.length ? inspected.blocks[inspected.blocks.length - 1].text : textIn;
  const aborted = { stopped: false };
  activeAbort = aborted;

  if (turnCount === 1) emitInit();

  const slowMatch = /\[SLOW:(\d+)\]/.exec(tailText) || /\[SLOW:(\d+)\]/.exec(textIn);
  const chunkMs = slowMatch ? Number(slowMatch[1]) : defaultDelayMs;

  if (/\[CRASH\]/.test(tailText)) {
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Partial before crash. ' } } });
    await sleep(Math.max(10, chunkMs));
    process.stderr.write('Simulated crash in fake-claude\n');
    process.exit(1);
  }

  if (/\[CACHE_400\]/.test(tailText) && (inspected.cacheMarkers.length > 0 || lifetimeCacheMarkerCount > 0)) {
    await sleep(Math.max(5, chunkMs));
    send({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'API Error 400: A maximum of 4 blocks with cache_control may be provided.',
      usage: { input_tokens: 50, output_tokens: 0 },
      total_cost_usd: 0,
    });
    activeAbort = null;
    return;
  }

  if (/\[API_ERROR\]/.test(tailText)) {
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

  const wsMatch = /\[WEBSEARCH:([^\]]+)\]/.exec(tailText);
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
    const out = `WebSearch ran automatically (${allowedInSettings ? 'allowed-by-settings' : 'allowed-by-stdio'}) for "${query}".\n\nTakeaway: WebSearch verified "${query}" automatically.`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 100, output_tokens: 25, server_tool_use: { web_search_requests: 1 } }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const permMatch = /\[PERM:([^\]]+)\]/.exec(tailText);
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
    const verdict = decision?.behavior === 'allow'
      ? `Allowed fetch of ${url}.\n\nTakeaway: Fetched ${url} with approval.`
      : `Denied fetch of ${url}.\n\nTakeaway: Fetch of ${url} was denied.`;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-wf', name: 'WebFetch', input: { url } }] } });
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: verdict } } });
    send({ type: 'result', subtype: 'success', result: verdict, usage: { input_tokens: 120, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  let chunks;
  const largeMatch = /\[LARGE:(\d+)\]/.exec(tailText);
  const padMatch = /\[PAD:(\d+)\]/.exec(tailText);
  const takeawayMatch = /\[TAKEAWAY:([^\]]+)\]/.exec(tailText);

  if (largeMatch) {
    const size = Number(largeMatch[1]);
    const block = 'A'.repeat(4000) + '\n';
    const count = Math.ceil(size / block.length);
    chunks = Array.from({ length: count }, () => block);
  } else if (/\[ECHO_BLOCKS\]/.test(tailText)) {
    const info = {
      pid: process.pid,
      turnCount,
      model,
      effort,
      tools: toolsArg,
      cwd: process.cwd(),
      systemPrompt,
      env: {
        DISABLE_AUTOUPDATER: process.env.DISABLE_AUTOUPDATER || '',
        DISABLE_COMPACT: process.env.DISABLE_COMPACT || '',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC || '',
      },
      contentIsArray: inspected.isArray,
      blockCount: inspected.blocks.length,
      blocks: inspected.blocks,
      cacheMarkers: inspected.cacheMarkers,
      cacheMarkerCount: inspected.cacheMarkers.length,
      lifetimeCacheMarkerCount,
    };
    const body = JSON.stringify(info);
    chunks = takeawayMatch ? [body, `\n\nTakeaway: ${takeawayMatch[1]}`] : [body];
  } else if (/\[ECHO_ENV\]/.test(tailText)) {
    const info = {
      pid: process.pid,
      turnCount,
      model,
      effort,
      DISABLE_AUTOUPDATER: process.env.DISABLE_AUTOUPDATER || '',
      DISABLE_COMPACT: process.env.DISABLE_COMPACT || '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC || '',
      hasHistory: textIn.includes('Earlier in this same doubt:'),
    };
    chunks = [JSON.stringify(info)];
  } else if (/\[ECHO_PROMPT\]/.test(tailText)) {
    const snap = (/Saved snapshot: ([^\n]+)/.exec(textIn) || [])[1] || 'none';
    const passage = (/<passage>\n([\s\S]*?)\n<\/passage>/.exec(tailText) || [])[1] || 'none';
    const cwdName = path.basename(process.cwd());
    const hasHistory = textIn.includes('Earlier in this same doubt:');
    chunks = [
      `Echo from ${cwdName} (pid=${process.pid}, turn=${turnCount}, history=${hasHistory}). `,
      `Snapshot=${snap}. `,
      `Passage=${passage}.`,
    ];
  } else {
    const qMatch = /Student's question:\s*([^\n]+)/.exec(tailText);
    const q = (qMatch ? qMatch[1] : tailText).replace(/\[[A-Z0-9_]+(?::[^\]]+)?\]/g, '').trim().slice(0, 80);
    const cwdName = path.basename(process.cwd());
    const padStr = padMatch ? (' ' + 'detail '.repeat(Math.max(1, Math.ceil(Number(padMatch[1]) / 7))).slice(0, Number(padMatch[1]))) : '';
    const takeaway = takeawayMatch
      ? takeawayMatch[1].trim()
      : `Core point for "${q || 'this passage'}".`;
    // Picture Anchors: acknowledge inline image blocks and answer the one-line title request.
    const images = inspected.blocks.filter((b) => b.type === 'image');
    const imageNote = images.length
      ? ` Saw ${images.length} inline image block(s) (${images.map((b) => `${b.mediaType} ${b.sourceType} ${b.dataLength} chars`).join(', ')}).`
      : '';
    const wantsTitle = /write "Picture title: </.test(tailText);
    chunks = [
      `Tutor answer (turn ${turnCount}, ${cwdName}): `,
      `regarding "${q}". `,
      `This second sentence gives a clear anchor for nested doubts.${padStr}${imageNote}`,
      ...(wantsTitle ? [`\n\nPicture title: Fake ${/a frame of a video/.test(tailText) ? 'video still' : 'figure'} from turn ${turnCount}`] : []),
      `\n\nTakeaway: ${takeaway}`,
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
