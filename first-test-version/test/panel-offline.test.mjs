// Offline browser tests for the real panel.html + panel.js + sentence.js + source-url.js UI
// wired to real doubtstack-helper.mjs OS processes and fake-claude.mjs (no subscription or
// personal Chrome profile required).
// Run with: node --test first-test-version/test/panel-offline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createStore } from '../helper/store.mjs';
import { NATIVE_MAX_BYTES, frameJson } from '../helper/native-framing.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(HERE, '../extension');
const HELPER_PATH = path.resolve(HERE, '../helper/doubtstack-helper.mjs');
const FAKE_CLAUDE = path.resolve(HERE, './fake-claude.mjs');

async function loadPlaywright() {
  const candidates = [
    path.resolve(HERE, 'node_modules/playwright-core/index.mjs'),
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return import(pathToFileURL(c).href);
  }
  return import('playwright-core');
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function startStaticServer(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'panel.html';
      const file = path.resolve(dir, clean);
      if (!file.startsWith(dir) || !fs.existsSync(file)) {
        res.writeHead(404); res.end('Not found'); return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Create a browser panel harness backed by a real doubtstack-helper.mjs OS process.
async function openPanelHarness(browser, baseUrl, tmpDir, { windowId = 1, initialTabs } = {}) {
  const dataDir = path.join(tmpDir, 'data');
  const root = path.join(tmpDir, 'DoubtStack');
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.mkdir(root, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  await fsp.writeFile(configPath, JSON.stringify({
    claudePath: FAKE_CLAUDE,
    claudeVersion: '2.1.332-fake',
    nodePath: process.execPath,
    root,
  }));

  const context = await browser.newContext({ viewport: { width: 420, height: 860 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  const ports = new Map(); // portId -> { child, closed }
  let nextPortId = 0;
  let delays = {}; // message type -> ms delay before forwarding to helper
  let maxHostFrameBytes = 0;
  const hostSentLog = [];

  await page.exposeFunction('__bridgeConnect', (portId) => {
    const child = spawn(process.execPath, [HELPER_PATH], {
      env: { ...process.env, DOUBTSTACK_CONFIG: configPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const rec = { child, closed: false };
    ports.set(portId, rec);
    let buf = Buffer.alloc(0);

    child.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (len > NATIVE_MAX_BYTES) {
          throw new Error(`Helper emitted frame exceeding 1 MB: ${len}`);
        }
        if (buf.length < 4 + len) break;
        maxHostFrameBytes = Math.max(maxHostFrameBytes, len);
        const raw = buf.subarray(4, 4 + len).toString('utf8');
        buf = buf.subarray(4 + len);
        const obj = JSON.parse(raw);
        page.evaluate(([pid, m]) => window.__onNativeMessage(pid, m), [portId, obj]).catch(() => {});
      }
    });
    child.on('exit', () => {
      if (rec.closed) return;
      rec.closed = true;
      ports.delete(portId);
      page.evaluate(([pid]) => window.__onNativeDisconnect(pid, 'Helper exited.'), [portId]).catch(() => {});
    });
    return true;
  });

  await page.exposeFunction('__bridgePost', async (portId, msg) => {
    const rec = ports.get(portId);
    if (!rec || rec.closed) return;
    hostSentLog.push(msg);
    const d = delays[msg.type] || 0;
    if (d > 0) await new Promise((r) => setTimeout(r, d));
    if (!rec.closed && rec.child.stdin.writable) {
      rec.child.stdin.write(frameJson(JSON.stringify(msg)));
    }
  });

  await page.exposeFunction('__bridgeDisconnect', (portId) => {
    const rec = ports.get(portId);
    if (!rec) return;
    rec.closed = true;
    ports.delete(portId);
    try { rec.child.stdin.end(); } catch {}
  });

  const tabsSeed = initialTabs || [
    { id: 101, windowId, active: true, url: 'https://example.com/article-a', title: 'Article A' },
  ];

  await page.addInitScript(({ winId, tabs }) => {
    let portSeq = 0;
    const portObjs = new Map();
    const msgListeners = [];
    const tabActivatedListeners = [];
    const tabUpdatedListeners = [];
    const tabRemovedListeners = [];
    const sessionStore = {};
    const localStore = {};
    const sentToTab = [];
    let markResponder = () => ({ ok: true, missing: [] });

    window.__sim = {
      tabs: tabs.map((t) => ({ ...t })),
      sentToTab,
      setMarkResponder(fn) { markResponder = fn; },
      activeTab() { return this.tabs.find((t) => t.active) || this.tabs[0]; },
      switchToTab(tabId) {
        for (const t of this.tabs) t.active = t.id === tabId;
        for (const fn of tabActivatedListeners) fn({ tabId, windowId: winId });
      },
      navigateTab(tabId, url, title) {
        const t = this.tabs.find((x) => x.id === tabId);
        if (!t) return;
        t.url = url;
        if (title !== undefined) t.title = title;
        for (const fn of tabUpdatedListeners) fn(tabId, { url, title: t.title }, { ...t });
      },
      addTab(tab) {
        this.tabs.push({ windowId: winId, active: false, ...tab });
      },
      emitCapture(capture) {
        const full = { id: crypto.randomUUID(), windowId: winId, at: Date.now(), ...capture };
        for (const fn of msgListeners) fn({ type: 'capture', capture: full }, {});
      },
      emitContentMsg(tabId, msg) {
        for (const fn of msgListeners) fn(msg, { tab: { id: tabId } });
      },
    };

    window.__onNativeMessage = (pid, msg) => {
      const p = portObjs.get(pid);
      if (!p) return;
      for (const fn of [...p._msg]) fn(msg);
    };
    window.__onNativeDisconnect = (pid, errMsg) => {
      const p = portObjs.get(pid);
      if (!p) return;
      portObjs.delete(pid);
      chrome.runtime.lastError = { message: errMsg };
      for (const fn of [...p._disc]) fn();
      chrome.runtime.lastError = null;
    };

    window.chrome = {
      windows: {
        async getCurrent() { return { id: winId }; },
      },
      tabs: {
        async query(q) {
          return window.__sim.tabs.filter((t) => (q.active == null || t.active === q.active) && (q.windowId == null || t.windowId === q.windowId)).map((t) => ({ ...t }));
        },
        async get(id) {
          const t = window.__sim.tabs.find((x) => x.id === id);
          if (!t) throw new Error('No tab');
          return { ...t };
        },
        async sendMessage(tabId, msg) {
          sentToTab.push({ tabId, msg });
          return markResponder(tabId, msg);
        },
        async create({ url }) {
          const id = Math.max(...window.__sim.tabs.map((t) => t.id)) + 1;
          window.__sim.addTab({ id, url, title: url });
          window.__sim.switchToTab(id);
        },
        onActivated: { addListener: (fn) => tabActivatedListeners.push(fn) },
        onUpdated: { addListener: (fn) => tabUpdatedListeners.push(fn) },
        onRemoved: { addListener: (fn) => tabRemovedListeners.push(fn) },
      },
      runtime: {
        lastError: null,
        connectNative() {
          const pid = ++portSeq;
          const p = {
            _msg: [], _disc: [],
            onMessage: { addListener: (fn) => p._msg.push(fn) },
            onDisconnect: { addListener: (fn) => p._disc.push(fn) },
            postMessage: (m) => { window.__bridgePost(pid, m); },
            disconnect: () => { portObjs.delete(pid); window.__bridgeDisconnect(pid); },
          };
          portObjs.set(pid, p);
          window.__bridgeConnect(pid);
          return p;
        },
        onMessage: { addListener: (fn) => msgListeners.push(fn) },
      },
      storage: {
        local: {
          async get(k) { return { [k]: localStore[k] }; },
          async set(obj) { Object.assign(localStore, obj); },
        },
        session: {
          async get(k) { return { [k]: sessionStore[k] }; },
          async set(obj) { Object.assign(sessionStore, obj); },
          async remove(k) { delete sessionStore[k]; },
        },
      },
      commands: {
        async getAll() { return [{ name: 'ask-selection', shortcut: 'Alt+Shift+D' }]; },
      },
    };
  }, { winId: windowId, tabs: tabsSeed });

  await page.goto(`${baseUrl}/panel.html`);
  await page.waitForFunction(() => /Helper ready/.test(document.querySelector('#helperStatus')?.textContent || ''), null, { timeout: 8000 });

  async function killAllHelperPorts(graceful = false) {
    for (const [pid, rec] of [...ports.entries()]) {
      const exited = new Promise((r) => rec.child.once('exit', r));
      if (graceful) {
        try { rec.child.stdin.end(); } catch {}
      } else {
        rec.child.kill('SIGKILL');
      }
      await exited;
    }
  }

  async function reloadPanel() {
    // Gracefully close current helper port (mimicking Chrome closing native port on panel close/reload).
    for (const [, rec] of [...ports.entries()]) {
      const exited = new Promise((r) => rec.child.once('exit', r));
      rec.closed = true;
      try { rec.child.stdin.end(); } catch {}
      await exited;
    }
    ports.clear();
    await page.reload();
    await page.waitForFunction(() => /Helper ready/.test(document.querySelector('#helperStatus')?.textContent || ''), null, { timeout: 8000 });
  }

  async function close() {
    for (const [, rec] of [...ports.entries()]) {
      const exited = new Promise((r) => rec.child.once('exit', r));
      rec.closed = true;
      try { rec.child.stdin.end(); } catch {}
      await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
    }
    ports.clear();
    await context.close();
  }

  return {
    page, root, pageErrors, hostSentLog,
    setDelays: (d) => { delays = d; },
    maxHostFrameBytes: () => maxHostFrameBytes,
    killAllHelperPorts,
    reloadPanel,
    close,
  };
}

let browser;
let serverInfo;

test.before(async () => {
  const pw = await loadPlaywright();
  const executablePath = findChromeExecutable();
  browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  serverInfo = await startStaticServer(EXT_DIR);
});

test.after(async () => {
  await browser?.close();
  serverInfo?.server?.close();
});

test('milestone: ask a doubt and nested doubt, switch tabs, reopen both with passages and answers', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-m1-'));
  const h = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    initialTabs: [
      { id: 1, windowId: 1, active: true, url: 'https://example.com/hashes', title: 'Hash Maps' },
      { id: 2, windowId: 1, active: false, url: 'https://example.com/other', title: 'Other Page' },
    ],
  });
  try {
    // Capture a sentence on Tab 1 and ask doubt 1.
    await h.page.evaluate(() => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: 'https://example.com/hashes', title: 'Hash Maps' },
        anchor: { quote: 'Chaining keeps a small list in each bucket.', prefix: '', paragraph: 'Chaining keeps a small list in each bucket. Collisions share one bucket.', after: '' },
        pageText: 'Hash Maps full text v1.',
      });
    });
    await h.page.waitForSelector('#draftSlot textarea');
    await h.page.fill('#draftSlot textarea', 'Why a list?');
    await h.page.press('#draftSlot textarea', 'Enter');
    await h.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'done', null, { timeout: 8000 });

    // Alt+click inside doubt 1's answer to open nested doubt 1.1.
    const pt = await h.page.evaluate(() => {
      const a = document.querySelector('.doubt[data-id="d1"] .turn .a');
      const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode()) && !n.data.includes('second sentence')) {}
      const idx = n.data.indexOf('second sentence');
      const r = document.createRange();
      r.setStart(n, idx);
      r.setEnd(n, idx + 6);
      const b = r.getBoundingClientRect();
      return { x: b.left + 2, y: b.top + b.height / 2 };
    });
    await h.page.keyboard.down('Alt');
    await h.page.mouse.click(pt.x, pt.y);
    await h.page.keyboard.up('Alt');

    await h.page.waitForSelector('.draftslot textarea');
    assert.equal(await h.page.textContent('.draftslot .label'), '1.1');
    await h.page.fill('.draftslot textarea', 'Explain nested part.');
    await h.page.press('.draftslot textarea', 'Enter');
    await h.page.waitForFunction(() => window.__ds.lesson?.doubts[1]?.turns[0]?.st === 'done', null, { timeout: 8000 });

    // Switch away to Tab 2, reload panel, then switch back to Tab 1.
    await h.page.evaluate(() => window.__sim.switchToTab(2));
    await h.page.waitForFunction(() => document.querySelectorAll('.doubt').length === 0);
    await h.reloadPanel();
    await h.page.evaluate(() => window.__sim.switchToTab(1));
    await h.page.waitForFunction(() => document.querySelectorAll('.doubt').length === 2);

    const summary = await h.page.evaluate(() => ({
      labels: [...document.querySelectorAll('.doubt > .dhead .label')].map((x) => x.textContent),
      quotes: [...document.querySelectorAll('.doubt > .dhead .quote')].map((x) => x.textContent),
      answers: [...document.querySelectorAll('.doubt .turn .a')].map((x) => x.textContent),
    }));
    assert.deepEqual(summary.labels, ['1', '1.1']);
    assert.equal(summary.quotes[0], 'Chaining keeps a small list in each bucket.');
    assert.ok(summary.quotes[1].includes('second sentence'));
    assert.ok(summary.answers[0].includes('Why a list?'));
    assert.ok(summary.answers[1].includes('Explain nested part.'));
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('delayed save + tab switch cannot misroute a request, answer, or approval to another Lesson or null', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-delay-'));
  const store = createStore(path.join(tmp, 'DoubtStack'));
  const urlA = 'https://example.com/lesson-a';
  const urlB = 'https://example.com/lesson-b';
  const idA = store.newId({ url: urlA, title: 'Lesson A' });
  const idB = store.newId({ url: urlB, title: 'Lesson B' });
  await store.save({
    v: 1, id: idA, title: 'Lesson A', source: { url: urlA, title: 'Lesson A' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-a1', parent: null, seq: 1, anchor: { quote: 'Quote A.' }, turns: [{ id: 't-a1', attempt: 1, q: 'Init A', a: 'Init answer A.', st: 'done' }] }],
  });
  await store.save({
    v: 1, id: idB, title: 'Lesson B', source: { url: urlB, title: 'Lesson B' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-b1', parent: null, seq: 1, anchor: { quote: 'Quote B.' }, turns: [{ id: 't-b1', attempt: 1, q: 'Init B', a: 'Init answer B.', st: 'done' }] }],
  });

  const h = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    initialTabs: [
      { id: 1, windowId: 1, active: true, url: urlA, title: 'Lesson A' },
      { id: 2, windowId: 1, active: false, url: urlB, title: 'Lesson B' },
      { id: 3, windowId: 1, active: false, url: 'https://example.com/empty-c', title: 'Empty C' },
    ],
  });
  try {
    await h.page.waitForFunction(() => window.__ds.lesson?.title === 'Lesson A');

    // Delay lesson.save by 300ms so switching tabs happens BEFORE post('ask') runs!
    h.setDelays({ 'lesson.save': 300 });
    await h.page.fill('.doubt[data-id="d1"] .followup textarea', 'Follow-up meant for A');
    await h.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');

    // Immediately switch to Tab 3 (where state.lesson === null) and then to Tab 2 (Lesson B, which also has d1!).
    await h.page.evaluate(() => window.__sim.switchToTab(3));
    await new Promise((r) => setTimeout(r, 80));
    await h.page.evaluate(() => window.__sim.switchToTab(2));
    await h.page.waitForFunction(() => window.__ds.lesson?.title === 'Lesson B');

    // Wait for Lesson A's follow-up to finish in the background.
    await h.page.waitForFunction(() => {
      // Switch back once we know Lesson B is untouched; check via store/DOM after a moment.
      return true;
    });
    await new Promise((r) => setTimeout(r, 900));

    // Lesson B must STILL have only 1 turn!
    assert.equal(await h.page.evaluate(() => window.__ds.lesson.doubts[0].turns.length), 1);

    // Switch back to Tab 1 (Lesson A): its follow-up answer landed in Lesson A!
    h.setDelays({});
    await h.page.evaluate(() => window.__sim.switchToTab(1));
    await h.page.waitForFunction(() => window.__ds.lesson?.title === 'Lesson A' && window.__ds.lesson.doubts[0].turns[1]?.st === 'done', null, { timeout: 8000 });
    const ansA = await h.page.evaluate(() => window.__ds.lesson.doubts[0].turns[1].a);
    assert.ok(ansA.includes('Follow-up meant for A'), ansA);

    // Now test permission approval across a tab switch: ask [PERM:...] on A, switch to B, return to A and approve.
    await h.page.fill('.doubt[data-id="d1"] .followup textarea', '[PERM:https://example.com/only-a]');
    await h.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');
    await h.page.evaluate(() => window.__sim.switchToTab(2));
    await new Promise((r) => setTimeout(r, 300));
    // Permission card must NOT show on Lesson B.
    assert.equal(await h.page.locator('.perm').count(), 0);
    // Return to Lesson A: permission card is waiting and routes reply to Lesson A.
    await h.page.evaluate(() => window.__sim.switchToTab(1));
    await h.page.waitForSelector('.perm .allow');
    await h.page.click('.perm .allow');
    await h.page.waitForFunction(() => window.__ds.lesson.doubts[0].turns[2]?.st === 'done', null, { timeout: 8000 });
    const permAns = await h.page.evaluate(() => window.__ds.lesson.doubts[0].turns[2].a);
    assert.ok(permAns.includes('Allowed fetch of https://example.com/only-a'), permAns);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('double-submitting Follow-up via Enter and double-submitting first doubt leave state intact', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-dbl-'));
  const h = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    initialTabs: [{ id: 1, windowId: 1, active: true, url: 'https://example.com/dbl', title: 'Double Submit' }],
  });
  try {
    // 1) Double-submit first doubt on a brand-new page while lesson.newId is delayed.
    h.setDelays({ 'lesson.newId': 250 });
    await h.page.evaluate(() => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: 'https://example.com/dbl', title: 'Double Submit' },
        anchor: { quote: 'First sentence on new page.', prefix: '', paragraph: 'First sentence on new page.', after: '' },
        pageText: 'Page text.',
      });
    });
    await h.page.waitForSelector('#draftSlot textarea');
    await h.page.fill('#draftSlot textarea', 'First ask');
    await h.page.press('#draftSlot textarea', 'Enter');
    await h.page.press('#draftSlot textarea', 'Enter');
    await h.page.click('#draftSlot button[type="submit"]', { force: true }).catch(() => {});

    h.setDelays({});
    await h.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'done', null, { timeout: 8000 });
    assert.equal(await h.page.evaluate(() => window.__ds.lesson.doubts.length), 1);

    // 2) Press Enter in Follow-up while a slow Follow-up is streaming.
    await h.page.fill('.doubt[data-id="d1"] .followup textarea', 'Slow follow-up [SLOW:180]');
    await h.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');
    await h.page.waitForFunction(() => window.__ds.lesson.doubts[0].turns[1]?.st === 'streaming', null, { timeout: 5000 });

    // Try hijacking via Enter key twice while streaming!
    await h.page.fill('.doubt[data-id="d1"] .followup textarea', 'Hijack question');
    await h.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');
    await h.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');

    await h.page.waitForFunction(() => window.__ds.lesson.doubts[0].turns[1]?.st === 'done', null, { timeout: 8000 });
    const turns = await h.page.evaluate(() => window.__ds.lesson.doubts[0].turns.map((t) => ({ q: t.q, a: t.a, st: t.st })));
    assert.equal(turns.length, 2, 'Double Enter must not add a 3rd turn while streaming');
    assert.equal(turns[1].q, 'Slow follow-up [SLOW:180]');
    assert.ok(turns[1].a.includes('Slow follow-up'));
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('same-tab navigation clears draft, ordinary #section keeps Lesson, hash-routed SPAs stay separate', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-nav-'));
  const h = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    initialTabs: [{ id: 1, windowId: 1, active: true, url: 'https://example.com/guide', title: 'Guide' }],
  });
  try {
    // Capture a draft on /guide.
    await h.page.evaluate(() => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: 'https://example.com/guide', title: 'Guide' },
        anchor: { quote: 'Guide intro sentence.', prefix: '', paragraph: 'Guide intro sentence.', after: '' },
        pageText: 'Guide text',
      });
    });
    await h.page.waitForSelector('#draftSlot .draft');

    // Ordinary section link (#section-2) keeps the same Source and draft!
    await h.page.evaluate(() => window.__sim.navigateTab(1, 'https://example.com/guide#section-2', 'Guide'));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await h.page.locator('#draftSlot .draft').count(), 1);

    // Same-tab navigation to a different page clears the previous page's draft!
    await h.page.evaluate(() => window.__sim.navigateTab(1, 'https://example.com/other-page', 'Other Page'));
    await h.page.waitForFunction(() => !document.querySelector('#draftSlot .draft'));
    assert.equal(await h.page.evaluate(() => window.__ds.draft), null);

    // Hash-routed SPA: #/route-1 and #/route-2 get separate Lessons!
    await h.page.evaluate(() => window.__sim.navigateTab(1, 'https://spa.example.com/#/route-1', 'Route 1'));
    await h.page.evaluate(() => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: 'https://spa.example.com/#/route-1', title: 'Route 1' },
        anchor: { quote: 'Route 1 quote.', prefix: '', paragraph: 'Route 1 quote.', after: '' },
        pageText: 'Route 1 content',
      });
    });
    await h.page.waitForSelector('#draftSlot textarea');
    await h.page.fill('#draftSlot textarea', 'Question on route 1');
    await h.page.press('#draftSlot textarea', 'Enter');
    await h.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'done', null, { timeout: 8000 });
    const idRoute1 = await h.page.evaluate(() => window.__ds.lesson.id);

    await h.page.evaluate(() => window.__sim.navigateTab(1, 'https://spa.example.com/#/route-2', 'Route 2'));
    await h.page.waitForFunction(() => window.__ds.lesson === null);
    await h.page.evaluate(() => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: 'https://spa.example.com/#/route-2', title: 'Route 2' },
        anchor: { quote: 'Route 2 quote.', prefix: '', paragraph: 'Route 2 quote.', after: '' },
        pageText: 'Route 2 content',
      });
    });
    await h.page.waitForSelector('#draftSlot textarea');
    await h.page.fill('#draftSlot textarea', 'Question on route 2');
    await h.page.press('#draftSlot textarea', 'Enter');
    await h.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'done', null, { timeout: 8000 });
    const idRoute2 = await h.page.evaluate(() => window.__ds.lesson.id);
    assert.notEqual(idRoute1, idRoute2);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('corrupt lesson.json shows error banner, blocks overwrite; >1 MB lesson reopens intact', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-corrupt-'));
  const store = createStore(path.join(tmp, 'DoubtStack'));

  // 1) Corrupt lesson.json without backup.
  const corruptUrl = 'https://example.com/corrupt-page';
  const corruptId = store.newId({ url: corruptUrl, title: 'Corrupt Page' });
  const corruptDir = path.join(tmp, 'DoubtStack', corruptId);
  await fsp.mkdir(corruptDir, { recursive: true });
  await fsp.writeFile(path.join(corruptDir, 'lesson.json'), '{not valid json', 'utf8');

  // 2) > 1.3 MB Lesson.
  const hugeUrl = 'https://example.com/huge-page';
  const hugeId = store.newId({ url: hugeUrl, title: 'Huge Page' });
  const bigText = 'Large answer payload — ' + 'z'.repeat(230_000);
  await store.save({
    v: 1, id: hugeId, title: 'Huge Page', source: { url: hugeUrl, title: 'Huge Page' }, counter: 6,
    doubts: Array.from({ length: 6 }, (_, i) => ({
      id: `d${i + 1}`, uid: `u-h${i + 1}`, parent: null, seq: i + 1,
      anchor: { quote: `Huge quote ${i + 1}.` },
      turns: [{ id: `t-h${i + 1}`, attempt: 1, q: `Huge Q${i + 1}`, a: bigText, st: 'done' }],
    })),
  });

  const h = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    initialTabs: [
      { id: 1, windowId: 1, active: true, url: corruptUrl, title: 'Corrupt Page' },
      { id: 2, windowId: 1, active: false, url: hugeUrl, title: 'Huge Page' },
    ],
  });
  try {
    // Corrupt page must show error banner with Retry load and block asking.
    await h.page.waitForFunction(() => window.__ds.loadError?.code === 'LESSON_CORRUPT', null, { timeout: 6000 });
    const bannerText = await h.page.textContent('#banner');
    assert.ok(bannerText.includes('Retry load') && bannerText.includes('untouched'), bannerText);

    // Attempt to capture and submit on the corrupt page — must NOT overwrite disk!
    await h.page.evaluate((url) => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url, title: 'Corrupt Page' },
        anchor: { quote: 'Try overwrite.', prefix: '', paragraph: 'Try overwrite.', after: '' },
        pageText: 'Overwrite attempt',
      });
    }, corruptUrl);
    await h.page.waitForSelector('#draftSlot textarea');
    await h.page.fill('#draftSlot textarea', 'Should be blocked');
    await h.page.press('#draftSlot textarea', 'Enter');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await fsp.readFile(path.join(corruptDir, 'lesson.json'), 'utf8'), '{not valid json');

    // Switch to >1 MB Lesson tab: chunked transfer reopens all 6 doubts intact!
    await h.page.evaluate(() => window.__sim.switchToTab(2));
    await h.page.waitForFunction(() => document.querySelectorAll('.doubt').length === 6, null, { timeout: 8000 });
    assert.ok(h.maxHostFrameBytes() < NATIVE_MAX_BYTES);
    assert.equal(await h.page.evaluate(() => window.__ds.lesson.doubts[5].turns[0].a.length), bigText.length);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('losing helper or closing panel mid-stream leaves unfinished Turn recoverable with Retry, and two windows preserve both doubts', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ds-panel-recov-'));
  const url = 'https://example.com/shared-study';

  const h1 = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    windowId: 1,
    initialTabs: [{ id: 1, windowId: 1, active: true, url, title: 'Shared Study' }],
  });
  const h2 = await openPanelHarness(browser, serverInfo.baseUrl, tmp, {
    windowId: 2,
    initialTabs: [{ id: 2, windowId: 2, active: true, url, title: 'Shared Study' }],
  });
  try {
    // 1) Window 1 starts a slow doubt; kill helper mid-stream.
    await h1.page.evaluate((u) => {
      window.__sim.emitCapture({
        tabId: 1,
        source: { url: u, title: 'Shared Study' },
        anchor: { quote: 'Window 1 passage.', prefix: '', paragraph: 'Window 1 passage with context.', after: '' },
        pageText: 'Original page snapshot v1.',
      });
    }, url);
    await h1.page.waitForSelector('#draftSlot textarea');
    await h1.page.fill('#draftSlot textarea', 'Slow recover test [SLOW:250]');
    await h1.page.press('#draftSlot textarea', 'Enter');
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.a?.length > 0, null, { timeout: 6000 });

    // Forcibly kill helper mid-stream!
    await h1.killAllHelperPorts(false);
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'interrupted', null, { timeout: 6000 });
    assert.ok(await h1.page.locator('.turn .retry').isVisible());
    assert.ok((await h1.page.textContent('#banner')).includes('Reconnect'));

    // Reconnect and click Retry — turn recovers in place without duplicating!
    await h1.page.click('#banner button');
    await h1.page.waitForFunction(() => /Helper ready/.test(document.querySelector('#helperStatus')?.textContent || ''), null, { timeout: 8000 });
    await h1.page.click('.turn .retry');
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts[0]?.turns[0]?.st === 'done', null, { timeout: 8000 });
    assert.equal(await h1.page.evaluate(() => window.__ds.lesson.doubts[0].turns.length), 1);

    // 2) Window 2 (separate helper process) adds a second doubt to the same Lesson without wiping Window 1's doubt!
    await h2.page.evaluate((u) => {
      window.__sim.emitCapture({
        tabId: 2,
        source: { url: u, title: 'Shared Study' },
        anchor: { quote: 'Window 2 passage.', prefix: '', paragraph: 'Window 2 passage on regenerated page.', after: '' },
        pageText: 'Regenerated page snapshot v2.',
      });
    }, url);
    await h2.page.waitForSelector('#draftSlot textarea');
    await h2.page.fill('#draftSlot textarea', 'Window 2 question');
    await h2.page.press('#draftSlot textarea', 'Enter');
    await h2.page.waitForFunction(() => {
      const ds = window.__ds.lesson?.doubts || [];
      return ds.length === 2 && ds.every((d) => d.turns[0]?.st === 'done');
    }, null, { timeout: 8000 });

    // Mark doubt 1 as "not on page" (simulating regenerated answer) and verify saved passage context shows.
    await h2.page.evaluate((u) => {
      window.__sim.emitContentMsg(2, { type: 'cs.marksStatus', url: u, missing: ['d1'] });
    }, url);
    await h2.page.waitForFunction(() => !document.querySelector('.doubt[data-id="d1"] .missing')?.hidden);
    assert.equal(await h2.page.evaluate(() => !document.querySelector('.doubt[data-id="d1"] .saved-ctx')?.hidden), true);

    // Capture a screenshot for visual inspection if requested.
    if (process.env.CAPTURE_SCREENSHOT) {
      await fsp.mkdir(path.dirname(process.env.CAPTURE_SCREENSHOT), { recursive: true });
      await h2.page.screenshot({ path: process.env.CAPTURE_SCREENSHOT, fullPage: true });
    }

    // Reload Window 1: both doubts and answers reopen intact with distinct immutable snapshot files!
    await h1.reloadPanel();
    await h1.page.waitForFunction(() => document.querySelectorAll('.doubt').length === 2, null, { timeout: 8000 });
    const finalInfo = await h1.page.evaluate(() => ({
      count: window.__ds.lesson.doubts.length,
      snaps: window.__ds.lesson.doubts.map((d) => d.snapshotFile),
      quotes: window.__ds.lesson.doubts.map((d) => d.anchor.quote),
    }));
    assert.equal(finalInfo.count, 2);
    assert.ok(finalInfo.snaps[0] && finalInfo.snaps[1] && finalInfo.snaps[0] !== finalInfo.snaps[1], JSON.stringify(finalInfo.snaps));
    assert.ok(finalInfo.quotes.includes('Window 1 passage.') && finalInfo.quotes.includes('Window 2 passage.'));

    // 3) Close/reload the panel while a Follow-up is mid-stream: reopened panel shows Interrupted
    // with preserved partial text and working Retry button!
    await h1.page.fill('.doubt[data-id="d1"] .followup textarea', 'Panel close mid-stream [SLOW:300]');
    await h1.page.press('.doubt[data-id="d1"] .followup textarea', 'Enter');
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts.find((d) => d.id === 'd1')?.turns[1]?.a?.length > 0, null, { timeout: 6000 });
    await h1.reloadPanel();
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts.find((d) => d.id === 'd1')?.turns[1]?.st === 'interrupted', null, { timeout: 8000 });
    const partial = await h1.page.evaluate(() => window.__ds.lesson.doubts.find((d) => d.id === 'd1').turns[1].a);
    assert.ok(partial.includes('Fake answer'), `expected preserved partial text after panel close, got: ${partial}`);
    await h1.page.click('.doubt[data-id="d1"] .turn .retry');
    await h1.page.waitForFunction(() => window.__ds.lesson?.doubts.find((d) => d.id === 'd1')?.turns[1]?.st === 'done', null, { timeout: 8000 });

    assert.deepEqual(h1.pageErrors, []);
    assert.deepEqual(h2.pageErrors, []);
  } finally {
    await h1.close();
    await h2.close();
  }
});
