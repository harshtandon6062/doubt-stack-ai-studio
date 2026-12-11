#!/usr/bin/env node
// Fake `claude -p --input-format stream-json --output-format stream-json --include-partial-messages`
// binary for offline Doubt Stack v2 tests (no subscription, internet, or personal Chrome profile needed).
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
if (args.includes('--help')) { console.log('--restricted --setting-sources'); process.exit(0); }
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

let mcpReady = false;
let mcpStatusChecks = 0;
const mcpStarted = Date.now();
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
  if (process.env.FAKE_MODEL_LOG) fs.appendFileSync(process.env.FAKE_MODEL_LOG, JSON.stringify({ model, tools: toolsArg }) + '\n');
  // Narrow auxiliary Topic fixture; ordinary Tutor messages keep their existing path.
  let auxiliaryData;
  try { auxiliaryData = JSON.parse(textIn); } catch {}
  if (['watch-list', 'watch-judge'].includes(auxiliaryData?.task)) {
    if (process.env.FAKE_WATCH_LOG) fs.appendFileSync(process.env.FAKE_WATCH_LOG, JSON.stringify({ model, tools: toolsArg, prompt: auxiliaryData }) + '\n');
    const quotes = ['Two plus two is five.', 'Another claim.', 'Third claim.', 'Fourth claim.', 'Minor nit.', 'Unverified claim.'];
    const result = auxiliaryData.task === 'watch-list'
      ? { claims: [...quotes, quotes[0], 'Invented claim.'].map(quote => ({ quote })) }
      : { sourceRead: true, claims: quotes.map((quote, i) => ({ quote, verdict: 'Tutor disagrees', materiality: i === 3 ? 'high' : i === 4 ? 'low' : 'medium', right: 'Two plus two is four.', ...(i !== 5 ? { evidence: { kind: 'calculation', code: '2 + 2 = 4' } } : {}) })) };
    send({ type: 'result', subtype: 'success', result: process.env[auxiliaryData.task === 'watch-list' ? 'FAKE_WATCH_LIST_RESPONSE' : 'FAKE_WATCH_JUDGE_RESPONSE'] || '```json\n' + JSON.stringify(result) + '\n```' });
    return;
  }
  if (auxiliaryData?.task === 'revision-summary') {
    if (process.env.FAKE_REVISION_LOG) fs.appendFileSync(process.env.FAKE_REVISION_LOG, JSON.stringify({ model, tools: toolsArg, prompt: textIn }) + '\n');
    send({ type: 'result', subtype: 'success', result: 'Study summary: ' + auxiliaryData.entries.map(e => e.takeaway).filter(Boolean).join(' ') });
    return;
  }
  if (auxiliaryData?.task === 'topic-match') {
    if (process.env.FAKE_TOPIC_LOG) fs.appendFileSync(process.env.FAKE_TOPIC_LOG, JSON.stringify({ model, tools: toolsArg, prompt: textIn }) + '\n');
    if (process.env.FAKE_TOPIC_DELAY_MS) await sleep(Number(process.env.FAKE_TOPIC_DELAY_MS));
    const topic = auxiliaryData.topics.find(t => t.name === process.env.FAKE_TOPIC_MATCH_NAME);
    send({ type: 'result', subtype: 'success', result: process.env.FAKE_TOPIC_RESPONSE || JSON.stringify({ topicId: topic?.id || null }) });
    return;
  }
  const aborted = { stopped: false };
  activeAbort = aborted;

  if (turnCount === 1) emitInit();

  if (systemPrompt.startsWith('Doubt Stack Source contents job.')) {
    const input = JSON.parse(textIn);
    if (process.env.FAKE_AUXILIARY_LOG) fs.appendFileSync(process.env.FAKE_AUXILIARY_LOG, JSON.stringify({ task: input.task, model, tools: toolsArg, pid: process.pid }) + '\n');
    await sleep(Number(process.env.FAKE_AUXILIARY_DELAY_MS || 30));
    const result = process.env.FAKE_SECTION_FAILURE === '1' ? 'invalid contents' : JSON.stringify(input.sections.map((s) => ({ id: s.id, summary: `Overview of ${s.id}.` })));
    send({ type: 'result', subtype: 'success', result });
    activeAbort = null;
    return;
  }

  const slowMatch = /\[SLOW:(\d+)\]/.exec(tailText) || /\[SLOW:(\d+)\]/.exec(textIn);
  const chunkMs = slowMatch ? Number(slowMatch[1]) : defaultDelayMs;

  const thinkMatch = /\[THINK:([^\]]+)\]/.exec(tailText);
  if (thinkMatch) {
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: thinkMatch[1] } } });
  }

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

  if (/\[BACKGROUND_AGENT(?:_SNAPSHOT)?\]/.test(tailText)) {
    const input = { subagent_type: 'doubt-verifier', prompt: 'Verify', run_in_background: true };
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'agent-call', name: 'Agent', input }] } });
    const agentReq = crypto.randomUUID();
    const agentWait = new Promise(resolve => permWaiters.set(agentReq, resolve));
    send({ type: 'control_request', request_id: agentReq, request: { subtype: 'can_use_tool', tool_name: 'Agent', tool_use_id: 'agent-call', input } });
    const agentDecision = await agentWait;
    if (agentDecision.behavior !== 'allow') {
      send({ type: 'result', subtype: 'success', result: 'Agent denied.' });
      activeAbort = null;
      return;
    }
    const snapshotOnly = tailText.includes('[BACKGROUND_AGENT_SNAPSHOT]');
    send(snapshotOnly ? { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'agent-bg', task_type: 'local_agent' }] } : { type: 'system', subtype: 'task_started', task_id: 'agent-bg', tool_use_id: 'agent-call', task_type: 'local_agent' });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'agent-call', content: 'Agent running in background' }] } });
    send({ type: 'result', subtype: 'success', result: 'Parent answer.' });
    await sleep(30);
    const correlation = { agent_id: 'agent-bg', parent_tool_use_id: 'agent-call' };
    send({ type: 'stream_event', ...correlation, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'CHILD_TEXT' } } });
    // A child must go through the same secret-file evaluator as its parent.
    const readReq = crypto.randomUUID();
    const readWait = new Promise(resolve => permWaiters.set(readReq, resolve));
    send({ type: 'control_request', ...correlation, request_id: readReq, request: { subtype: 'can_use_tool', tool_name: 'Read', tool_use_id: 'child-secret', input: { file_path: '.env' } } });
    await readWait;
    const tool = 'mcp__claude_ai_Gmail__gmail_read_message';
    send({ type: 'assistant', ...correlation, message: { content: [{ type: 'tool_use', id: 'child-read', name: tool, input: { message_id: 'msg-private' } }] } });
    const reqId = crypto.randomUUID();
    const decision = new Promise(resolve => permWaiters.set(reqId, resolve));
    send({ type: 'control_request', ...correlation, request_id: reqId, request: { subtype: 'can_use_tool', tool_name: tool, tool_use_id: 'child-read', input: { message_id: 'msg-private' } } });
    const reply = await decision;
    send({ type: 'user', ...correlation, message: { content: [{ type: 'tool_result', tool_use_id: 'child-read', content: 'PRIVATE_MAIL_BODY', is_error: reply.behavior !== 'allow' }] } });
    send(snapshotOnly ? { type: 'system', subtype: 'background_tasks_changed', tasks: [] } : { type: 'system', subtype: 'task_notification', task_id: 'agent-bg', tool_use_id: 'agent-call', status: 'completed' });
    activeAbort = null;
    return;
  }

  const connectorCalls = /\[CONNECTOR_CALLS(?::(drive|calendar|sheets|docs))?\]/.exec(tailText);
  if (connectorCalls) {
    const decisions = [];
    const [server, read, write] = {
      gmail: ['Gmail', 'gmail_read_message', 'gmail_send_message'],
      drive: ['Google_Drive', 'fetch', 'write'],
      calendar: ['Google_Calendar', 'gcal_list_events', 'gcal_create_event'],
      sheets: ['Google_Sheets', 'gsheets_read_range', 'gsheets_write_range'],
      docs: ['Claude_Docs', 'fetch', 'edit'],
    }[connectorCalls[1] || 'gmail'];
    const names = [read, read, write, 'delete', read + '_evil'];
    for (const [index, name] of names.entries()) {
      const tool = 'mcp__claude_ai_' + server + '__' + name;
      const id = 'connector-' + index;
      const input = { message_id: 'msg-private', query: 'PRIVATE_MAIL_BODY' };
      send({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } });
      const reqId = crypto.randomUUID();
      const decision = new Promise(resolve => permWaiters.set(reqId, resolve));
      send({ type: 'control_request', request_id: reqId, request: { subtype: 'can_use_tool', tool_name: tool, tool_use_id: id, input } });
      const reply = await decision;
      decisions.push(reply.behavior);
      send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'PRIVATE_MAIL_BODY', is_error: reply.behavior !== 'allow' }] } });
    }
    send({ type: 'result', subtype: 'success', result: decisions.join(',') });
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
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-wf', is_error: decision?.behavior !== 'allow', content: verdict }] } });
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: verdict } } });
    send({ type: 'result', subtype: 'success', result: verdict, usage: { input_tokens: 120, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const sfMatch = /\[SEARCH_AND_FETCH:([^|\]]+)\|([^|\]]+)\|([^\]]+)\]/.exec(tailText);
  if (sfMatch) {
    const [, query, resultUrl, fetchUrl] = sfMatch;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-ws-sf', name: 'WebSearch', input: { query } }] } });
    send({
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'tu-ws-sf',
          content: JSON.stringify([{ title: 'Search Result', url: resultUrl }]),
        }],
      },
    });
    const reqId = 'sf-' + crypto.randomUUID();
    const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
    send({
      type: 'control_request',
      request_id: reqId,
      request: { subtype: 'can_use_tool', tool_name: 'WebFetch', input: { url: fetchUrl }, description: `Fetch ${fetchUrl}` },
    });
    const decision = await waitDecision;
    const verdict = decision?.behavior === 'allow'
      ? `Search+Fetch allowed for ${fetchUrl}.\n\nTakeaway: Fetched ${fetchUrl}.`
      : `Search+Fetch denied for ${fetchUrl}.\n\nTakeaway: Fetch denied for ${fetchUrl}.`;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-wf-sf', name: 'WebFetch', input: { url: fetchUrl } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-wf-sf', is_error: decision?.behavior !== 'allow', content: verdict }] } });
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: verdict } } });
    send({ type: 'result', subtype: 'success', result: verdict, usage: { input_tokens: 120, output_tokens: 20, server_tool_use: { web_search_requests: 1 } }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const readMatch = /\[READ_TOOL:([^\]]+)\]/.exec(tailText);
  if (readMatch) {
    const filePath = readMatch[1];
    const reqId = 'rd-' + crypto.randomUUID();
    const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
    send({
      type: 'control_request',
      request_id: reqId,
      request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: filePath }, description: `Read ${filePath}` },
    });
    const decision = await waitDecision;
    let body = '';
    let isErr = false;
    if (decision?.behavior === 'allow') {
      try {
        const snippet = fs.readFileSync(filePath, 'utf8').slice(0, 300);
        body = `Read allowed: ${snippet}`;
      } catch (e) {
        body = `Read allowed (missing): ${e.message}`;
      }
    } else {
      isErr = true;
      body = `Read denied: ${decision?.message || 'Blocked'}`;
    }
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-rd', name: 'Read', input: { file_path: filePath } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-rd', is_error: isErr, content: body }] } });
    const out = `${body}\n\nTakeaway: ${isErr ? 'Read was blocked by policy.' : 'Read completed.'}`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const writeMatch = /\[SCRATCH_WRITE:([^\]]+)\]/.exec(tailText);
  if (writeMatch) {
    const filePath = writeMatch[1];
    const reqId = 'wr-' + crypto.randomUUID();
    const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
    send({
      type: 'control_request',
      request_id: reqId,
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: filePath, content: 'scratch' }, description: `Write ${filePath}` },
    });
    const decision = await waitDecision;
    const ok = decision?.behavior === 'allow';
    const body = ok ? `Write allowed: ${filePath}` : `Write denied: ${decision?.message || 'Blocked'}`;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-wr', name: 'Write', input: { file_path: filePath } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-wr', is_error: !ok, content: body }] } });
    const out = `${body}\n\nTakeaway: ${ok ? 'Wrote to scratch.' : 'Write blocked.'}`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const bashMatch = /\[BASH(?:_CHILD)?:([^\]]+)\]/.exec(tailText);
  if (bashMatch) {
    const reqId = 'bash-' + crypto.randomUUID();
    const input = { command: bashMatch[1] };
    const correlation = tailText.includes('[BASH_CHILD:') ? { agent_id: 'child-one', parent_tool_use_id: 'agent-use' } : {};
    const waitDecision = new Promise(resolve => permWaiters.set(reqId, resolve));
    send({ type: 'control_request', ...correlation, request_id: reqId, request: { subtype: 'can_use_tool', tool_name: 'Bash', input } });
    const decision = await waitDecision;
    const ok = decision?.behavior === 'allow';
    if (ok) fs.writeFileSync(path.join(process.cwd(), 'fake-bash.txt'), 'fake command output');
    const networkBlocked = ok && /^curl /.test(input.command);
    const body = networkBlocked ? 'curl: (56) CONNECT tunnel failed, response 403' : (ok ? 'Bash allowed' : 'Bash denied');
    if (tailText.includes('[BASH_LIMITS]')) { send({ type: 'result', subtype: 'success', result: JSON.stringify(decision.updatedInput) }); activeAbort = null; return; }
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: reqId, name: 'Bash', input }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: reqId, content: body, is_error: !ok || networkBlocked }] } });
    send({ type: 'result', subtype: 'success', result: networkBlocked ? 'Network blocked' : (ok ? 'Bash allowed' : 'Bash denied') });
    activeAbort = null;
    return;
  }

  const netMatch = /\[BLOCKED_NET:([^\]]+)\]/.exec(tailText);
  if (netMatch) {
    const host = netMatch[1];
    const reqId = 'net-' + crypto.randomUUID();
    const waitDecision = new Promise((resolve) => permWaiters.set(reqId, resolve));
    send({
      type: 'control_request',
      request_id: reqId,
      request: { subtype: 'can_use_tool', tool_name: 'SandboxNetworkAccess', input: { host }, description: `Connect to ${host}` },
    });
    const decision = await waitDecision;
    const ok = decision?.behavior === 'allow';
    const body = ok ? `Network allowed: ${host}` : `Network blocked: ${host}`;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-net', name: 'SandboxNetworkAccess', input: { host } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-net', is_error: !ok, content: body }] } });
    const out = `${body}\n\nTakeaway: ${body}.`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 100, output_tokens: 20 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  const traceDemoMatch = /\[TRACE_DEMO:([^\]]+)\]/.exec(tailText);
  if (traceDemoMatch) {
    const blockedUrl = traceDemoMatch[1];
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Checking scratch notes and verifying external reference.' } } });
    const wrReq = 'wr-demo-' + crypto.randomUUID();
    const wrWait = new Promise((resolve) => permWaiters.set(wrReq, resolve));
    send({
      type: 'control_request',
      request_id: wrReq,
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'scratch/work.txt', content: 'draft' }, description: 'Write scratch/work.txt' },
    });
    await wrWait;
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-demo-wr', name: 'Write', input: { file_path: 'scratch/work.txt' } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-demo-wr', content: 'Wrote scratch/work.txt' }] } });

    const wfReq = 'wf-demo-' + crypto.randomUUID();
    const wfWait = new Promise((resolve) => permWaiters.set(wfReq, resolve));
    send({
      type: 'control_request',
      request_id: wfReq,
      request: { subtype: 'can_use_tool', tool_name: 'WebFetch', input: { url: blockedUrl }, description: `Fetch ${blockedUrl}` },
    });
    const wfDecision = await wfWait;
    const allowed = wfDecision?.behavior === 'allow';
    send({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-demo-wf', name: 'WebFetch', input: { url: blockedUrl } }] } });
    send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-demo-wf', is_error: !allowed, content: allowed ? 'Fetched page' : 'Denied by student' }] } });
    const out = `Trace demo finished (${allowed ? 'allowed' : 'denied'} ${blockedUrl}).\n\nTakeaway: Recorded full turn trace.`;
    send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: out } } });
    send({ type: 'result', subtype: 'success', result: out, usage: { input_tokens: 140, output_tokens: 24 }, total_cost_usd: 0 });
    activeAbort = null;
    return;
  }

  let chunks;
  const largeMatch = /\[LARGE:(\d+)\]/.exec(tailText);
  const padMatch = /\[PAD:(\d+)\]/.exec(tailText);
  const takeawayMatch = /\[TAKEAWAY:([^\]]+)\]/.exec(tailText);

  const factReport = /\[FACT_REPORT:([A-Za-z0-9+/=]+)\]/.exec(tailText);
  if (factReport) {
    chunks = ['Checked the saved passage.\n\n```doubtstack-fact-check\n' + Buffer.from(factReport[1], 'base64').toString('utf8') + '\n```\n\nTakeaway: Review the evidence.'];
  } else if (/\[FACT_CHECK\]/.test(tailText) || /Check this whole answer or page\. Report every material claim\./.test(tailText)) {
    const whole = /audit ALL material claims/.test(tailText);
    const targetMatch = /\[FACT_TARGET:([^:]+):([^\]]+)\]/.exec(tailText);
    const target = targetMatch ? { doubtId: targetMatch[1], turnId: targetMatch[2] } : undefined;
    const claims = (whole ? ['Two plus two is five.', 'Another claim.', 'Third claim.', 'Fourth claim.'] : ['Two plus two is five.']).map(quote => ({
      quote, verdict: 'Tutor disagrees', target,
      evidence: { kind: 'calculation', code: '2 + 2 = 4' }, right: 'Two plus two is four.',
    }));
    if (!whole) claims.push({ quote: 'Another claim.', verdict: 'Tutor disagrees', right: 'Unsupported warning.' });
    chunks = ['The checked answer: Two plus two is five. Another claim. Third claim. Fourth claim.\n\n',
      '```doubtstack-fact-check\n' + JSON.stringify({ sourceRead: true, claims }) + '\n```\n\nTakeaway: Check the calculation.'];
  } else if (/\[MATH_STREAM\]/.test(tailText)) {
    chunks = [
      'Before $x', '^2$ after.\n\n',
      'After the formula we continue reading.\n\n',
      'A fraction $\\fra', 'c{1}{2}$ is inline.\n\n',
      '$', '$\\sum_i x_i', '$', '$\n\n',
      '`$not_math$` stays code.\n\nTakeaway: Math keeps its source.',
    ];
  } else if (largeMatch) {
    const size = Number(largeMatch[1]);
    const block = 'A'.repeat(4000) + '\n';
    const count = Math.ceil(size / block.length);
    chunks = Array.from({ length: count }, () => block);
  } else if (/\[ECHO_BLOCKS\]/.test(tailText)) {
    const info = {
      pid: process.pid,
      mcpReady, mcpStatusChecks,
      turnCount,
      model,
      effort,
      tools: toolsArg,
      args,
      settings: parsedSettings,
      cwd: process.cwd(),
      systemPrompt,
      hasGhToken: Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.GITHUB_PAT),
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
  } else if (msg.type === 'control_request' && msg.request?.subtype === 'mcp_status') {
    mcpStatusChecks++;
    mcpReady = process.env.FAKE_MCP_NEVER_READY !== '1' && Date.now() - mcpStarted >= Number(process.env.FAKE_MCP_DELAY_MS || 0);
    const respondStatus = () => send({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { mcpServers: ['Gmail', 'Google_Drive', 'Google_Calendar', 'Google_Sheets', 'Claude_Docs'].map(name => ({ name: 'claude.ai ' + name.replaceAll('_', ' '), status: mcpReady ? 'connected' : 'pending' })) } } });
    setTimeout(respondStatus, Number(process.env.FAKE_MCP_RESPONSE_MS || 0));
  } else if (msg.type === 'control_request' && msg.request?.subtype === 'interrupt') {
    if (activeAbort) activeAbort.stopped = true;
  }
});
rl.on('close', () => process.exit(0));
