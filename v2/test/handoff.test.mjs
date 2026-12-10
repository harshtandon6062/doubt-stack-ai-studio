import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EXT_DIR, spawnHelperPort, waitUntil, startFixtureServer, loadPlaywrightCore, findHeadlessChromium } from './lib.mjs';

function load() {
  const sandbox = { console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto, URL };
  sandbox.globalThis = sandbox;
  for (const file of ['source-url.js', 'handoff.js', 'coordinator.js']) vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, file), 'utf8'), sandbox, { filename: file });
  return sandbox;
}
const lesson = () => ({ v: 2, id: 'origin', title: 'Trees', source: { url: 'https://chatgpt.com/c/tree', title: 'Trees' }, counter: 2, doubts: [
  { id: 'd1', uid: 'root-uid', seq: 1, parent: null, status: 'active', anchor: { quote: 'Trees have roots.', paragraph: 'A forest. Trees have roots. Leaves grow.', after: 'Branches grow too.' }, turns: [{ id: 't1', st: 'done', q: 'Why roots?', a: 'They anchor trees.', takeaway: 'Roots anchor trees.' }] },
  { id: 'd2', uid: 'child-uid', seq: 1, parent: 'd1', status: 'active', anchor: { quote: 'They anchor trees.', paragraph: 'They anchor trees and absorb water.' }, turns: [{ id: 't2', st: 'done', q: 'How do they anchor?', a: 'They spread.', takeaway: 'Roots spread underground.' }] },
] });

test('Hand-off builders preserve the selected Path, exact Flag challenge, and ticked Takeaways', () => {
  const { DSHandOff: h } = load(); const l = lesson();
  assert.equal(h.build(l, { doubtIds: ['d2'] }).text, 'Passage: “They anchor trees.”\n\nAncestor questions:\n- Why roots?\n\nMy question: How do they anchor?');
  assert.equal(h.build(l, { doubtIds: ['d1', 'd2'] }).text, 'Question: Why roots?\nTakeaway: Roots anchor trees.\n\nQuestion: How do they anchor?\nTakeaway: Roots spread underground.\n\nNo need to re-explain these.');
  const claim = { quote: 'Trees fly.', right: 'Trees stay rooted.', evidence: { kind: 'source', url: 'https://example.org/botany', quote: 'Trees stay rooted.' }, target: {} };
  l.doubts[0].turns[0].factChecks = [{ ...claim, verdict: 'Tutor disagrees', quoteHash: 'f1' }];
  assert.equal(h.build(l, { flagHash: 'f1' }).text, 'You said “Trees fly.”, but https://example.org/botany says “Trees stay rooted.” Which is right?');
  l.doubts[0].turns[0].factChecks[0].target = { doubtId: 'd1', turnId: 't1' };
  assert.throws(() => h.build(l, { flagHash: 'f1' }), /Tutor/);
  const deep = h.build(l, { doubtIds: ['d2'], deep: true }).text;
  for (const value of ['https://chatgpt.com/c/tree', 'A forest. Trees have roots. Leaves grow.', 'Branches grow too.', 'Why roots?', 'They anchor trees.', 'How do they anchor?', 'Focus topic:']) assert.ok(deep.includes(value), value);
  assert.ok(!deep.includes('Roots spread underground.'), 'The package stops at the branch point');
  l.doubts[0].turns.push({ id: 'later', q: 'Future question', a: 'Future answer' });
  l.doubts[1].anchor.turnId = 't1';
  assert.ok(!h.build(l, { doubtIds: ['d2'], deep: true }).text.includes('Future'), 'Later ancestor Turns are beyond the branch point');
});

async function harness(env = {}, existingRoot = null) {
  const root = existingRoot || fs.mkdtempSync(path.join(os.tmpdir(), 'ds-handoff-')), ports = [], listeners = new Set();
  const sandbox = load();
  const c = sandbox.DSCoordinator.createCoordinator({ sourceUrl: sandbox.DSSourceUrl,
    connectNative: () => { const p = spawnHelperPort({ dataDir: root }); ports.push(p); return p; },
    isPanelSender: s => s.url === 'chrome-extension://test/panel.html', getActiveTabId: () => 1,
    sendToTab: () => {}, sendToPanels: m => { for (const fn of listeners) fn(m); },
    loadSettings: async () => ({ alwaysSidePanel: true }), saveSettings: async () => {}, ...env });
  await c.init(); await waitUntil(() => c.state.helper?.helperVersion === 2);
  const send = msg => c.handleMessage({ tabId: 1, ...msg }, { url: 'chrome-extension://test/panel.html' });
  const seed = async (l = lesson()) => {
    l.id = (await c.callHelper('lesson.newId', { source: l.source })).id;
    await c.callHelper('lesson.save', { lesson: l, sourceText: 'A forest. Trees have roots. Leaves grow.' });
    c.setTabInfo(1, { url: l.source.url, title: l.title });
    await c.loadLessonForTab(1, l.source.url, { force: true });
  };
  return { c, send, seed, listeners, root, close: async ({ keepRoot = false } = {}) => {
    for (const p of ports) { const done = new Promise(r => p.child.once('exit', r)); p.disconnect(); await done; }
    if (!keepRoot) fs.rmSync(root, { recursive: true, force: true });
  } };
}

test('Draft completion persists Asked in the chat through stale saves; extension-opened tabs alone inherit origin and Topic', async () => {
  const drafted = [], opened = [];
  const h = await harness({ draftChat: async (id, text) => { drafted.push({ id, text }); return { ok: true }; }, openChatTab: async url => { opened.push(url); return { id: 2, url }; } });
  const { c, send } = h;
  try {
    const l = lesson();
    const { topic } = await c.callHelper('topics.create', { name: 'Botany' });
    l.topicId = topic.id; l.topicRev = 1;
    await h.seed(l);
    const prepared = await send({ type: 'panel.handoff', action: 'prepare', doubtIds: ['d2'] });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.equal((await send({ type: 'panel.handoff', action: 'draft', receipt: prepared.receipt, text: 'My edited question' })).ok, true);
    assert.equal(drafted[0].text, 'My edited question');
    assert.equal(drafted[0].id, 1);
    let saved = (await c.callHelper('lesson.load', { id: l.id })).lesson;
    assert.equal(saved.doubts[1].askedInChat, true);
    saved = (await c.callHelper('lesson.save', { lesson: l })).lesson;
    assert.equal(saved.doubts[1].askedInChat, true, 'stale checkpoints cannot remove the indicator');
    const deep = await send({ type: 'panel.handoff', action: 'prepare', doubtIds: ['d2'], deep: true });
    assert.equal((await send({ type: 'panel.handoff', action: 'open', receipt: deep.receipt })).ok, true);
    assert.equal(opened[0], 'https://chatgpt.com/');
    const capture = (tabId, url) => c.handleMessage({ type: 'cs.capture', source: { url, title: 'Deep roots' }, anchor: { quote: 'New roots.' }, pageText: 'New roots.', surface: 'panel' }, { tab: { id: tabId, url, title: 'Deep roots' }, frameId: 0 });
    // A setup choice can create the Lesson before the first captured Doubt.
    await send({ type: 'panel.getState', tabId: 2, tabInfo: { url: 'https://chatgpt.com/c/deep', title: 'Deep roots' } });
    const setup = c.buildTabPayload(2).lessonSetup;
    await send({ type: 'panel.chooseSetupFactCheck', tabId: 2, setupId: setup.id, level: 'Check' });
    await capture(2, 'https://chatgpt.com/c/deep');
    const asked = await send({ type: 'panel.askDraft', tabId: 2, question: 'Explain deeper' });
    const child = (await c.callHelper('lesson.load', { id: asked.lessonId })).lesson;
    assert.equal(child.source.originLink.lessonId, l.id);
    assert.equal(child.source.originLink.doubtUid, 'child-uid');
    assert.equal(child.topicId, topic.id);
    assert.equal(child.factCheckLevel, 'Check', 'First setup choices belong to the same Deep dive Lesson');
    await capture(3, 'https://chatgpt.com/c/manual');
    const manual = await send({ type: 'panel.askDraft', tabId: 3, question: deep.text });
    assert.equal((await c.callHelper('lesson.load', { id: manual.lessonId })).lesson.source.originLink, undefined);
    assert.equal((await c.handleMessage({ type: 'cs.handoff', action: 'prepare', tabId: 1, lessonId: 'origin', doubtIds: ['d1'] }, { tab: { id: 3, url: 'https://chatgpt.com/c/manual' } })).ok, false, 'content cannot hand off another tab’s Lesson');
  } finally { await h.close(); }
});

test('Chromium: edited chat drafts, Flag and digest formatting, clipboard fallback, Deep dive origin links and article-only copying', async () => {
  const server = await startFixtureServer(), pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const context = await browser.newContext(); const pages = new Map(), errors = [];
  let panel, nextId = 2;
  const h = await harness({
    draftChat: async (id, text) => pages.get(id)?.evaluate(text => globalThis.__deliver({ type: 'ds.handoffDraft', text }), text),
    openChatTab: async url => { const id = nextId++; await openSource(id, url); return { id, url }; },
    sendToTab: (id, msg) => { pages.get(id)?.evaluate(msg => globalThis.__deliver?.(msg), msg).catch(() => {}); },
  });
  const { c, send } = h;
  const shim = ({ tabId, panelMode, extensionBase }) => {
    const listeners = [];
    globalThis.__deliver = m => { let res; for (const fn of listeners) fn(m, {}, r => { res = r; }); return res; };
    globalThis.chrome = { runtime: { getURL: file => extensionBase + file, sendMessage: m => globalThis.__hostSend(m), onMessage: { addListener: fn => listeners.push(fn) } }, tabs: {
      query: () => globalThis.__queryTab(), onActivated: { addListener: () => {} }, onUpdated: { addListener: () => {} },
    } };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { if (globalThis.__failClipboard) throw new Error('denied'); globalThis.__copied = text; } }, configurable: true });
    document.addEventListener('copy', event => { globalThis.__copied = String(window.getSelection()); event.clipboardData.setData('text/plain', globalThis.__copied); event.preventDefault(); });
  };
  async function openSource(id, url) {
    const page = await context.newPage(); pages.set(id, page); page.on('pageerror', e => errors.push(e.message));
    await page.exposeBinding('__hostSend', (_s, msg) => c.handleMessage(msg, { tab: { id, url: page.url(), title: 'Trees' }, frameId: 0 }));
    await page.exposeBinding('__queryTab', () => [{ id, url: page.url(), title: 'Trees' }]);
    await page.goto(url);
    await page.evaluate(shim, { tabId: id, extensionBase: `${server.baseUrl}/ext/` });
    for (const file of ['vendor/marked.min.js', 'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'handoff.js', 'fact-check.js', 'logical-text.js', 'source-url.js', 'sentence.js', 'surface.js', 'scroll-stability.js', 'shadow-card.js', 'content.js']) await page.evaluate(fs.readFileSync(path.join(EXT_DIR, file), 'utf8'));
    return page;
  }
  try {
    await context.route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(EXT_DIR, '../test/pages/handoff-chat.html'), 'utf8') }));
    const l = lesson(); l.doubts[0].turns[0].factChecks = [
      { quoteHash: 'source-flag', quote: 'Trees fly.', right: 'Trees stay rooted.', target: {}, verdict: 'Tutor disagrees', evidence: { kind: 'source', quote: 'Trees stay rooted.', url: 'https://example.org/botany' } },
      { quoteHash: 'tutor-flag', quote: 'They anchor trees.', right: 'They spread.', target: { doubtId: 'd1', turnId: 't1' }, verdict: 'Tutor disagrees', evidence: { kind: 'source', quote: 'They spread.', url: 'https://example.org/botany' } },
    ];
    await h.seed(l);
    const chat = await openSource(1, l.source.url);
    panel = await context.newPage(); panel.on('pageerror', e => errors.push(e.message));
    await panel.exposeBinding('__hostSend', (_s, msg) => send(msg));
    await panel.exposeBinding('__queryTab', () => [{ id: 1, url: c.buildTabPayload(1).tab.url, title: 'Trees' }]);
    await panel.addInitScript(shim, { panelMode: true, extensionBase: `${server.baseUrl}/ext/` });
    h.listeners.add(m => { if (!panel.isClosed()) panel.evaluate(m => globalThis.__deliver?.(m), m).catch(() => {}); });
    await panel.goto(`${server.baseUrl}/ext/panel.html`);
    const child = panel.locator('#doubts-section [data-handoff-controls="d2"]');
    await child.locator('[data-handoff="send"]').click();
    const editor = panel.locator('doubt-stack-handoff textarea');
    assert.equal(await editor.inputValue(), 'Passage: “They anchor trees.”\n\nAncestor questions:\n- Why roots?\n\nMy question: How do they anchor?');
    await editor.fill('My edited question');
    await panel.locator('doubt-stack-handoff [data-handoff="draft"]').click();
    await waitUntil(async () => await chat.locator('#prompt-textarea').inputValue() === 'My edited question');
    await child.locator('[data-asked-in-chat]').waitFor();
    assert.equal((await c.callHelper('lesson.load', { id: l.id })).lesson.doubts[1].askedInChat, true);
    await panel.reload(); await child.locator('[data-asked-in-chat]').waitFor();
    await send({ type: 'panel.updateSettings', settings: { panelLayout: 'copy' } });
    const copyControls = panel.locator('#copy-lesson-view [data-handoff-controls="d2"]');
    await copyControls.locator('[data-handoff="deep"]').click({ timeout: 2500 });
    assert.match(await editor.inputValue(), /Focus topic: How do they anchor/);
    await send({ type: 'panel.updateSettings', settings: { panelLayout: 'references' } });

    assert.equal(await panel.locator('#doubts-section [data-fact-check-flag="tutor-flag"] [data-handoff="flag"]').count(), 0);
    await panel.locator('#doubts-section [data-fact-check-flag="source-flag"] [data-handoff="flag"]').click();
    assert.equal(await editor.inputValue(), 'You said “Trees fly.”, but https://example.org/botany says “Trees stay rooted.” Which is right?');
    await panel.locator('doubt-stack-handoff [data-handoff="draft"]').click();
    await waitUntil(async () => (await chat.locator('#prompt-textarea').inputValue()).includes('Which is right?'));
    await panel.locator('#doubts-section [data-handoff-tick="d1"]').check(); await panel.locator('#doubts-section [data-handoff-tick="d2"]').check();
    await child.locator('[data-handoff="digest"]').click();
    assert.equal(await editor.inputValue(), 'Question: Why roots?\nTakeaway: Roots anchor trees.\n\nQuestion: How do they anchor?\nTakeaway: Roots spread underground.\n\nNo need to re-explain these.');
    // No composer: exercise the legacy copy fallback as well as the modern API.
    await chat.locator('#prompt-textarea').evaluate(el => el.remove());
    await panel.evaluate(() => { globalThis.__failClipboard = true; });
    await panel.locator('doubt-stack-handoff [data-handoff="draft"]').click();
    await waitUntil(async () => (await panel.locator('doubt-stack-handoff [role="status"]').textContent()).includes('Copied to clipboard'));
    assert.match(await panel.evaluate(() => globalThis.__copied), /No need to re-explain these\.$/);
    await child.locator('[data-handoff="deep"]').click();
    assert.match(await editor.inputValue(), /Path to the branch point:[\s\S]*Why roots\?[\s\S]*Focus topic: How do they anchor\?/);
    await panel.locator('doubt-stack-handoff [data-handoff="copy"]').click();
    await panel.locator('doubt-stack-handoff [data-handoff="open"]').click();
    await waitUntil(async () => (await panel.locator('doubt-stack-handoff [role="status"]').textContent()).includes('Opened a new chat'));
    const deepPage = pages.get(2);
    await c.handleMessage({ type: 'cs.capture', source: { url: deepPage.url(), title: 'Deep roots' }, anchor: { quote: 'Trees have roots.' }, pageText: 'Trees have roots.', surface: 'panel' }, { tab: { id: 2, url: deepPage.url(), title: 'Deep roots' }, frameId: 0 });
    const asked = await send({ type: 'panel.askDraft', tabId: 2, question: 'A deeper question' });
    const deepLesson = (await c.callHelper('lesson.load', { id: asked.lessonId })).lesson;
    assert.equal(deepLesson.source.originLink.doubtUid, 'child-uid');
    c.setTabInfo(1, { url: deepLesson.source.url, title: 'Deep roots' });
    await c.loadLessonForTab(1, deepLesson.source.url, { force: true }); c.broadcastPanels(1);
    const backlink = panel.locator('[data-handoff-origin]').first(); await backlink.waitFor();
    const href = await backlink.getAttribute('href');
    assert.ok(href.includes('originDoubtUid=child-uid'));
    // Open the actual clickable extension link and land on the exact archived Doubt.
    await panel.goto(href);
    await panel.locator('[data-saved-doubt-id="d2"]').waitFor();
    assert.match(await panel.locator('[data-saved-doubt-id="d2"]').textContent(), /How do they anchor/);
    const article = lesson(); article.source = { url: `${server.baseUrl}/pages/article.html`, title: 'Article' };
    await h.seed(article); await panel.goto(`${server.baseUrl}/ext/panel.html`);
    await panel.locator('#doubts-section [data-handoff-controls="d2"]').waitFor();
    assert.equal(await panel.locator('#doubts-section [data-handoff="send"]').count(), 0);
    assert.equal(await panel.locator('#doubts-section [data-handoff="flag"]').count(), 0);
    await panel.locator('#doubts-section [data-handoff-controls="d2"] [data-handoff="deep"]').click();
    assert.equal(await panel.locator('doubt-stack-handoff [data-handoff="open"]').count(), 0);
    await panel.locator('doubt-stack-handoff [data-handoff="copy"]').click();
    await waitUntil(async () => (await panel.evaluate(() => globalThis.__copied || '')).includes('Article'));
    for (const page of [chat, deepPage]) assert.equal(await page.evaluate(() => globalThis.__submissions), 0, 'never submits the host Chat');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); await server.close(); }
});

test('Chromium: inline Deep dive copy, contenteditable composer drafts preserve existing text, and unavailable clipboard leaves selected text', async () => {
  const server = await startFixtureServer(), pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  try {
    await page.goto(`${server.baseUrl}/pages/handoff-chat.html`);
    await page.evaluate(fs.readFileSync(path.join(EXT_DIR, 'handoff.js'), 'utf8'));
    await page.evaluate(() => {
      document.querySelector('#prompt-textarea').outerHTML = '<div id="prompt-textarea" contenteditable="true" role="textbox">Existing draft</div>';
      globalThis.__inputEvents = 0;
      document.querySelector('#prompt-textarea').addEventListener('input', () => globalThis.__inputEvents++);
    });
    const result = await page.evaluate(() => DSHandOff.draftComposer('Please explain roots.', 'https://chatgpt.com/c/test'));
    assert.equal(result.ok, true);
    assert.equal((await page.locator('#prompt-textarea').innerText()).replace(/\s+/g, ' '), 'Existing draft Please explain roots.');
    assert.ok(await page.evaluate(() => globalThis.__inputEvents > 0));
    assert.equal(await page.evaluate(() => globalThis.__submissions), 0);
    const l = lesson(); l.source.url = `${server.baseUrl}/pages/handoff-chat.html`;
    await page.evaluate(l => {
      DSHandOff.configure({ prefix: 'cs', getTabId: () => 1, send: async msg => ({ ok: true, receipt: 'preview', ...DSHandOff.build(l, msg) }) });
      const host = document.createElement('doubt-stack-slot'); document.body.append(host);
      DSHandOff.renderDoubt(host.attachShadow({ mode: 'open' }), l, l.doubts[1]);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } } });
      document.execCommand = () => false;
    }, l);
    assert.equal(await page.locator('doubt-stack-slot [data-handoff="send"]').count(), 0);
    await page.locator('doubt-stack-slot [data-handoff="deep"]').click();
    await page.locator('doubt-stack-handoff [data-handoff="copy"]').click();
    assert.match(await page.locator('doubt-stack-handoff [role="status"]').innerText(), /Copy the selected draft/);
    assert.equal(await page.locator('doubt-stack-handoff textarea').evaluate(el => el.selectionEnd - el.selectionStart === el.value.length), true);
  } finally { await browser.close(); await server.close(); }
});

test('Deep dive tab correlation survives a worker restart, follows its chat URL, and is consumed once', async () => {
  let rows = [];
  const env = { loadHandoffOrigins: async () => rows, saveHandoffOrigins: async value => { rows = structuredClone(value); }, openChatTab: async url => ({ id: 7, url }) };
  let h = await harness(env);
  try {
    const l = lesson(); await h.seed(l);
    const prepared = await h.send({ type: 'panel.handoff', action: 'prepare', doubtIds: ['d2'], deep: true });
    assert.equal((await h.send({ type: 'panel.handoff', action: 'open', receipt: prepared.receipt })).ok, true);
    assert.equal(rows.length, 1);
    const root = h.root; await h.close({ keepRoot: true }); h = await harness(env, root);
    // Opening the panel before the app assigns the final conversation URL must not consume it.
    await h.send({ type: 'panel.getState', tabId: 7, tabInfo: { url: 'https://chatgpt.com/', title: 'New chat' } });
    await h.send({ type: 'panel.getState', tabId: 7, tabInfo: { url: 'https://chatgpt.com/c/final', title: 'Final chat' } });
    await h.send({ type: 'panel.captureWholeSource', tabId: 7 });
    const asked = await h.send({ type: 'panel.askDraft', tabId: 7, question: 'Explain this deeply' });
    const saved = (await h.c.callHelper('lesson.load', { id: asked.lessonId })).lesson;
    assert.equal(saved.source.originLink.lessonId, l.id);
    assert.equal(rows.length, 0, 'correlation is consumed once the Deep dive Lesson exists');
    await h.send({ type: 'panel.getState', tabId: 7, tabInfo: { url: 'https://chatgpt.com/c/later-unrelated', title: 'Another chat' } });
    await h.send({ type: 'panel.captureWholeSource', tabId: 7 });
    const other = await h.send({ type: 'panel.askDraft', tabId: 7, question: 'Unrelated' });
    assert.equal((await h.c.callHelper('lesson.load', { id: other.lessonId })).lesson.source.originLink, undefined);
  } finally { await h.close(); }
});

test('An unavailable composer does not mark a Doubt until clipboard completion is acknowledged', async () => {
  const h = await harness({ draftChat: async () => ({ ok: false }) });
  try {
    const l = lesson(); await h.seed(l);
    const prepared = await h.send({ type: 'panel.handoff', action: 'prepare', doubtIds: ['d1'] });
    const draft = await h.send({ type: 'panel.handoff', action: 'draft', receipt: prepared.receipt, text: prepared.text });
    assert.equal(draft.needsClipboard, true);
    assert.equal((await h.c.callHelper('lesson.load', { id: l.id })).lesson.doubts[0].askedInChat, undefined);
    await h.send({ type: 'panel.handoff', action: 'copied', receipt: prepared.receipt });
    assert.equal((await h.c.callHelper('lesson.load', { id: l.id })).lesson.doubts[0].askedInChat, true);
  } finally { await h.close(); }
});
