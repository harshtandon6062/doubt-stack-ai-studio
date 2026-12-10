// Picture Anchors (ticket 07) offline tests.
//  A. Helper seam: the real doubtstack-helper.mjs over native messaging + fake Tutor:
//     PNG saved once into <lessonDir>/pictures/, @pic-N handle + "Picture N", data URL never in
//     lesson.json, inline base64 image block before the tail, Tutor auto-title (no extra call),
//     student rename wins over later Tutor titles and survives a stale second window.
//  B. Browser seam: REAL coordinator + helper + content scripts + panel.html in Chromium against a
//     fixture page with an image, SVG diagram, canvas chart, and video. Element picker and snip box
//     capture (captureVisibleTab is page.screenshot at DPR 2), crop correctness, SVG labels, video
//     timestamp, inline image delivery, reopen redraw, missing-element panel fallback, rename.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import {
  EXT_DIR,
  startFixtureServer,
  loadPlaywrightCore,
  findHeadlessChromium,
  spawnHelperPort,
  waitUntil,
} from './lib.mjs';

// ---------- small helpers ----------
function makePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) Buffer.from(rgba).copy(raw, y * (w * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const pngDataUrl = (buf) => `data:image/png;base64,${buf.toString('base64')}`;

function helperClient(dataDir) {
  const port = spawnHelperPort({ dataDir });
  let seq = 0;
  const waiting = new Map();
  const events = [];
  port.onMessage.addListener((m) => {
    if (m.req && waiting.has(m.req)) {
      const w = waiting.get(m.req);
      waiting.delete(m.req);
      if (m.type === 'error') w.reject(new Error(m.message)); else w.resolve(m);
      return;
    }
    if (m.type === 'ev') events.push(m);
  });
  return {
    port,
    events,
    call(type, payload = {}) {
      const req = ++seq;
      return new Promise((resolve, reject) => {
        waiting.set(req, { resolve, reject });
        port.postMessage({ type, req, ...payload });
      });
    },
    post(type, payload = {}) { port.postMessage({ type, ...payload }); },
    async done(turnId, timeoutMs = 8000) {
      return waitUntil(() => events.find((e) => e.turnId === turnId && (e.ev === 'done' || e.ev === 'error')), { timeoutMs, label: `done ${turnId}` });
    },
    close() {
      const exited = new Promise((r) => port.child.once('exit', r));
      port.disconnect();
      return Promise.race([exited, new Promise((r) => setTimeout(r, 800))]);
    },
  };
}

function pictureAnchor(dataUrl, extra = {}) {
  return {
    kind: 'picture',
    quote: 'Diagram: Encoder block diagram',
    prefix: 'pic:abcd1234',
    suffix: 'box:0.00,0.00,1.00,1.00',
    paragraph: 'Figure 2. One encoder block.',
    after: 'Each block adds a residual connection.',
    picture: {
      captureId: extra.captureId || `cap-${Math.random().toString(16).slice(2)}`,
      mode: 'element',
      elementKind: 'svg',
      selectorHint: '#diagram',
      element: { tag: 'svg', id: 'diagram', src: '', label: 'Encoder block diagram' },
      relBox: { x: 0, y: 0, w: 1, h: 1 },
      svgLabels: ['Encoder block diagram', 'Tokens', 'Attention', 'FFN'],
      videoTime: null,
      dataUrl,
      ...extra,
    },
  };
}

function newDoubt(id, anchor, turnId, q) {
  return {
    id, uid: `uid-${id}`, parent: null, seq: Number(id.slice(1)), status: 'active', kind: 'normal',
    title: q.slice(0, 40), anchor, created: new Date().toISOString(), updatedAt: new Date().toISOString(), metaRev: 1,
    turns: [{ id: turnId, attempt: 1, logSeq: 1, mode: 'full', q, a: '', takeaway: '', st: 'pending', at: new Date().toISOString() }],
  };
}

// ---------- A. Helper seam ----------
test('A. Helper saves the picture once, sends it inline, auto-titles it, and keeps a student rename', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-pic-helper-'));
  const h = helperClient(dataDir);
  try {
    await waitUntil(async () => (await h.call('hello')).helperVersion === 2, { label: 'helper hello' });
    const source = { url: 'http://127.0.0.1/pages/pictures.html', title: 'Picture Anchor Fixtures' };
    const { id } = await h.call('lesson.newId', { source });
    const png1 = makePng(4, 3, [0, 170, 0, 255]);
    const anchor1 = pictureAnchor(pngDataUrl(png1), { captureId: 'cap-1' });
    const lesson = {
      v: 2, id, title: source.title, created: new Date().toISOString(), updated: new Date().toISOString(),
      source: { ...source, firstCaptured: new Date().toISOString() }, snapshots: [], counter: 1,
      doubts: [newDoubt('d1', anchor1, 't1', 'What does this diagram show?')],
    };

    // First save writes pictures/pic-1.png and the library entry; lesson.json never holds the data URL.
    const s1 = await h.call('lesson.save', { lesson, sourceText: 'Reading figures with Doubt Stack' });
    const lessonDir = path.join(dataDir, id);
    assert.deepEqual(fs.readFileSync(path.join(lessonDir, 'pictures', 'pic-1.png')), png1);
    assert.equal(s1.lesson.library.length, 1);
    assert.deepEqual(
      { handle: s1.lesson.library[0].handle, title: s1.lesson.library[0].title, kind: s1.lesson.library[0].kind, path: s1.lesson.library[0].path, w: s1.lesson.library[0].width, h: s1.lesson.library[0].height },
      { handle: '@pic-1', title: 'Picture 1', kind: 'picture', path: 'pictures/pic-1.png', w: 4, h: 3 },
    );
    assert.equal(s1.lesson.doubts[0].anchor.picture.handle, '@pic-1');
    const onDisk = fs.readFileSync(path.join(lessonDir, 'lesson.json'), 'utf8');
    assert.ok(!onDisk.includes('data:image/png'), 'lesson.json must not contain the picture data URL');

    // A stale window re-sending the same capture does not create a second picture.
    await h.call('lesson.save', { lesson });
    assert.deepEqual(fs.readdirSync(path.join(lessonDir, 'pictures')), ['pic-1.png']);

    // Ask: the Tutor gets one inline base64 PNG block and writes the title as part of its answer.
    h.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1, mode: 'full', question: 'What does this diagram show?', anchor: anchor1, source, history: [], path: [] });
    const done1 = await h.done('t1');
    assert.equal(done1.ev, 'done', done1.message);
    assert.match(done1.text, /Saw 1 inline image block\(s\) \(image\/png base64 \d+ chars\)/);
    assert.ok(!/Picture title:/i.test(done1.text), 'title line is stripped from the answer');
    assert.deepEqual(done1.pictureTitle, { handle: '@pic-1', title: 'Fake figure from turn 1' });
    const afterAsk = JSON.parse(fs.readFileSync(path.join(lessonDir, 'lesson.json'), 'utf8'));
    assert.equal(afterAsk.library[0].title, 'Fake figure from turn 1');
    assert.equal(afterAsk.library[0].titleSource, 'tutor');
    assert.ok(!/Picture title:/i.test(afterAsk.doubts[0].turns[0].a));

    // Block order for a second picture: Source … log [bookmark] → image → tail with handle, labels, timestamp.
    const png2 = makePng(2, 2, [221, 34, 34, 255]);
    const anchor2 = pictureAnchor(pngDataUrl(png2), {
      captureId: 'cap-2', elementKind: 'video', element: { tag: 'video', id: 'clip', src: '', label: 'Moving dot clip' },
      svgLabels: [], videoTime: 72.5, videoDuration: 300,
    });
    const lesson2 = await h.call('lesson.load', { id });
    lesson2.lesson.doubts.push(newDoubt('d2', anchor2, 't2', '[ECHO_BLOCKS] what is happening here?'));
    const s2 = await h.call('lesson.save', { lesson: lesson2.lesson });
    assert.equal(s2.lesson.library.map((e) => e.handle).join(','), '@pic-1,@pic-2');
    h.post('ask', { lessonId: id, doubtId: 'd2', turnId: 't2', attempt: 1, mode: 'full', question: '[ECHO_BLOCKS] what is happening here?', anchor: anchor2, source, history: [], path: [] });
    const done2 = await h.done('t2');
    const echo = JSON.parse(done2.text.slice(done2.text.indexOf('{')));
    const imgIdx = echo.blocks.findIndex((b) => b.type === 'image');
    assert.equal(imgIdx, echo.blocks.length - 2, 'image sits right before the uncached tail');
    assert.equal(echo.blocks.filter((b) => b.type === 'image').length, 1);
    assert.equal(echo.blocks[imgIdx].mediaType, 'image/png');
    assert.equal(echo.blocks[imgIdx].sourceType, 'base64');
    assert.equal(echo.cacheMarkerCount, 1, 'still exactly one caller cache bookmark');
    const tail = echo.blocks[echo.blocks.length - 1].text;
    assert.match(tail, /@pic-2/);
    assert.match(tail, /a frame of a video/);
    assert.match(tail, /Video timestamp: 1:12\.5 of 5:00/);
    assert.match(tail, /write "Picture title: </);
    assert.ok(!echo.blocks.slice(0, imgIdx).some((b) => /data:image\/png/.test(b.text)), 'no data URL leaks into the text blocks');

    // Student rename wins and the Tutor is no longer asked for a title.
    const ren = await h.call('picture.rename', { lessonId: id, handle: '@pic-1', title: '  Encoder sketch  ' });
    assert.equal(ren.entry.title, 'Encoder sketch');
    assert.equal(ren.entry.titleSource, 'student');
    h.post('forget', { lessonId: id, doubtId: 'd1' });
    const reloaded = (await h.call('lesson.load', { id })).lesson;
    const d1 = reloaded.doubts.find((d) => d.id === 'd1');
    d1.turns.push({ id: 't3', attempt: 1, logSeq: 3, mode: 'full', q: '[ECHO_BLOCKS] and the arrows?', a: '', st: 'pending', at: new Date().toISOString() });
    await h.call('lesson.save', { lesson: reloaded });
    h.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't3', attempt: 1, mode: 'full', question: '[ECHO_BLOCKS] and the arrows?', anchor: d1.anchor, source, history: [{ q: d1.turns[0].q, a: d1.turns[0].a }], path: [] });
    const done3 = await h.done('t3');
    const echo3 = JSON.parse(done3.text.slice(done3.text.indexOf('{')));
    const tail3 = echo3.blocks[echo3.blocks.length - 1].text;
    assert.match(tail3, /@pic-1 titled "Encoder sketch"/);
    assert.ok(!/Picture title: </.test(tail3));
    assert.match(tail3, /<svg-labels>\nEncoder block diagram\nTokens\nAttention\nFFN\n<\/svg-labels>/);

    // A stale window's save (old auto title) cannot undo the rename.
    await h.call('lesson.save', { lesson });
    const finalDisk = JSON.parse(fs.readFileSync(path.join(lessonDir, 'lesson.json'), 'utf8'));
    assert.equal(finalDisk.library.find((e) => e.handle === '@pic-1').title, 'Encoder sketch');

    // The panel can read the saved picture back.
    const read = await h.call('picture.read', { lessonId: id, handle: '@pic-1' });
    assert.equal(read.dataUrl, pngDataUrl(png1));
    await assert.rejects(h.call('picture.read', { lessonId: id, handle: '@pic-9' }), /No picture @pic-9/);
  } finally {
    await h.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// ---------- B. Browser seam ----------
const CONTENT_SCRIPTS = [
  'vendor/marked.min.js',
  'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'handoff.js', 'fact-check.js', 'logical-text.js',
  'source-url.js',
  'sentence.js',
  'surface.js',
  'scroll-stability.js', 'shadow-card.js',
  'picture-capture.js',
  'content.js',
].map((rel) => fs.readFileSync(path.join(EXT_DIR, rel), 'utf8'));
const CONTENT_CSS = fs.readFileSync(path.join(EXT_DIR, 'content.css'), 'utf8');
const PANEL_ORIGIN_URL = 'chrome-extension://hjldkmglnhlbpblgfmcfpeaebjpcdooi/panel.html';

function loadBackgroundModules() {
  const sandbox = { console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto, URL };
  sandbox.globalThis = sandbox;
  for (const f of ['source-url.js', 'coordinator.js', 'picture-capture.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

async function createHarness() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-pic-ui-'));
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
  // DPR 2 so the crop must map CSS pixels to device pixels correctly.
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 2 });
  const { DSSourceUrl, DSCoordinator, DSPictureCapture } = loadBackgroundModules();
  const ports = [];
  const pageErrors = [];
  let tabPage = null;
  let panel = null;
  const TAB_ID = 1;
  const isPanelSender = (sender) => !sender?.tab && typeof sender?.url === 'string' && sender.url.startsWith(PANEL_ORIGIN_URL);

  const deliverToTab = (msg) => {
    if (!tabPage || tabPage.isClosed()) return Promise.resolve();
    return Promise.all(tabPage.frames().map((f) => f.evaluate((m) => globalThis.__dsDeliver?.(m), msg).catch(() => {})));
  };
  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    connectNative: () => { const p = spawnHelperPort({ dataDir }); ports.push(p); return p; },
    getLastError: () => 'Helper exited',
    isPanelSender,
    getActiveTabId: () => TAB_ID,
    sendToTab: (_tabId, msg) => { void deliverToTab(msg); },
    sendToPanels: (msg) => { if (panel && !panel.isClosed()) panel.evaluate((m) => globalThis.__dsDeliver?.(m), msg).catch(() => {}); },
    loadSettings: async () => null,
    saveSettings: async () => {},
  });
  const captures = [];
  const pictureService = DSPictureCapture.createPictureService({
    coordinator,
    isPanelSender,
    getActiveTabId: () => TAB_ID,
    // Stand-in for chrome.tabs.captureVisibleTab: a PNG of the visible viewport at device pixels.
    captureVisibleTab: async () => {
      const buf = await tabPage.screenshot({ type: 'png' });
      captures.push(buf.length);
      return `data:image/png;base64,${buf.toString('base64')}`;
    },
    // Same crop code the service worker runs, executed in an extension-like page.
    cropImage: (d, b, v) => panel.evaluate(([d2, b2, v2]) => globalThis.DSPictureCapture.cropDataUrl(d2, b2, v2), [d, b, v]),
    sendToTab: (_tabId, msg) => tabPage.mainFrame().evaluate((m) => globalThis.__dsDeliver?.(m), msg),
  });
  const route = (msg, sender) => (pictureService.handles(msg) ? pictureService.handle(msg, sender) : coordinator.handleMessage(msg, sender));

  await coordinator.init();
  await waitUntil(() => coordinator.state.helper?.helperVersion === 2, { label: 'helper hello' });

  panel = await context.newPage();
  panel.on('pageerror', (e) => pageErrors.push(`[panel] ${e.message}`));
  await panel.exposeBinding('__dsPanelSend', async (_s, msg) => route(msg, { url: PANEL_ORIGIN_URL }));
  await panel.exposeBinding('__dsQueryActiveTab', async () => (tabPage ? [{ id: TAB_ID, windowId: 1, url: tabPage.url(), title: await tabPage.title() }] : []));
  await panel.addInitScript(() => {
    const listeners = [];
    globalThis.__dsDeliver = (msg) => { for (const fn of listeners) { try { fn(msg, {}, () => {}); } catch {} } };
    globalThis.chrome = {
      runtime: { sendMessage: (msg) => globalThis.__dsPanelSend(msg), onMessage: { addListener: (fn) => listeners.push(fn) } },
      tabs: { query: () => globalThis.__dsQueryActiveTab(), onActivated: { addListener: () => {} }, onUpdated: { addListener: () => {} } },
    };
  });
  await panel.goto(`${server.baseUrl}/ext/panel.html`, { waitUntil: 'load' });

  tabPage = await context.newPage();
  tabPage.on('pageerror', (e) => pageErrors.push(`[tab] ${e.message}`));
  await tabPage.exposeBinding('__dsHostSend', async ({ frame }, msg) => {
    const url = tabPage.url();
    return route(msg, { tab: { id: TAB_ID, windowId: 1, url, title: await tabPage.title().catch(() => url) }, frameId: frame === tabPage.mainFrame() ? 0 : 1, url: frame.url() });
  });
  const shim = `(() => {
    if (globalThis.__dsContentShim) return; globalThis.__dsContentShim = true;
    const listeners = [];
    globalThis.__dsDeliver = (msg) => { let out; for (const fn of listeners) { try { fn(msg, {}, (r) => { out = r; }); } catch {} } return out; };
    globalThis.chrome = { runtime: { sendMessage: (msg) => globalThis.__dsHostSend(msg), onMessage: { addListener: (fn) => listeners.push(fn) } } };
  })();`;
  async function inject() {
    const f = tabPage.mainFrame();
    await f.evaluate(shim);
    await f.evaluate((css) => { const s = new CSSStyleSheet(); s.replaceSync(css); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }, CONTENT_CSS);
    for (const code of CONTENT_SCRIPTS) await f.evaluate(code);
  }

  return {
    dataDir, coordinator, captures, pageErrors,
    get page() { return tabPage; },
    get panel() { return panel; },
    async goto(p) {
      await tabPage.goto(`${server.baseUrl}${p}`, { waitUntil: 'load' });
      await inject();
      await new Promise((r) => setTimeout(r, 150));
    },
    async reload() {
      await tabPage.reload({ waitUntil: 'load' });
      await inject();
      await new Promise((r) => setTimeout(r, 150));
    },
    async refreshPanel() {
      await panel.evaluate(() => globalThis.__dsDeliver?.({ type: 'noop' }));
      coordinator.broadcastPanels(TAB_ID);
    },
    async close() {
      await Promise.all(ports.map((p) => {
        if (p.child.exitCode !== null) return null;
        const exited = new Promise((r) => p.child.once('exit', r));
        p.disconnect();
        return Promise.race([exited, new Promise((r) => setTimeout(r, 600))]);
      }));
      await browser.close().catch(() => {});
      await server.close().catch(() => {});
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

// Pixel at CSS point (x, y) of a PNG data URL, decoded in the browser.
async function pixelAt(page, dataUrl, x, y) {
  return page.evaluate(async ([d, px, py]) => {
    const bmp = await createImageBitmap(await (await fetch(d)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return [...g.getImageData(px, py, 1, 1).data];
  }, [dataUrl, x, y]);
}
const near = (a, b, tol = 24) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

const slotText = (page) => page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].map((s) => s.shadowRoot?.textContent || '').join('\n'));
const regionBoxes = (page) => page.evaluate(() => {
  const root = document.querySelector('doubt-stack-regions')?.shadowRoot;
  return [...(root?.querySelectorAll('.r') || [])].filter((d) => d.style.display !== 'none').map((d) => {
    const r = d.getBoundingClientRect();
    return { id: d.dataset.doubtId, pending: d.dataset.pending, label: d.querySelector('.lbl')?.textContent || '', x: r.left, y: r.top, w: r.width, h: r.height };
  });
});
const rectOf = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);

async function lessonOf(h) {
  return waitUntil(() => [...h.coordinator.cache.values()][0], { label: 'lesson in cache' });
}

// Type into the draft card that sits right after the element with id `afterId`.
async function askInDraft(page, afterId, question) {
  const pick = (id) => [...document.querySelectorAll('doubt-stack-slot')].find((s) => s.previousElementSibling?.id === id)?.shadowRoot?.querySelector('textarea');
  await waitUntil(() => page.evaluate(`(${pick})(${JSON.stringify(afterId)})`), { label: `inline draft card after #${afterId}` });
  await page.evaluate(`(${pick})(${JSON.stringify(afterId)}).focus()`);
  await page.keyboard.type(question);
  await page.keyboard.press('Enter');
}

test('B. Element picker and snip box capture pictures, the Tutor sees them inline, they redraw on reopen, and missing elements fall back to the panel', async () => {
  const h = await createHarness();
  const { page, panel, coordinator } = h;
  try {
    await h.goto('/pages/pictures.html');

    // --- 1. Element picker on the SVG diagram (started from the panel's Picture button) ---
    await page.evaluate(() => document.getElementById('svg-fig').scrollIntoView({ block: 'center' }));
    await panel.click('[data-action="picture-pick"]');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-picker')), { label: 'picker overlay' });
    const svgRect = await rectOf(page, '#diagram');
    await page.mouse.move(svgRect.x + 60, svgRect.y + 70);
    await page.mouse.click(svgRect.x + 60, svgRect.y + 70);
    const draft = await waitUntil(() => coordinator.draftsByTab.get(1), { label: 'picture draft' });
    const p1 = draft.anchor.picture;
    assert.equal(draft.anchor.kind, 'picture');
    assert.equal(p1.mode, 'element');
    assert.equal(p1.elementKind, 'svg');
    assert.deepEqual(p1.relBox, { x: 0, y: 0, w: 1, h: 1 });
    assert.deepEqual(p1.svgLabels, ['Encoder block diagram', 'Tokens', 'Attention', 'FFN'], 'SVG text labels preserved');
    assert.equal(p1.element.label, 'Encoder block diagram');
    assert.match(draft.anchor.paragraph, /Figure 2\. One encoder block\./);
    assert.match(draft.anchor.after, /residual connection/);
    assert.equal(await page.evaluate(() => !!document.querySelector('doubt-stack-picker')), false, 'overlay removed before capture');
    // captureVisibleTab crop: 320x140 CSS px at DPR 2 -> 640x280, and the "Tokens" box colour is right.
    assert.deepEqual([p1.width, p1.height], [640, 280]);
    assert.ok(near(await pixelAt(panel, p1.dataUrl, 30 * 2, 50 * 2), [0xff, 0xe0, 0x8a]), 'crop shows the Tokens box');
    assert.ok(near(await pixelAt(panel, p1.dataUrl, 140 * 2, 50 * 2), [0xa8, 0xd8, 0xff]), 'crop shows the Attention box');
    // Card opens beneath the figure; the pending region is drawn over the element.
    await waitUntil(() => page.evaluate(() => document.querySelector('doubt-stack-slot')?.previousElementSibling?.id === 'svg-fig'), { label: 'draft card under the figure' });
    const pendingBox = (await regionBoxes(page)).find((b) => b.pending === '1');
    assert.ok(pendingBox && Math.abs(pendingBox.x - svgRect.x) < 1.5 && Math.abs(pendingBox.w - svgRect.w) < 1.5, 'pending region over the SVG');

    await askInDraft(page, 'svg-fig', 'What does this diagram show?');
    await waitUntil(async () => /Saw 1 inline image block\(s\) \(image\/png base64 \d+ chars\)/.test(await slotText(page)), { label: 'Tutor saw the inline image' });
    const lesson = await lessonOf(h);
    const d1 = lesson.doubts[0];
    await waitUntil(() => lesson.library?.[0]?.title === 'Fake figure from turn 1', { label: 'auto title from the first Doubt' });
    assert.equal(d1.anchor.picture.handle, '@pic-1');
    assert.equal(d1.anchor.picture.dataUrl, undefined, 'data URL dropped from the cached anchor after saving');
    const pic1Path = path.join(h.dataDir, lesson.id, 'pictures', 'pic-1.png');
    assert.ok(fs.existsSync(pic1Path), 'PNG saved into <lessonDir>/pictures/');
    assert.ok(!/Picture title:/.test(await slotText(page)));
    await waitUntil(async () => (await regionBoxes(page)).some((b) => b.id === d1.id && b.label === '@pic-1 · Fake figure from turn 1'), { label: 'region label shows the handle and title' });

    // --- 2. Snip box over part of the canvas chart (the red bar) ---
    await page.evaluate(() => document.getElementById('chart').scrollIntoView({ block: 'center' }));
    const chartRect = await rectOf(page, '#chart');
    await panel.click('[data-action="picture-snip"]');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-picker')), { label: 'snip overlay' });
    const from = { x: chartRect.x + 205, y: chartRect.y + 40 };
    const to = { x: chartRect.x + 255, y: chartRect.y + 130 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
    const draft2 = await waitUntil(() => { const d = coordinator.draftsByTab.get(1); return d?.anchor?.picture?.mode === 'snip' ? d : null; }, { label: 'snip draft' });
    const p2 = draft2.anchor.picture;
    assert.equal(p2.elementKind, 'canvas');
    assert.equal(p2.element.label, 'Revenue bar chart');
    assert.deepEqual([p2.width, p2.height], [100, 180], '50x90 CSS px snip at DPR 2');
    for (const [x, y] of [[50, 90], [4, 4], [95, 175]]) {
      assert.ok(near(await pixelAt(panel, p2.dataUrl, x, y), [0xdd, 0x22, 0x22]), `snip pixel ${x},${y} is the red bar`);
    }
    assert.ok(Math.abs(p2.relBox.x - 205 / 300) < 0.01 && Math.abs(p2.relBox.y - 40 / 150) < 0.01, 'relBox offset relative to the canvas');
    assert.ok(Math.abs(p2.relBox.w - 50 / 300) < 0.01 && Math.abs(p2.relBox.h - 90 / 150) < 0.01, 'relBox size relative to the canvas');
    await waitUntil(() => page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].some((s) => s.previousElementSibling?.id === 'chart-wrap')), { label: 'snip card under the chart' });
    await askInDraft(page, 'chart-wrap', 'Why is this bar tallest?');
    await waitUntil(() => lesson.doubts.length === 2 && lesson.doubts[1].turns[0]?.st === 'done', { label: 'snip doubt answered' });
    const d2 = lesson.doubts[1];
    assert.equal(d2.anchor.picture.handle, '@pic-2');

    // --- 3. Video element: playback timestamp recorded and sent ---
    await page.evaluate(() => document.getElementById('clip').scrollIntoView({ block: 'center' }));
    await waitUntil(() => page.evaluate(() => document.getElementById('clip').currentTime > 0.3), { label: 'video playing' });
    await panel.click('[data-action="picture-pick"]');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-picker')));
    const vRect = await rectOf(page, '#clip');
    await page.mouse.move(vRect.x + 100, vRect.y + 60);
    await page.mouse.click(vRect.x + 100, vRect.y + 60);
    const draft3 = await waitUntil(() => { const d = coordinator.draftsByTab.get(1); return d?.anchor?.picture?.elementKind === 'video' ? d : null; }, { label: 'video draft' });
    assert.ok(draft3.anchor.picture.videoTime > 0.3, `video timestamp recorded (${draft3.anchor.picture.videoTime})`);
    await askInDraft(page, 'video-wrap', '[ECHO_BLOCKS] what moves here?');
    await waitUntil(() => lesson.doubts.length === 3 && lesson.doubts[2].turns[0]?.st === 'done', { label: 'video doubt answered' });
    const echo = JSON.parse(lesson.doubts[2].turns[0].a.slice(lesson.doubts[2].turns[0].a.indexOf('{')));
    assert.equal(echo.blocks[echo.blocks.length - 2].type, 'image');
    assert.match(echo.blocks[echo.blocks.length - 1].text, /Video timestamp: 0:\d\d\.\d/);
    assert.match(echo.blocks[echo.blocks.length - 1].text, /@pic-3/);

    // --- 4. Reopen: regions redraw over each element and the cards open beneath them ---
    await h.reload();
    await waitUntil(async () => (await regionBoxes(page)).length === 3, { label: 'three regions redrawn after reload' });
    await page.evaluate(() => document.getElementById('chart').scrollIntoView({ block: 'center' }));
    await new Promise((r) => setTimeout(r, 120));
    const chartNow = await rectOf(page, '#chart');
    const snipBox = (await regionBoxes(page)).find((b) => b.id === d2.id);
    assert.ok(snipBox, 'snip region redrawn');
    assert.ok(Math.abs(snipBox.x - (chartNow.x + 205)) < 1.5 && Math.abs(snipBox.y - (chartNow.y + 40)) < 1.5, 'snip region at the saved offset');
    assert.ok(Math.abs(snipBox.w - 50) < 1.5 && Math.abs(snipBox.h - 90) < 1.5, 'snip region at the saved size');
    const after = await page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].map((s) => s.previousElementSibling?.id).sort());
    assert.deepEqual(after, ['chart-wrap', 'svg-fig', 'video-wrap']);

    // --- 5. Missing element: the canvas disappears -> that Doubt moves to the panel with its saved picture ---
    await page.evaluate(() => window.removeChart());
    await waitUntil(() => panel.evaluate((id) => {
      const card = document.querySelector(`#doubts-section [data-doubt-id="${id}"][data-surface="panel"]`);
      const img = card?.querySelector('img[data-ds-picture="1"]');
      return !!(card?.querySelector('[data-fallback-reason="unmounted"]') && img && img.src.startsWith('data:image/png;base64,') && img.naturalWidth === 100);
    }, d2.id), { label: 'panel fallback shows the saved picture' });
    assert.equal(await panel.evaluate((id) => document.querySelector(`#doubts-section [data-doubt-id="${id}"]`)?.dataset.surface, d1.id), 'inline', 'other pictures stay inline');
    assert.ok(!(await regionBoxes(page)).some((b) => b.id === d2.id), 'no region for the missing element');
    const slotsLeft = await page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].map((s) => s.previousElementSibling?.id).sort());
    assert.deepEqual(slotsLeft, ['svg-fig', 'video-wrap']);

    // --- 6. Rename from the panel's picture list; the handle stays @pic-1 ---
    await panel.click('[data-picture-list="1"] [data-picture-handle="@pic-1"] [data-action="picture-rename"]');
    const input = panel.locator('[data-picture-list="1"] [data-action="picture-rename-input"]');
    await input.fill('Encoder sketch');
    await input.press('Enter');
    await waitUntil(() => lesson.library.find((e) => e.handle === '@pic-1')?.title === 'Encoder sketch', { label: 'renamed in cache' });
    await waitUntil(async () => (await regionBoxes(page)).some((b) => b.label === '@pic-1 · Encoder sketch'), { label: 'region label renamed' });
    const disk = JSON.parse(fs.readFileSync(path.join(h.dataDir, lesson.id, 'lesson.json'), 'utf8'));
    assert.equal(disk.library.find((e) => e.handle === '@pic-1').title, 'Encoder sketch');
    assert.deepEqual(fs.readdirSync(path.join(h.dataDir, lesson.id, 'pictures')).sort(), ['pic-1.png', 'pic-2.png', 'pic-3.png']);
    assert.ok(!fs.readFileSync(path.join(h.dataDir, lesson.id, 'lesson.json'), 'utf8').includes('data:image/png'));

    // Page content scripts cannot read or rename saved pictures.
    const forged = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'ds.picture.rename', lessonId: 'x', handle: '@pic-1', title: 'pwned' }));
    assert.equal(forged.rejected, true);

    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});
