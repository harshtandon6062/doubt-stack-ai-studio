import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EXT_DIR, spawnHelperPort, waitUntil, startFixtureServer, loadPlaywrightCore, findHeadlessChromium } from './lib.mjs';
import { createChunkReassembler } from '../helper/native-framing.mjs';

async function helper(root, extraEnv = {}) {
  const port = spawnHelperPort({ dataDir: root, extraEnv });
  const reassembler = createChunkReassembler();
  let seq = 0;
  const waiting = new Map();
  port.onMessage.addListener(raw => {
    const msg = reassembler.push(raw);
    if (!msg || !waiting.has(msg.req)) return;
    const { resolve, reject, timer } = waiting.get(msg.req);
    waiting.delete(msg.req); clearTimeout(timer);
    if (msg.type === 'error') reject(Object.assign(new Error(msg.message), { code: msg.code }));
    else resolve(msg);
  });
  const call = (type, data = {}) => new Promise((resolve, reject) => {
    const req = ++seq;
    const timer = setTimeout(() => { waiting.delete(req); reject(new Error(`Timed out: ${type}`)); }, 15000);
    waiting.set(req, { resolve, reject, timer });
    port.postMessage({ type, req, ...data });
  });
  await call('hello');
  return { call, close: async () => {
    const exited = new Promise(resolve => port.child.once('exit', resolve));
    port.disconnect(); await exited;
  } };
}
const lesson = (id, url = `https://example.com/${id}`) => ({ v: 2, id, title: id, created: '2026-12-01', source: { url, title: id }, doubts: [], counter: 0 });

test('Lesson and Topic revision read only saved Takeaways and visible Flags without starting a model', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-revision-'));
  const h = await helper(root, { FAKE_MODEL_LOG: path.join(root, 'model.jsonl') });
  try {
    const { topic } = await h.call('topics.create', { name: 'Algorithms' });
    const d = (id, q, takeaway, extra = {}) => ({ id, uid: id, seq: 1, status: 'active', kind: 'normal', anchor: { quote: 'Saved passage.' }, turns: [{ id: id + '-turn', q, a: 'Long answer never exported.\n\nTakeaway: ' + takeaway, st: 'done' }], ...extra });
    const saved = (await h.call('lesson.save', { lesson: { ...lesson('revision-one'), topicId: topic.id, dismissedFlags: [{ quoteHash: 'dismissed' }], doubts: [
      d('d1', 'Why binary search?', 'Halve the sorted search space.', { turns: [{ id: 't1', q: 'Why binary search?', a: 'Raw answer secret.', takeaway: 'Halve the sorted search space.', st: 'done', factChecks: [{ quoteHash: 'f1', quote: 'Always linear.', verdict: 'Tutor disagrees', right: 'Binary search is logarithmic.', target: {}, evidence: { kind: 'source', quote: 'Logarithmic time.', url: 'https://example.com/evidence' } }, { quoteHash: 'holds', quote: 'Hidden holds', verdict: 'Holds' }, { quoteHash: 'dismissed', quote: 'Hidden dismissed', verdict: 'Tutor disagrees', target: {}, right: 'Hidden dismissed' }] }] }),
      d('d2', 'hidden deleted', 'hidden deleted', { status: 'deleted' }), d('d3', 'hidden btw', 'hidden btw', { kind: 'btw' }),
      d('d4', 'hidden child', 'hidden child', { parent: 'd3' }), d('d5', 'Kept question', 'Kept takeaway.'),
    ] }, sourceText: 'Saved passage.\n\nSecond paragraph.' })).lesson;
    await h.call('lesson.save', { lesson: { ...lesson('revision-two'), topicId: topic.id, doubts: [d('d1', 'Second Lesson question', 'Second Lesson takeaway.')] } });
    await h.call('lesson.save', { lesson: { ...lesson('outside-topic'), doubts: [d('d1', 'Outside question', 'Outside takeaway.')] } });
    const revision = await h.call('revision.get', { lessonId: saved.id });
    assert.deepEqual(revision.entries.map(e => e.question), ['Why binary search?', 'Kept question']);
    assert.equal(revision.entries[0].takeaway, 'Halve the sorted search space.');
    assert.equal(revision.entries[0].flags[0].explanation, 'Binary search is logarithmic.');
    assert.match(revision.entries[0].href, /lesson-reader.html\?lessonId=revision-one.*doubtId=d1.*turnId=t1/);
    const topicRevision = await h.call('revision.get', { topicId: topic.id });
    assert.equal(topicRevision.title, 'Algorithms');
    assert.equal(topicRevision.entries.length, 3);
    assert.match(topicRevision.markdown, /Second Lesson takeaway/);
    assert.doesNotMatch(topicRevision.markdown, /hidden|Raw answer|Long answer|Outside/);
    assert.match(topicRevision.markdown, /Tutor disagrees/);
    assert.match(topicRevision.markdown, /https:\/\/example.com\/evidence/);
    assert.equal(await fs.readFile(path.join(root, 'model.jsonl'), 'utf8').catch(() => ''), '');
    await assert.rejects(h.call('revision.get', { topicId: 'missing' }), /Topic/);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('Written summaries use an isolated tools-free auxiliary call only on request and leave Lesson Turns intact', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-written-'));
  const log = path.join(root, 'model.jsonl');
  const h = await helper(root, { FAKE_REVISION_LOG: log });
  try {
    await h.call('lesson.save', { lesson: { ...lesson('written'), doubts: [{ id: 'd1', uid: 'one', turns: [{ id: 't1', q: 'Explain search', a: 'Private full answer', takeaway: 'Sorted inputs allow halving.', st: 'done' }] }] } });
    const before = (await h.call('lesson.load', { id: 'written' })).lesson;
    const written = await h.call('revision.write', { lessonId: 'written' });
    assert.match(written.written, /Sorted inputs allow halving/);
    assert.match(written.markdown, /## Written summary/);
    const calls = (await fs.readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].model, 'haiku');
    assert.equal(calls[0].tools, '');
    assert.doesNotMatch(calls[0].prompt, /Private full answer/);
    assert.deepEqual((await h.call('lesson.load', { id: 'written' })).lesson.doubts, before.doubts);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

async function coordinatorHarness(root, extraEnv = {}, settings = { alwaysSidePanel: true }) {
  const sandbox = { globalThis: null, console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto, URL };
  sandbox.globalThis = sandbox;
  for (const file of ['source-url.js', 'coordinator.js']) vm.runInNewContext(fsSync.readFileSync(path.join(EXT_DIR, file), 'utf8'), sandbox, { filename: file });
  const ports = []; const listeners = new Set(); const tabListeners = new Set();
  const panelSender = { url: 'chrome-extension://test/panel.html' };
  const coordinator = sandbox.DSCoordinator.createCoordinator({
    sourceUrl: sandbox.DSSourceUrl,
    connectNative: () => { const port = spawnHelperPort({ dataDir: root, extraEnv }); ports.push(port); return port; },
    isPanelSender: sender => sender.url === panelSender.url,
    isLessonReaderSender: sender => sender.url === 'chrome-extension://test/lesson-reader.html',
    getActiveTabId: () => 1, getLastError: () => 'Helper exited',
    sendToTab: (id, msg) => { for (const listener of tabListeners) listener(id, msg); }, sendToPanels: msg => { for (const listener of listeners) listener(msg); },
    loadSettings: async () => settings, saveSettings: async () => {},
  });
  await coordinator.init();
  await waitUntil(() => coordinator.state.helper?.helperVersion === 2);
  return { coordinator, listeners, tabListeners, send: msg => coordinator.handleMessage(msg, panelSender),
    close: async () => { for (const port of ports) { const exited = new Promise(r => port.child.once('exit', r)); port.disconnect(); await exited; } } };
}

test('Reader continues the exact saved Lesson and snapshot while another Lesson on the same Source is newer; host pages cannot use reader APIs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-reader-api-'));
  const h = await coordinatorHarness(root);
  try {
    const url = 'https://same.example/source';
    const old = (await h.coordinator.callHelper('lesson.save', { lesson: { ...lesson('reader-old', url), counter: 1, doubts: [{ id: 'd1', uid: 'old-one', seq: 1, anchor: { quote: 'Original passage.' }, turns: [{ id: 'old-turn', q: 'Original question', a: 'Original answer', st: 'done' }] }] }, sourceText: 'Original passage.\n\nOld source only.' })).lesson;
    await h.coordinator.callHelper('lesson.save', { lesson: { ...lesson('reader-new', url), created: '2026-12-10' }, sourceText: 'Changed live page.' });
    const opened = await h.send({ type: 'lessonReader.open', lessonId: old.id, doubtId: 'd1' });
    assert.equal(opened.ok, true);
    assert.match(opened.sourceText, /Original passage/);
    const denied = await h.coordinator.handleMessage({ type: 'lessonReader.open', lessonId: old.id }, { tab: { id: 12, url } });
    assert.equal(denied.ok, false);
    assert.equal((await h.coordinator.handleMessage({ type: 'permission.reply', requestId: 'forged' }, { url: 'chrome-extension://test/lesson-reader.html' })).rejected, true);
    assert.equal((await h.coordinator.handleMessage({ type: 'lessonReader.open', lessonId: old.id }, { url: 'chrome-extension://test/lesson-reader.html' })).ok, true);
    const asked = await h.send({ type: 'lessonReader.ask', lessonId: old.id, snapshotFile: old.snapshots[0].file, anchor: { quote: 'Original passage.' }, question: 'Offline new question' });
    assert.equal(asked.ok, true);
    await waitUntil(() => h.coordinator.cache.get(old.id)?.doubts?.at(-1)?.turns?.[0]?.st === 'done');
    const saved = (await h.coordinator.callHelper('lesson.load', { id: old.id })).lesson;
    assert.equal(saved.doubts.length, 2);
    assert.equal(saved.doubts[1].snapshotFile, old.snapshots[0].file);
    assert.equal((await h.coordinator.callHelper('lesson.load', { id: 'reader-new' })).lesson.doubts.length, 0);
    assert.equal((await h.send({ type: 'lessonReader.ask', lessonId: old.id, parentId: 'missing', question: 'bad parent' })).ok, false);
    assert.equal((await h.send({ type: 'lessonReader.ask', lessonId: old.id, snapshotFile: 'scratch/private.txt', question: 'bad snapshot' })).ok, false);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('Chromium saved reader places highlights and nested math Doubts, folds, asks offline, revises and downloads Markdown; panel switches References and Copy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-reader-ui-'));
  const h = await coordinatorHarness(root);
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
  page.setDefaultTimeout(5000);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    const { topic } = await h.coordinator.callHelper('topics.create', { name: 'Study group' });
    const sourceText = 'Original saved passage. It remains offline.\n\nAnother saved paragraph.';
    const { id: readerId } = await h.coordinator.callHelper('lesson.newId', { source: { url: 'https://offline.invalid/source', title: 'Saved reading' } });
    const saved = (await h.coordinator.callHelper('lesson.save', { lesson: { ...lesson(readerId, 'https://offline.invalid/source'), counter: 4, topicId: topic.id, doubts: [
      { id: 'd1', uid: 'root', seq: 1, anchor: { quote: 'Original saved passage.' }, turns: [{ id: 't1', q: 'Why halve?', a: 'Use $x^2$ here. This is the nested passage.', takeaway: 'Halve each time.', st: 'done', factChecks: [{ quoteHash: 'source-flag', quote: 'Original saved passage.', verdict: 'Tutor disagrees', right: 'Check this saved claim.', target: {}, evidence: { kind: 'calculation', code: '2 + 2 = 4' } }] }] },
      { id: 'd2', uid: 'child', seq: 1, parent: 'd1', anchor: { quote: 'This is the nested passage.', turnId: 't1' }, turns: [{ id: 't2', q: 'Nested question', a: 'Nested saved answer.', takeaway: 'Nested takeaway.', st: 'done' }] },
      { id: 'd3', uid: 'btw', kind: 'btw', turns: [{ q: 'Hidden Btw', a: 'Never export this', st: 'done' }] },
      { id: 'd4', uid: 'deleted', status: 'deleted', turns: [{ q: 'Hidden deleted', a: 'Never export this', st: 'done' }] },
    ] }, sourceText })).lesson;
    await page.exposeBinding('__dsSend', (_source, msg) => h.send(msg));
    await page.addInitScript(() => {
      const listeners = [];
      globalThis.__opened = []; globalThis.__downloads = [];
      globalThis.__dsDeliver = msg => { for (const fn of listeners) fn(msg); };
      globalThis.chrome = {
        runtime: { getURL: file => location.origin + '/ext/' + file, sendMessage: msg => globalThis.__dsSend(msg), onMessage: { addListener: fn => listeners.push(fn) } },
        downloads: { download: async options => { globalThis.__downloads.push({ ...options, text: await (await fetch(options.url)).text() }); return 1; } },
        tabs: { create: async options => { globalThis.__opened.push(options.url); return { id: 90 }; }, query: async () => [{ id: 1, url: 'https://offline.invalid/source', title: 'Live unsupported Source', windowId: 1 }], onActivated: { addListener: () => {} }, onUpdated: { addListener: () => {} } },
      };
    });
    h.listeners.add(msg => { if (!page.isClosed()) page.evaluate(msg => globalThis.__dsDeliver?.(msg), msg).catch(() => {}); });
    await page.goto(`${server.baseUrl}/ext/lesson-reader.html?lessonId=${saved.id}&doubtId=d2&turnId=t2`);
    await page.locator('[data-reader-doubt="d2"]').waitFor();
    assert.match(await page.locator('[data-reader-source]').innerText(), /Original saved passage/);
    assert.equal(await page.locator('mark[data-reader-highlight="d1"]').textContent(), 'Original saved passage.');
    assert.equal(await page.locator('[data-reader-doubt="d1"] [data-reader-doubt="d2"]').count(), 1);
    assert.equal(await page.locator('.katex').count(), 1);
    assert.match(await page.locator('[data-reader-flag="source-flag"]').innerText(), /Check this saved claim/);
    assert.match(await page.locator('[data-reader-flag="source-flag"] pre').innerText(), /2 \+ 2 = 4/);
    assert.doesNotMatch(await page.locator('#lesson-reader').innerText(), /Hidden Btw|Hidden deleted/);
    await page.locator('[data-reader-doubt="d1"] > summary').click();
    assert.equal(await page.locator('[data-reader-doubt="d1"]').evaluate(el => el.open), false);
    await page.locator('[data-reader-doubt="d1"] > summary').click();
    await page.locator('[data-reader-doubt="d1"] > .reader-followup textarea').fill('Keep my unsent follow-up');
    await page.click('[data-reader-ask-source]');
    await page.locator('[data-reader-composer] textarea').fill('Offline new Doubt');
    await page.locator('[data-reader-composer] button[type="submit"]').click();
    await page.locator('[data-reader-doubt="d5"]').waitFor();
    await waitUntil(() => h.coordinator.cache.get(saved.id)?.doubts?.at(-1)?.turns?.[0]?.st === 'done');
    assert.equal(await page.locator('[data-reader-doubt="d1"] > .reader-followup textarea').inputValue(), 'Keep my unsent follow-up');
    await page.locator('[data-reader-doubt="d1"] > .reader-followup button[type="submit"]').click();
    await waitUntil(() => h.coordinator.cache.get(saved.id)?.doubts?.find(d => d.id === 'd1')?.turns?.length === 2);
    await waitUntil(() => h.coordinator.cache.get(saved.id)?.doubts?.find(d => d.id === 'd1')?.turns?.at(-1)?.st === 'done');
    assert.equal(await page.locator('[data-reader-doubt="d1"] > .reader-followup textarea').inputValue(), '');
    const passage = page.locator('[data-reader-source] > p').first();
    await passage.click({ modifiers: ['Alt'], position: { x: 35, y: 10 } });
    await page.locator('[data-reader-composer] textarea').fill('Alt-click saved passage');
    await page.locator('[data-reader-composer] button[type="submit"]').click();
    await waitUntil(() => h.coordinator.cache.get(saved.id)?.doubts?.some(d => d.turns?.[0]?.q === 'Alt-click saved passage' && d.turns[0].st === 'done'));
    const anchored = h.coordinator.cache.get(saved.id).doubts.find(d => d.turns?.[0]?.q === 'Alt-click saved passage');
    assert.equal(anchored.parent, null);
    assert.match(anchored.anchor.quote, /Original saved passage/);
    await page.locator('[data-reader-turn="t1"] > .reader-answer').evaluate(el => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode());) {
        const at = node.data.indexOf('This is the nested passage.');
        if (at < 0) continue;
        const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + 'This is the nested passage.'.length);
        getSelection().removeAllRanges(); getSelection().addRange(range); break;
      }
    });
    await page.keyboard.press('Alt+Shift+D');
    await page.locator('[data-reader-composer] textarea').fill('Selection nested question');
    await page.locator('[data-reader-composer] button[type="submit"]').click();
    await waitUntil(() => h.coordinator.cache.get(saved.id)?.doubts?.some(d => d.turns?.[0]?.q === 'Selection nested question' && d.turns[0].st === 'done'));
    const nested = h.coordinator.cache.get(saved.id).doubts.find(d => d.turns?.[0]?.q === 'Selection nested question');
    assert.equal(nested.parent, 'd1');
    assert.equal(nested.anchor.turnId, 't1');
    assert.equal(nested.anchor.quote, 'This is the nested passage.');
    await page.click('[data-revision-lesson]');
    await page.locator('[data-revision-entry]').first().waitFor();
    assert.match(await page.locator('#revision-view').innerText(), /Halve each time/);
    const href = await page.locator('[data-revision-entry] a').first().getAttribute('href');
    assert.ok(href.includes('lessonId=' + saved.id) && href.includes('doubtId=d1'));
    await page.click('[data-write-summary]');
    await page.locator('[data-written-summary]').waitFor();
    await page.click('[data-export-revision]');
    await waitUntil(async () => await page.evaluate(() => globalThis.__downloads.length) === 1);
    const download = await page.evaluate(() => globalThis.__downloads[0]);
    assert.match(download.filename, /\.md$/);
    assert.match(download.text, /Halve each time/);
    assert.match(download.text, /Written summary/);
    assert.doesNotMatch(download.text, /Never export|Hidden Btw|Hidden deleted|scratch\//);
    assert.match(download.text, /http:\/\/127.0.0.1:.*\/ext\/lesson-reader.html/);
    await page.click('[data-revision-topic]');
    await waitUntil(async () => await page.locator('#revision-view h2').innerText() === 'Study group');
    await page.click('[data-export-revision]');
    await waitUntil(async () => await page.evaluate(() => globalThis.__downloads.length) === 2);
    const topicDownload = await page.evaluate(() => globalThis.__downloads[1]);
    assert.equal(topicDownload.filename, 'Study group-revision.md');
    assert.match(topicDownload.text, /Worked calculation/);
    assert.match(topicDownload.text, /2 \+ 2 = 4/);
    const flagHref = await page.locator('#revision-view [data-reader-flag="source-flag"] a').last().getAttribute('href');
    await page.goto(flagHref);
    await page.locator('[data-reader-flag="source-flag"]').waitFor();
    assert.equal(await page.locator('[data-reader-flag="source-flag"]').evaluate(el => document.activeElement === el), true);
    await page.locator('[data-dismiss-flag="source-flag"]').click();
    await page.locator('[data-reader-flag="source-flag"]').waitFor({ state: 'hidden' });
    assert.equal((await h.coordinator.callHelper('revision.get', { lessonId: saved.id })).flags.length, 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const current = (await h.coordinator.callHelper('lesson.load', { id: saved.id })).lesson;
    const captured = (await h.coordinator.callHelper('lesson.save', { lesson: current, sourceText: 'A second immutable Source copy.' })).lesson;
    await page.goto(`${server.baseUrl}/ext/lesson-reader.html?lessonId=${saved.id}&doubtId=d1`);
    await page.locator('[data-reader-doubt="d1"]').waitFor();
    await page.selectOption('[aria-label="Source copy"]', captured.snapshots[1].file);
    await waitUntil(async () => (await page.locator('[data-reader-source]').innerText()).includes('A second immutable Source copy.'));
    assert.equal(await page.locator('[data-reader-doubt="d1"]').count(), 0);
    await page.selectOption('[aria-label="Source copy"]', captured.snapshots[0].file);
    await page.locator('[data-reader-doubt="d1"]').waitFor();
    await page.goto(`${server.baseUrl}/ext/panel.html`);
    await page.click('#settings-toggle');
    assert.equal(await page.locator('#panel-layout-select').inputValue(), 'references');
    await page.selectOption('#panel-layout-select', 'copy');
    await page.locator('#copy-lesson-view [data-reader-source]').waitFor();
    assert.equal(await page.locator('#doubts-section').isVisible(), false);
    assert.equal(await page.locator('#copy-lesson-view [data-reader-doubt="d1"]').count(), 1);
    await page.selectOption('#panel-layout-select', 'references');
    await page.locator('#copy-lesson-view').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#doubts-section').isVisible(), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await server.close(); await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});
