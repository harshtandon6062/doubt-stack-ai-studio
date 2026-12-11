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
  const events = [];
  port.onMessage.addListener(raw => {
    const msg = reassembler.push(raw);
    if (!msg) return;
    events.push(msg);
    if (!waiting.has(msg.req)) return;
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
  return { call, port, events, close: async () => {
    const exited = new Promise(resolve => port.child.once('exit', resolve));
    port.disconnect(); await exited;
  } };
}
const sourceText = 'Two plus two is five. Another claim. Third claim. Fourth claim. Minor nit. Unverified claim.';
const newLesson = id => ({ v: 2, id, factCheckLevel: 'Watch', source: { url: `https://example.com/${id}` }, doubts: [] });

test('Watch persists only ranked, evidence-backed candidates, caps marks, and suppresses repeats across Source and Tutor text', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-'));
  const h = await helper(root, { FAKE_WATCH_LOG: path.join(root, 'watch.jsonl') });
  try {
    const saved = await h.call('lesson.save', { lesson: newLesson('watch'), sourceText });
    const scan = await h.call('watch.scan', { lessonId: 'watch', snapshotId: saved.snapshot.id, kind: 'article', settings: { model: 'haiku' } });
    assert.equal(scan.lesson.watchScans.length, 1);
    const flags = scan.lesson.watchScans[0].factChecks;
    assert.deepEqual(flags.map(f => f.quote), ['Fourth claim.', 'Two plus two is five.', 'Another claim.']);
    assert.ok(flags.every(f => f.verdict === 'Tutor disagrees' && f.evidence));
    assert.deepEqual(scan.lesson.doubts, [], 'auxiliary scans never become Doubts or log entries');
    const again = await h.call('watch.scan', { lessonId: 'watch', snapshotId: saved.snapshot.id, kind: 'article' });
    assert.equal(again.lesson.watchScans.length, 1);
    const dismissed = await h.call('factCheck.dismiss', { lessonId: 'watch', quoteHash: flags[0].quoteHash });
    assert.equal(dismissed.lesson.dismissedFlags.length, 1);
    dismissed.lesson.doubts.push({ id: 'd1', uid: 'u1', turns: [{ id: 't1', st: 'done', a: sourceText }] });
    await h.call('lesson.save', { lesson: dismissed.lesson });
    const tutor = await h.call('watch.scan', { lessonId: 'watch', kind: 'tutor', target: { doubtId: 'd1', turnId: 't1' } });
    assert.deepEqual(tutor.lesson.watchScans.at(-1).factChecks.map(f => f.quote), ['Third claim.']);
    assert.deepEqual(tutor.lesson.watchScans.at(-1).factChecks[0].target, { doubtId: 'd1', turnId: 't1' });
    const log = (await fs.readFile(path.join(root, 'watch.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(log.map(x => x.model), ['haiku', 'sonnet', 'haiku', 'opus']);
    assert.ok(log.every(x => x.tools === '' && x.prompt.sourceText === sourceText));
    const reopened = await h.call('lesson.load', { id: 'watch' });
    assert.equal(reopened.lesson.watchScans.length, 2);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('Watch settings select models and caps; invalid JSON stays quiet and opt-out prevents scans', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-settings-'));
  const logFile = path.join(root, 'watch.jsonl');
  const h = await helper(root, { FAKE_WATCH_LOG: logFile });
  try {
    let saved = await h.call('lesson.save', { lesson: newLesson('settings'), sourceText });
    const custom = await h.call('watch.scan', { lessonId: 'settings', snapshotId: saved.snapshot.id, kind: 'chat', responseId: 'a1', text: sourceText,
      settings: { watchListerModel: 'sonnet', watchJudgeModel: 'haiku', watchMaxClaims: 2, watchMaxMarks: 1 } });
    assert.deepEqual(custom.lesson.watchScans[0].factChecks.map(f => f.quote), ['Two plus two is five.']);
    const log = (await fs.readFile(logFile, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(log.map(x => x.model), ['sonnet', 'haiku']);
    assert.deepEqual(log[1].prompt.candidates.map(c => c.quote), ['Two plus two is five.', 'Another claim.']);
    await h.call('factCheck.setLevel', { lessonId: 'settings', level: 'Off' });
    assert.equal((await h.call('watch.scan', { lessonId: 'settings', kind: 'article' })).lesson.watchScans.length, 1);
    saved = await h.call('lesson.save', { lesson: newLesson('zero'), sourceText: 'No checkable issues here.' });
    assert.deepEqual((await h.call('watch.scan', { lessonId: 'zero', snapshotId: saved.snapshot.id, kind: 'article' })).lesson.watchScans[0].factChecks, []);
  } finally { await h.close(); }
  for (const stage of ['list', 'judge']) {
    const bad = await helper(root, { [`FAKE_WATCH_${stage.toUpperCase()}_RESPONSE`]: '{bad JSON' });
    try {
      const saved = await bad.call('lesson.save', { lesson: newLesson(`bad-${stage}`), sourceText });
      const scan = await bad.call('watch.scan', { lessonId: `bad-${stage}`, snapshotId: saved.snapshot.id, kind: 'article', settings: { watchListerModel: {}, watchJudgeModel: '--invalid', watchMaxClaims: 'NaN' } });
      assert.equal(scan.lesson.watchScans[0].status, 'error');
      assert.deepEqual(scan.lesson.watchScans[0].factChecks, []);
      assert.equal((await bad.call('lesson.load', { id: `bad-${stage}` })).lesson.watchScans.length, 1);
    } finally { await bad.close(); }
  }
  await fs.rm(root, { recursive: true, force: true });
});


test('Watch scans only visited long-PDF sections, and automatically checks finished Tutor answers', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-triggers-'));
  const h = await helper(root);
  try {
    const longText = 'Two plus two is five. ' + 'Saved context. '.repeat(15000) + 'Two plus two is five. Fourth claim.';
    const saved = await h.call('lesson.save', { lesson: newLesson('pdf'), sourceText: longText });
    const first = await h.call('watch.scan', { lessonId: 'pdf', snapshotId: saved.snapshot.id, kind: 'pdf', anchor: { quote: 'Two plus two is five.' } });
    assert.equal(first.lesson.watchScans[0].sectionId, 's1');
    assert.deepEqual(first.lesson.watchScans[0].factChecks.map(f => f.quote), ['Two plus two is five.']);
    const last = await h.call('watch.scan', { lessonId: 'pdf', snapshotId: saved.snapshot.id, kind: 'pdf', sourceOffset: longText.lastIndexOf('Two plus two is five.'), anchor: { quote: 'Two plus two is five.' } });
    assert.equal(last.lesson.watchScans.length, 2);
    assert.notEqual(last.lesson.watchScans[1].sectionId, 's1');
    assert.deepEqual(last.lesson.watchScans[1].factChecks.map(f => f.quote), ['Fourth claim.']);
    const lesson = newLesson('auto-tutor');
    lesson.doubts.push({ id: 'd1', uid: 'auto-u1', anchor: { quote: 'Saved Source.' }, turns: [{ id: 't1', st: 'pending', q: '[FACT_CHECK]', a: '' }] });
    await h.call('lesson.save', { lesson, sourceText: 'Saved Source.', forDoubtId: 'd1' });
    h.port.postMessage({ type: 'ask', lessonId: lesson.id, doubtId: 'd1', turnId: 't1', question: '[FACT_CHECK]', model: 'haiku' });
    await waitUntil(() => h.events.some(e => e.type === 'watch' && e.lesson?.id === lesson.id), { timeoutMs: 10000, label: 'automatic Tutor Watch' });
    const reopened = (await h.call('lesson.load', { id: lesson.id })).lesson;
    assert.equal(reopened.watchScans.length, 1);
    assert.equal(reopened.watchScans[0].target.turnId, 't1');
    assert.equal(reopened.watchScans[0].factChecks.length, 3);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('Watch margin marks open the shared Flag, preserve text and scroll, and dismiss Source and Tutor marks', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-marks-'));
  const h = await helper(root);
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    const saved = await h.call('lesson.save', { lesson: newLesson('marks'), sourceText });
    const scan = await h.call('watch.scan', { lessonId: 'marks', kind: 'article', snapshotId: saved.snapshot.id });
    await page.goto(`${server.baseUrl}/pages/strict-csp.html`);
    await page.evaluate(sourceText => { document.body.innerHTML = `<main><p id="passage"></p><div style="height:2000px"></div></main>`; document.querySelector('p').textContent = sourceText; }, sourceText);
    for (const file of ['vendor/marked.min.js', 'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'logical-text.js', 'sentence.js', 'scroll-stability.js', 'fact-check.js']) await page.evaluate(code => (0, eval)(code), await fs.readFile(path.join(EXT_DIR, file), 'utf8'));
    await page.exposeBinding('__dismiss', async (_source, quoteHash) => (await h.call('factCheck.dismiss', { lessonId: 'marks', quoteHash })).lesson);
    await page.evaluate(lesson => {
      globalThis.paint = lesson => DSFactCheck.paint(document.body, lesson, { source: true, onDismiss: hash => __dismiss(hash).then(paint) });
      paint(lesson);
    }, scan.lesson);
    await page.locator('[data-watch-mark]').first().waitFor();
    assert.equal(await page.locator('[data-watch-mark]').count(), 3);
    assert.equal(await page.locator('[data-watch-mark]').first().evaluate(el => getComputedStyle(el).position), 'fixed');
    await page.locator('[data-watch-mark]').first().click();
    const flag = page.locator('[data-fact-check-flag]').first();
    await flag.waitFor();
    assert.match(await flag.innerText(), /Tutor disagrees/);
    assert.match(await flag.innerText(), /2 \+ 2 = 4/);
    assert.equal(await page.locator('#passage').textContent(), sourceText);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await flag.locator('[data-dismiss-flag]').click();
    await waitUntil(async () => await page.locator('[data-watch-mark]').count() === 2);
    const lesson = (await h.call('lesson.load', { id: 'marks' })).lesson;
    const target = { doubtId: 'd1', turnId: 't1' };
    lesson.doubts.push({ id: 'd1', uid: 'marks-u1', turns: [{ id: 't1', st: 'done', a: 'Third claim.' }] });
    await h.call('lesson.save', { lesson });
    const tutor = await h.call('watch.scan', { lessonId: 'marks', kind: 'tutor', target });
    await page.evaluate(lesson => {
      const answer = document.createElement('div'); answer.dataset.turnId = 't1'; answer.dataset.doubtId = 'd1'; answer.dataset.dsAnswer = '1';
      document.querySelector('main').prepend(answer); DSAnswer.render(answer, 'Third claim.', { final: true });
      paint(lesson);
    }, tutor.lesson);
    const mark = page.locator('[data-watch-mark]').last(); await mark.click();
    assert.match(await page.locator('[data-fact-check-flag]').innerText(), /Tutor's earlier Doubt d1/);
    assert.equal(await page.getByRole('button', { name: 'Send to chat' }).count(), 0);
    assert.equal((await h.call('lesson.load', { id: 'marks' })).lesson.dismissedFlags.length, 1);
  } finally { await browser.close(); await server.close(); await h.close(); await fs.rm(root, { recursive: true, force: true }); }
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
    getActiveTabId: () => 1, getLastError: () => 'Helper exited',
    sendToTab: (id, msg) => { for (const listener of tabListeners) listener(id, msg); }, sendToPanels: msg => { for (const listener of listeners) listener(msg); },
    loadSettings: async () => settings, saveSettings: async () => {},
  });
  await coordinator.init();
  await waitUntil(() => coordinator.state.helper?.helperVersion === 2);
  return { coordinator, listeners, tabListeners, send: msg => coordinator.handleMessage(msg, panelSender),
    close: async () => { for (const port of ports) { const exited = new Promise(r => port.child.once('exit', r)); port.disconnect(); await exited; } } };
}


test('Live Watch waits for an explicit Lesson and completed Chat responses, persists article scans, and exposes editable Settings', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-live-'));
  const h = await coordinatorHarness(root, {}, { alwaysSidePanel: false });
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const panel = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); panel.on('pageerror', e => errors.push(e.message));
  const messages = [];
  try {
    await page.exposeBinding('__send', async (_source, msg) => {
      messages.push(msg);
      return h.coordinator.handleMessage(msg, { tab: { id: 1, url: page.url(), title: 'Watch article', windowId: 1 }, frameId: 0 });
    });
    await page.addInitScript(() => {
      const listeners = [];
      globalThis.chrome = { runtime: { sendMessage: msg => __send(msg), onMessage: { addListener: fn => listeners.push(fn) } } };
      globalThis.__deliver = msg => listeners.forEach(fn => fn(msg, {}, () => {}));
    });
    h.tabListeners.add((_id, msg) => { if (!page.isClosed()) page.evaluate(msg => __deliver(msg), msg).catch(() => {}); });
    await page.goto(`${server.baseUrl}/pages/article.html`);
    await page.evaluate(sourceText => { document.body.innerHTML = '<main></main>'; const p = document.createElement('p'); p.textContent = sourceText; document.querySelector('main').append(p); }, sourceText);
    const scripts = JSON.parse(await fs.readFile(path.join(EXT_DIR, 'manifest.json'), 'utf8')).content_scripts[0].js;
    for (const file of scripts) await page.addScriptTag({ path: path.join(EXT_DIR, file) });
    await page.waitForTimeout(3100);
    assert.equal(messages.filter(m => m.type === 'cs.watchScan').length, 0, 'passive browsing never starts Watch');
    await h.send({ type: 'panel.getState', tabId: 1 });
    const setup = h.coordinator.buildTabPayload(1).lessonSetup;
    assert.equal((await h.send({ type: 'panel.chooseSetupFactCheck', tabId: 1, setupId: setup.id, level: 'Watch' })).ok, true);
    await page.locator('[data-watch-mark]').first().waitFor({ timeout: 10000 });
    const lesson = h.coordinator.cacheBySource.get(page.url());
    assert.equal(lesson.watchScans.length, 1);
    await page.evaluate(() => {
      const answer = document.createElement('article'); answer.dataset.dsAiAnswer = '1'; answer.dataset.streaming = 'true'; answer.id = 'live-a1';
      answer.textContent = 'Third claim.'; document.querySelector('main').append(answer);
    });
    await page.waitForTimeout(3100);
    assert.equal(lesson.watchScans.length, 1, 'streaming responses are deferred');
    await page.evaluate(() => document.querySelector('#live-a1').dataset.streaming = 'false');
    await waitUntil(() => lesson.watchScans.length === 2 && lesson.watchScans[1].status === 'done', { timeoutMs: 10000, label: 'completed Chat scan' });
    assert.equal(lesson.watchScans[1].kind, 'chat');
    assert.equal(lesson.watchScans[1].factChecks[0].quote, 'Third claim.');
    await panel.exposeBinding('__panelSend', (_source, msg) => h.send(msg));
    await panel.addInitScript(url => {
      const listeners = [];
      globalThis.__deliver = msg => listeners.forEach(fn => fn(msg));
      globalThis.chrome = { runtime: { sendMessage: msg => __panelSend(msg), onMessage: { addListener: fn => listeners.push(fn) } }, tabs: { query: async () => [{ id: 1, url, title: 'Watch article' }], onActivated: { addListener() {} }, onUpdated: { addListener() {} } } };
    }, page.url());
    h.listeners.add(msg => { if (!panel.isClosed()) panel.evaluate(msg => __deliver(msg), msg).catch(() => {}); });
    await panel.goto(`${server.baseUrl}/ext/panel.html`);
    await panel.click('#settings-toggle');
    await panel.selectOption('#fact-check-default', 'Watch');
    await panel.selectOption('#watch-lister-model', 'sonnet');
    await panel.selectOption('#watch-judge-model', 'haiku');
    await panel.fill('#watch-max-claims', '8'); await panel.locator('#watch-max-claims').press('Tab');
    await panel.fill('#watch-max-marks', '2'); await panel.locator('#watch-max-marks').press('Tab');
    await waitUntil(() => h.coordinator.state.settings.watchMaxMarks === 2);
    assert.equal(h.coordinator.state.settings.watchMaxClaims, 8);
    assert.equal(h.coordinator.state.settings.watchListerModel, 'sonnet');
    assert.equal(h.coordinator.state.settings.watchJudgeModel, 'haiku');
    assert.equal(h.coordinator.state.settings.factCheckLevel, 'Watch');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await server.close(); await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('Watch Flags remain available to saved-reader revisions and manual Source hand-offs after integration', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-consumers-'));
  const h = await helper(root);
  try {
    const lesson = newLesson('consumers'); lesson.source.url = 'https://chatgpt.com/c/watch';
    const saved = await h.call('lesson.save', { lesson, sourceText });
    const scan = await h.call('watch.scan', { lessonId: lesson.id, snapshotId: saved.snapshot.id, kind: 'article' });
    const revision = await h.call('revision.get', { lessonId: lesson.id });
    assert.equal(revision.flags.length, 3);
    assert.equal(revision.flags[0].snapshotFile, saved.snapshot.file);
    const sandbox = { globalThis: null, URL }; sandbox.globalThis = sandbox;
    vm.runInNewContext(await fs.readFile(path.join(EXT_DIR, 'handoff.js'), 'utf8'), sandbox);
    const challenge = sandbox.DSHandOff.build(scan.lesson, { flagHash: scan.lesson.watchScans[0].factChecks[0].quoteHash });
    assert.equal(challenge.text, 'You said “Fourth claim.”, but the calculation says “Two plus two is four.” Which is right?');
    assert.equal(challenge.doubtUids.length, 0, 'a Watch Flag creates no synthetic Doubt');
    await h.call('factCheck.dismiss', { lessonId: lesson.id, quoteHash: revision.flags[0].id });
    assert.equal((await h.call('revision.get', { lessonId: lesson.id })).flags.length, 2);
  } finally { await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('PDF Watch scans a newly scrolled section once even when its passage repeats on an earlier page', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-watch-pdf-scroll-'));
  const h = await helper(root);
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    const prefix = 'Two plus two is five. ' + 'Saved context. '.repeat(15000);
    const saved = await h.call('lesson.save', { lesson: newLesson('pdf-scroll'), sourceText: prefix + 'Two plus two is five. Fourth claim.' });
    let lesson = saved.lesson;
    await page.exposeBinding('__readerSend', async (_source, msg) => {
      if (msg.type === 'cs.ready') return { ok: true, frameId: 0, payload: { lesson, settings: {}, tab: { id: 1 } } };
      if (msg.type === 'cs.watchScan') {
        lesson = (await h.call('watch.scan', { lessonId: msg.lessonId, kind: 'pdf', anchor: msg.anchor, sourceOffset: msg.sourceOffset, snapshotId: saved.snapshot.id })).lesson;
        await page.evaluate(lesson => __deliver({ type: 'ds.tabState', payload: { lesson, settings: {}, tab: { id: 1 } } }), lesson);
      }
      return { ok: true };
    });
    await page.goto(`${server.baseUrl}/pages/article.html`);
    await page.evaluate(offset => {
      document.body.innerHTML = `<main id="source"><section class="pdf-page"><div class="textLayer"><span data-watch-source-start="0">Two plus two is five.</span></div></section><div style="height:1800px"></div><section class="pdf-page" id="last"><div class="textLayer"><span data-watch-source-start="${offset}">Two plus two is five. Fourth claim.</span></div></section><div style="height:1000px"></div></main>`;
      const listeners = [];
      globalThis.__deliver = msg => listeners.forEach(fn => fn(msg, {}, () => {}));
      globalThis.DSReaderRuntime = { root: document.querySelector('main'), watchKind: 'pdf', sendMessage: msg => __readerSend(msg), onMessage: { addListener: fn => listeners.push(fn) } };
    }, prefix.length);
    const scripts = JSON.parse(await fs.readFile(path.join(EXT_DIR, 'manifest.json'), 'utf8')).content_scripts[0].js;
    for (const file of scripts) await page.addScriptTag({ path: path.join(EXT_DIR, file) });
    await waitUntil(() => lesson.watchScans?.[0]?.status === 'done', { timeoutMs: 10000, label: 'first visible PDF section' });
    assert.equal(lesson.watchScans[0].sectionId, 's1');
    await page.locator('#last').scrollIntoViewIfNeeded();
    await waitUntil(() => lesson.watchScans?.[1]?.status === 'done', { timeoutMs: 10000, label: 'newly scrolled PDF section' });
    assert.notEqual(lesson.watchScans[1].sectionId, 's1');
    assert.deepEqual(lesson.watchScans[1].factChecks.map(f => f.quote), ['Fourth claim.']);
    await page.locator('.pdf-page').first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    assert.equal(lesson.watchScans.length, 2);
  } finally { await browser.close(); await server.close(); await h.close(); await fs.rm(root, { recursive: true, force: true }); }
});
