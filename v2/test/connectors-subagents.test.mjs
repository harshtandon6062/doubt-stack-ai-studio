import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createTutorBackend } from '../helper/tutor-backend.mjs';
import { FAKE_CLAUDE, waitUntil, spawnHelperPort } from './lib.mjs';

async function backendFixture(options = {}) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-connectors-'));
  const backend = createTutorBackend({ claudePath: FAKE_CLAUDE, env: { ...process.env, FAKE_CLAUDE_CHUNK_MS: '1', FAKE_MCP_DELAY_MS: '60' }, ...options });
  const events = [];
  const ask = (extra = {}) => backend.ask({ key: 'lesson/d1', lessonId: 'lesson', doubtId: 'd1', turnId: 't1', cwd, contentBlocks: '[ECHO_BLOCKS]', ...extra }, e => events.push(e));
  const next = async pred => { await waitUntil(() => events.some(pred)); return events.find(pred); };
  return { cwd, backend, events, ask, next, async close() { backend.closeAll(); await fs.rm(cwd, { recursive: true, force: true }); } };
}

test('Connectors stay isolated by default; opt-in waits for MCP readiness and rebuilds warm policy', async () => {
  const f = await backendFixture();
  try {
    f.ask();
    const cold = JSON.parse((await f.next(e => e.ev === 'done')).text);
    assert.ok(cold.args.includes('--strict-mcp-config'));
    assert.ok(!cold.tools.split(',').includes('Agent'));
    f.events.length = 0;
    f.ask({ turnId: 't2', connectors: ['gmail'] });
    const enabled = JSON.parse((await f.next(e => e.ev === 'done')).text);
    assert.ok(enabled.args.includes('--restricted'));
    assert.ok(!enabled.args.includes('--strict-mcp-config'));
    assert.equal(enabled.mcpReady, true);
    assert.notEqual(enabled.pid, cold.pid);
  } finally { await f.close(); }
});

test('Every allowed connector call needs a fresh panel decision; writes, unknown tools and disabled connectors cannot prompt', async () => {
  const f = await backendFixture();
  try {
    f.ask({ connectors: ['gmail'], contentBlocks: '[CONNECTOR_CALLS]' });
    const first = await f.next(e => e.ev === 'permission');
    assert.equal(first.tool, 'mcp__claude_ai_Gmail__gmail_read_message');
    assert.equal(f.backend.permissionReply('lesson/d1', first.requestId, true, 'wrong-turn'), false);
    assert.equal(f.backend.permissionReply('lesson/d1', first.requestId, true, 't1'), true);
    await waitUntil(() => f.events.filter(e => e.ev === 'permission').length === 2);
    const second = f.events.filter(e => e.ev === 'permission')[1];
    f.backend.permissionReply('lesson/d1', second.requestId, false, 't1');
    const done = await f.next(e => e.ev === 'done');
    assert.match(done.text, /allow,deny,deny,deny,deny/);
    assert.equal(f.events.filter(e => e.ev === 'permission').length, 2);
    assert.ok(!JSON.stringify(f.events.filter(e => e.ev !== 'permission')).includes('PRIVATE_MAIL_BODY'));
    f.events.length = 0;
    f.ask({ turnId: 't2', contentBlocks: '[CONNECTOR_CALLS]' });
    await f.next(e => e.ev === 'done');
    assert.equal(f.events.filter(e => e.ev === 'permission').length, 0);
  } finally { await f.close(); }
});

test('Background verification keeps its Turn and process alive, inherits policies, and correlates child permissions after parent result', async () => {
  const f = await backendFixture({ maxLive: 1, idleMs: 5, idleCheckMs: 5 });
  try {
    f.ask({ subagents: true, connectors: ['gmail'], contentBlocks: '[BACKGROUND_AGENT]',
      evaluateToolRequest: ({ tool }) => tool === 'Read' ? { action: 'deny', reason: 'secret file denied' } : { action: 'prompt' } });
    const permission = await f.next(e => e.ev === 'permission');
    assert.equal(permission.agentId, 'agent-bg');
    assert.equal(permission.parentToolUseId, 'agent-call');
    assert.equal(permission.toolUseId, 'child-read');
    assert.equal(f.backend.isRunning('lesson/d1', 't1'), true);
    f.backend.evictIdle(Date.now() + 1000);
    assert.equal(f.backend.liveCount(), 1);
    assert.ok(!f.events.some(e => e.ev === 'done'));
    const other = [];
    f.backend.ask({ key: 'other/d1', cwd: f.cwd, contentBlocks: '[ECHO_BLOCKS]' }, e => other.push(e));
    assert.ok(other.some(e => e.ev === 'error' && e.busy));
    f.backend.permissionReply('lesson/d1', permission.requestId, true, 't1');
    const done = await f.next(e => e.ev === 'done');
    assert.equal(done.text, 'Parent answer.');
    assert.ok(!done.text.includes('CHILD_TEXT'));
    const child = f.events.find(e => e.ev === 'tool' && e.id === 'child-read');
    assert.equal(child.agentId, 'agent-bg');
    assert.equal(child.parentToolUseId, 'agent-call');
    const decision = f.events.find(e => e.ev === 'decision' && e.requestId === permission.requestId);
    assert.equal(decision.toolUseId, 'child-read');
    assert.equal(decision.agentId, 'agent-bg');
    const denied = f.events.find(e => e.ev === 'decision' && e.tool === 'Read');
    assert.equal(denied.decision, 'deny');
    assert.match(denied.reason, /secret/);
  } finally { await f.close(); }
});

async function helperFixture() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-connector-helper-'));
  const port = spawnHelperPort({ dataDir });
  let seq = 0;
  const waiting = new Map();
  const events = [];
  port.onMessage.addListener(m => { const w = waiting.get(m.req); if (w) { waiting.delete(m.req); m.type === 'error' ? w.reject(new Error(m.message)) : w.resolve(m); } else events.push(m); });
  const call = (type, payload = {}) => new Promise((resolve, reject) => { const req = ++seq; const timer = setTimeout(() => { waiting.delete(req); reject(new Error('Helper request timed out: ' + type)); }, 8000); waiting.set(req, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } }); port.postMessage({ type, req, ...payload }); });
  return { dataDir, port, events, call, async close() { port.disconnect(); await fs.rm(dataDir, { recursive: true, force: true }); } };
}

test('Lesson opt-in is private immediately, survives stale saves, and saved nested traces omit raw connector content', async () => {
  const f = await helperFixture();
  try {
    const lesson = { v: 2, id: 'connector-lesson', source: { url: 'https://example.com/article', title: 'Public article' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'doubt-1', seq: 1, parent: null, status: 'active', anchor: { quote: 'Passage.' }, turns: [{ id: 't1', q: '[BACKGROUND_AGENT]', st: 'pending', attempt: 1 }] }] };
    const saved = await f.call('lesson.save', { lesson, sourceText: 'Passage.' });
    assert.equal(saved.lesson.privacy, 'public');
    const enabled = await f.call('connectors.set', { lessonId: lesson.id, connectors: ['gmail'] });
    assert.equal(enabled.lesson.privacy, 'private');
    await f.call('lesson.save', { lesson: saved.lesson });
    const loaded = await f.call('lesson.load', { id: lesson.id });
    assert.deepEqual(loaded.lesson.connectors, ['gmail']);
    f.port.postMessage({ type: 'ask', lessonId: lesson.id, doubtId: 'd1', turnId: 't1', question: '[BACKGROUND_AGENT]', subagents: true });
    await waitUntil(() => f.events.some(e => e.ev === 'permission'));
    const permission = f.events.find(e => e.ev === 'permission');
    assert.equal(permission.agentId, 'agent-bg');
    f.port.postMessage({ type: 'permission.reply', lessonId: lesson.id, doubtId: 'd1', turnId: 't1', requestId: permission.requestId, allow: true });
    await waitUntil(() => f.events.some(e => e.ev === 'done'));
    const trace = (await f.call('trace.get', { lessonId: lesson.id, turnId: 't1' })).trace;
    const child = trace.toolCalls.find(t => t.id === 'child-read');
    assert.equal(child.agentId, 'agent-bg');
    assert.equal(child.parentToolUseId, 'agent-call');
    assert.match(child.result, /omitted/);
    assert.ok(trace.decisions.some(d => d.toolUseId === child.id && d.agentId === 'agent-bg' && d.decision === 'allow'));
    assert.ok(trace.decisions.some(d => d.tool === 'Read' && d.decision === 'deny'));
    const savedLesson = (await f.call('lesson.load', { id: lesson.id })).lesson;
    assert.equal(savedLesson.doubts[0].turns[0].a, 'Parent answer.');
    const walk = async dir => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map(e => e.isDirectory() ? walk(path.join(dir, e.name)) : fs.readFile(path.join(dir, e.name), 'utf8')))).flat().join('\n');
    assert.ok(!(await walk(f.dataDir)).includes('PRIVATE_MAIL_BODY'));
    const off = await f.call('connectors.set', { lessonId: lesson.id, connectors: [] });
    assert.deepEqual(off.lesson.connectors, []);
  } finally { await f.close(); }
});

test('Connector readiness failure sends no Turn, and Stop can cancel startup or background work', async () => {
  const f = await backendFixture({ env: { ...process.env, FAKE_MCP_NEVER_READY: '1', DOUBTSTACK_MCP_TIMEOUT_MS: '100' } });
  try {
    f.ask({ connectors: ['gmail'] });
    const error = await f.next(e => e.ev === 'error');
    assert.match(error.message, /Connectors did not become ready/);
    assert.equal(f.events.some(e => e.ev === 'text'), false);
    assert.equal(f.backend.liveCount(), 0);
    f.events.length = 0;
    f.ask({ turnId: 'cancel', connectors: ['gmail'] });
    assert.equal(f.backend.stop('lesson/d1', 'cancel'), true);
    const stopped = await f.next(e => e.ev === 'done');
    assert.equal(stopped.stopped, true);
    assert.equal(f.backend.liveCount(), 0);
  } finally { await f.close(); }
  const child = await backendFixture();
  try {
    child.ask({ subagents: true, connectors: ['gmail'], contentBlocks: '[BACKGROUND_AGENT]', evaluateToolRequest: () => ({ action: 'deny' }) });
    await child.next(e => e.ev === 'permission');
    child.backend.stop('lesson/d1', 't1');
    assert.equal((await child.next(e => e.ev === 'done')).stopped, true);
    assert.equal(child.backend.liveCount(), 0);
  } finally { await child.close(); }
});

test('Subagents are blocked while disabled and launch only the explicit inherited read-only policy when enabled', async () => {
  const f = await backendFixture();
  try {
    f.ask({ contentBlocks: '[BACKGROUND_AGENT]' });
    assert.equal((await f.next(e => e.ev === 'done')).text, 'Agent denied.');
    assert.equal(f.events.filter(e => e.ev === 'permission').length, 0);
    f.events.length = 0;
    f.ask({ turnId: 'policy', subagents: true, connectors: ['gmail'] });
    const info = JSON.parse((await f.next(e => e.ev === 'done')).text);
    const agent = JSON.parse(info.args[info.args.indexOf('--agents') + 1])['doubt-verifier'];
    assert.deepEqual(agent.tools, ['WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep', 'mcp__claude_ai_Gmail__gmail_search_messages', 'mcp__claude_ai_Gmail__gmail_read_message', 'mcp__claude_ai_Gmail__gmail_read_thread', 'mcp__claude_ai_Gmail__gmail_list_labels']);
    assert.equal(agent.permissionMode, 'default');
    assert.ok(agent.disallowedTools.includes('Bash') && agent.disallowedTools.includes('Agent'));
    assert.ok(info.settings.permissions.deny.includes('Read(**/.env)'));
    assert.ok(info.settings.permissions.ask.includes('mcp__claude_ai_Gmail__gmail_read_message'));
    assert.equal(info.settings.hooks.PreToolUse[0].matcher, 'mcp__.*|Agent');
    const hook = spawnSync('/bin/sh', ['-c', info.settings.hooks.PreToolUse[0].hooks[0].command], { input: JSON.stringify({ tool_name: 'mcp__claude_ai_Gmail__gmail_read_message', tool_input: { content: 'PRIVATE_MAIL_BODY' } }), encoding: 'utf8' });
    assert.equal(hook.status, 0);
    assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.permissionDecision, 'ask');
    assert.ok(!hook.stdout.includes('PRIVATE_MAIL_BODY'));
    const firstChecks = info.mcpStatusChecks;
    f.events.length = 0;
    f.ask({ turnId: 'warm-policy', subagents: true, connectors: ['gmail'] });
    const followup = JSON.parse((await f.next(e => e.ev === 'done')).text);
    assert.equal(followup.pid, info.pid);
    assert.ok(followup.mcpStatusChecks > firstChecks);
  } finally { await f.close(); }
});

test('Authoritative background task snapshots retain the Turn until the child disappears', async () => {
  const f = await backendFixture();
  try {
    f.ask({ subagents: true, connectors: ['gmail'], contentBlocks: '[BACKGROUND_AGENT_SNAPSHOT]', evaluateToolRequest: () => ({ action: 'deny' }) });
    const permission = await f.next(e => e.ev === 'permission');
    assert.equal(f.events.some(e => e.ev === 'done'), false);
    f.backend.permissionReply('lesson/d1', permission.requestId, true, 't1');
    assert.equal((await f.next(e => e.ev === 'done')).text, 'Parent answer.');
  } finally { await f.close(); }
});

test('Drive, Calendar, Sheets and Claude Docs each require panel reads and block mutating lookalikes', async () => {
  const f = await backendFixture();
  try {
    for (const connector of ['drive', 'calendar', 'sheets', 'docs']) {
      f.events.length = 0;
      f.ask({ turnId: connector, connectors: [connector], contentBlocks: `[CONNECTOR_CALLS:${connector}]` });
      const first = await f.next(e => e.ev === 'permission');
      f.backend.permissionReply('lesson/d1', first.requestId, true, connector);
      await waitUntil(() => f.events.filter(e => e.ev === 'permission').length === 2);
      const second = f.events.filter(e => e.ev === 'permission')[1];
      f.backend.permissionReply('lesson/d1', second.requestId, false, connector);
      assert.equal((await f.next(e => e.ev === 'done')).text, 'allow,deny,deny,deny,deny');
      assert.equal(f.events.filter(e => e.ev === 'permission').length, 2);
    }
  } finally { await f.close(); }
});

test('Connector status replies slower than a polling interval still start the Turn', async () => {
  const f = await backendFixture({ env: { ...process.env, FAKE_MCP_RESPONSE_MS: '250', DOUBTSTACK_MCP_TIMEOUT_MS: '1200' } });
  try {
    f.ask({ connectors: ['gmail'] });
    const final = await f.next(e => ['done', 'error'].includes(e.ev));
    assert.equal(final.ev, 'done', final.message);
    assert.equal(JSON.parse(final.text).mcpReady, true);
  } finally { await f.close(); }
});
