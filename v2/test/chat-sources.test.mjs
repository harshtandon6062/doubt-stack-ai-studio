import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnHelperPort } from './lib.mjs';
import { createChunkReassembler } from '../helper/native-framing.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const URL = `https://app.t3.codes/threads/project/${ID}`;
async function helper(root, extraEnv = {}) {
  const port = spawnHelperPort({ dataDir: root, extraEnv });
  const reassemble = createChunkReassembler(), pending = new Map(); let seq = 0;
  port.onMessage.addListener(raw => {
    const m = reassemble.push(raw), p = pending.get(m?.req); if (!p) return;
    pending.delete(m.req); clearTimeout(p.timer);
    m.type === 'error' ? p.reject(new Error(m.message)) : p.resolve(m);
  });
  return { call: (type, data = {}) => new Promise((resolve, reject) => {
    const req = ++seq, timer = setTimeout(() => { pending.delete(req); reject(new Error(`Timed out: ${type}`)); }, 15000);
    pending.set(req, { resolve, reject, timer }); port.postMessage({ type, req, ...data });
  }), close: async () => { const exit = new Promise(r => port.child.once('exit', r)); port.disconnect(); await exit; } };
}
const makeLesson = (id, url = URL) => ({ v: 2, id, title: 'Study', created: '2026-12-01', source: { url, title: 'Study' }, doubts: [], counter: 0 });

test('T3 Source extraction saves the full CLI conversation and read-only tool history; schema drift keeps CLI text', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-t3-'));
  const dbFile = path.join(root, 'fixture.sqlite'), log = path.join(root, 't3-log.jsonl');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE orchestration_v2_projection_turn_items(thread_id TEXT, ordinal INTEGER, type TEXT, payload_json TEXT)');
  const insert = db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?)');
  insert.run(ID, 1, 'tool', JSON.stringify({ command: 'rg alpha', diff: '+fixture change', thinking: 'Fixture reasoning', attachments: [{ path: '/fixture/diagram.png' }] }));
  insert.run('another-thread', 2, 'tool', '{"text":"UNRELATED PRIVATE TEXT"}'); db.close();
  const h = await helper(root, { DOUBTSTACK_T3_BIN: path.resolve('v2/test/fake-t3.mjs'), DOUBTSTACK_T3_DB: dbFile, FAKE_T3_LOG: log });
  try {
    await h.call('lesson.save', { lesson: makeLesson('t3-study'), sourceText: 'Visible last turn' });
    const r = await h.call('chat.captureT3', { lessonId: 't3-study' });
    assert.match(r.text, /Earlier unmounted user turn/);
    assert.match(r.text, /rg alpha/); assert.match(r.text, /\+fixture change/);
    assert.match(r.text, /Fixture reasoning/); assert.match(r.text, /\/fixture\/diagram.png/);
    assert.doesNotMatch(r.text, /UNRELATED PRIVATE TEXT/);
    const saved = (await h.call('lesson.load', { id: 't3-study' })).lesson;
    assert.match(await fs.readFile(path.join(root, saved.id, saved.snapshots.at(-1).file), 'utf8'), /rg alpha/);
    assert.equal(await fs.readFile(path.join(root, saved.id, 'source.txt'), 'utf8'), 'Visible last turn');
    assert.equal(saved.privacy, 'private');
    assert.deepEqual(JSON.parse((await fs.readFile(log, 'utf8')).trim()), ['thread', 'show', ID, '--json']);
    const drift = new DatabaseSync(dbFile); drift.exec('DROP TABLE orchestration_v2_projection_turn_items'); drift.close();
    const fallback = await h.call('chat.captureT3', { lessonId: 't3-study' });
    assert.match(fallback.text, /Earlier unmounted user turn/); assert.match(fallback.warning, /tool history/i);
    await assert.rejects(h.call('chat.captureT3', { lessonId: '../escape' }));
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

import { loadPlaywrightCore, findHeadlessChromium, EXT_DIR } from './lib.mjs';
import http from 'node:http';

test('Full chat is fetched only on request with session login, keeps branches/tools/documents/citations, and attaches another Chat', async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/c/fixture' || req.url === '/chat/fixture') {
      res.setHeader('Content-Type', 'text/html'); res.end('<title>Visible chat</title><p>Only last mounted answer</p>'); return;
    }
    if (!req.headers.cookie?.includes('session=fixture')) { res.writeHead(401); res.end('{}'); return; }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/auth/session') res.end('{"accessToken":"fixture-token"}');
    else if (req.url === '/backend-api/conversation/fixture') {
      assert.equal(req.headers.authorization, 'Bearer fixture-token');
      res.end(JSON.stringify({ title: 'Full GPT chat', mapping: {
        a: { message: { author: { role: 'user' }, content: { parts: ['Unmounted question'] } } },
        b: { message: { author: { role: 'tool' }, content: { parts: ['Connector result'] }, metadata: { citations: [{ url: 'https://papers.example/gpt' }], attachments: [{ extracted_text: 'Uploaded document text' }] } } },
        branch: { message: { author: { role: 'assistant' }, content: { parts: ['Alternate branch answer'] } } },
      } }));
    } else if (req.url === '/api/organizations') res.end('[{"uuid":"org-fixture"}]');
    else if (req.url.startsWith('/api/organizations/org-fixture/chat_conversations/fixture?')) res.end(JSON.stringify({ name: 'Full Claude chat', chat_messages: [{ sender: 'human', text: 'Earlier Claude question', attachments: [{ extracted_content: 'Claude document text' }] }, { sender: 'assistant', content: [{ type: 'tool_result', content: 'Claude connector output' }, { type: 'text', text: 'Claude answer', citations: [{ url: 'https://papers.example/claude' }] }] }] }));
    else { res.writeHead(404); res.end('{}'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await (await loadPlaywrightCore()).chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox'] });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-full-chat-')); const h = await helper(root);
  try {
    const context = await browser.newContext(); await context.addCookies([{ name: 'session', value: 'fixture', url: origin }]);
    const page = await context.newPage(); await page.goto(origin + '/c/fixture');
    await page.addScriptTag({ path: path.join(EXT_DIR, 'chat-sources.js') });
    assert.equal(requests.some(r => r.includes('conversation') || r.includes('/api/')), false);
    // A local server exercises the same parser and fetch boundary as the production host adapter.
    const gpt = await page.evaluate(() => DSChatSources.loadFullChat({ url: location.href, platform: 'chatgpt', allowFixtureOrigin: true }));
    for (const literal of ['Unmounted question', 'Alternate branch answer', 'Connector result', 'Uploaded document text']) assert.match(gpt.text, new RegExp(literal));
    assert.deepEqual(gpt.citations, ['https://papers.example/gpt']);
    await h.call('lesson.save', { lesson: makeLesson('web-chat', 'https://chatgpt.com/c/fixture'), sourceText: 'Earlier visible snapshot' });
    const saved = await h.call('chat.save', { lessonId: 'web-chat', capture: gpt });
    assert.deepEqual(saved.lesson.snapshots.at(-1).citations, ['https://papers.example/gpt']);
    const claude = await page.evaluate(() => DSChatSources.loadFullChat({ url: location.origin + '/chat/fixture', platform: 'claude', allowFixtureOrigin: true }));
    assert.match(claude.text, /Earlier Claude question/); assert.match(claude.text, /Claude document text/); assert.match(claude.text, /Claude connector output/);
    const added = await h.call('chat.save', { lessonId: 'web-chat', capture: claude, additional: true });
    assert.match(added.item.path, /^chats\//); assert.match(await fs.readFile(path.join(root, 'web-chat', added.item.path), 'utf8'), /Claude connector output/);
    assert.deepEqual(added.item.citations, ['https://papers.example/claude']);
    assert.equal(added.lesson.snapshots.length, 2);
    await context.clearCookies();
    await assert.rejects(page.evaluate(() => DSChatSources.loadFullChat({ url: location.href, platform: 'chatgpt', allowFixtureOrigin: true })), /sign in|login/i);
    await assert.rejects(page.evaluate(() => DSChatSources.loadFullChat({ url: 'https://evil.example/c/fixture', platform: 'chatgpt', allowFixtureOrigin: true })), /same site/i);
  } finally { await h.close(); await browser.close(); await new Promise(r => server.close(r)); await fs.rm(root, { recursive: true, force: true }); }
});

import vm from 'node:vm';
import fsSync from 'node:fs';
import { waitUntil } from './lib.mjs';
async function coordinatorHarness(root) {
  const sandbox = { console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto, URL }; sandbox.globalThis = sandbox;
  for (const file of ['source-url.js', 'coordinator.js']) vm.runInNewContext(fsSync.readFileSync(path.join(EXT_DIR, file), 'utf8'), sandbox, { filename: file });
  const ports = [], listeners = new Set();
  const sender = { url: 'chrome-extension://test/panel.html' };
  const c = sandbox.DSCoordinator.createCoordinator({ sourceUrl: sandbox.DSSourceUrl,
    connectNative: () => { const p = spawnHelperPort({ dataDir: root }); ports.push(p); return p; },
    isPanelSender: s => s.url === sender.url, getActiveTabId: () => 1, getLastError: () => 'Helper exited',
    sendToTab: () => {}, sendToPanels: msg => { for (const listener of listeners) listener(msg); },
    loadSettings: async () => ({ alwaysSidePanel: true }), saveSettings: async () => {},
  });
  await c.init(); await waitUntil(() => c.state.helper?.helperVersion === 2);
  return { c, listeners, send: msg => c.handleMessage(msg, sender), close: async () => { for (const p of ports) { const exit = new Promise(r => p.child.once('exit', r)); p.disconnect(); await exit; } } };
}

test('Source switcher preserves earlier Lessons, inherits the Topic in the shared card, defaults newest after restart and refuses duplicates', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-source-lessons-'));
  let h = await coordinatorHarness(root);
  const source = { url: 'https://example.com/study', title: 'Study' };
  try {
    const { topic } = await h.c.callHelper('topics.create', { name: 'Algorithms' });
    const { id } = await h.c.callHelper('lesson.newId', { source });
    await h.c.callHelper('lesson.save', { lesson: { ...makeLesson(id, source.url), topicId: topic.id, topicRev: 1, created: '2026-01-01', updated: '2026-12-31' }, sourceText: 'Original Source' });
    h.c.setTabInfo(1, source); await h.c.loadLessonForTab(1, source.url);
    const created = await h.send({ type: 'panel.newLessonOnSource', tabId: 1, fromLessonId: id });
    assert.equal(created.ok, true); assert.ok(created.lessonId); assert.notEqual(created.lessonId, id);
    let payload = h.c.buildTabPayload(1, { forPanel: true });
    assert.equal(payload.lesson.id, created.lessonId); assert.equal(payload.lessonSetup.topicId, topic.id);
    assert.deepEqual(Array.from(payload.sourceLessons, l => l.id), [created.lessonId, id]);
    assert.equal((await h.send({ type: 'panel.newLessonOnSource', tabId: 1, fromLessonId: id })).ok, false, 'Repeated stale action must not create another Lesson');
    const switched = await h.send({ type: 'panel.selectSourceLesson', tabId: 1, lessonId: id });
    assert.equal(switched.ok, true); assert.equal(h.c.buildTabPayload(1).lesson.id, id);
    await h.c.callHelper('lesson.save', { lesson: makeLesson('unrelated', 'https://elsewhere.example') });
    assert.equal((await h.send({ type: 'panel.selectSourceLesson', tabId: 1, lessonId: 'unrelated' })).ok, false);
    assert.equal((await h.c.handleMessage({ type: 'panel.selectSourceLesson', tabId: 1, lessonId: created.lessonId }, { tab: { id: 1, url: source.url } })).ok, false);
    await h.close(); h = await coordinatorHarness(root); h.c.setTabInfo(1, source); await h.c.loadLessonForTab(1, source.url);
    payload = h.c.buildTabPayload(1, { forPanel: true });
    assert.equal(payload.lesson.id, created.lessonId); assert.equal(payload.sourceLessons.length, 2);
    assert.equal((await h.c.callHelper('lesson.load', { id })).lesson.snapshots.length, 1);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});
