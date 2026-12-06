import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import http from 'node:http';
import { EXT_DIR } from './lib.mjs';

function readerModule() {
  const sandbox = { URL, Uint8Array, TextEncoder, TextDecoder, btoa, atob, fetch, console };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(`${EXT_DIR}/gdocs.js`, 'utf8'), sandbox);
  return sandbox.DSReader;
}

test('authenticated PDF exports follow redirects and reject login HTML; local PDFs explain file permission', async () => {
  const reader = readerModule();
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url.startsWith('/document/d/fixture/export')) {
      res.writeHead(302, { Location: '/export-host/signed.pdf' }).end();
    } else res.writeHead(200, { 'Content-Type': 'application/pdf' }).end('%PDF-1.7\nfixture');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const result = await reader.fetchSource('https://docs.google.com/document/d/fixture/edit', 'pdf', {
      fetch: (url, options) => {
        assert.equal(options.credentials, 'include');
        assert.equal(options.redirect, 'follow');
        return fetch(url.replace('https://docs.google.com', base), options);
      },
    });
    assert.equal(atob(result.data), '%PDF-1.7\nfixture');
    assert.deepEqual(seen, ['/document/d/fixture/export?format=pdf', '/export-host/signed.pdf']);
    await assert.rejects(reader.fetchSource('file:///tmp/lesson.pdf', 'pdf', {
      fileAccess: async () => false,
    }), /Allow access to file URLs/);
    await assert.rejects(reader.fetchSource('https://docs.google.com/document/d/fixture/edit', 'pdf', {
      fetch: async () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    }), /Sign in/);
  } finally { await new Promise(r => server.close(r)); }
});

import os from 'node:os';
import path from 'node:path';
import { loadPlaywrightCore, findHeadlessChromium, spawnHelperPort, waitUntil } from './lib.mjs';

function fixturePdf(revision = 1) {
  return Buffer.from(fs.readFileSync(new URL('./fixtures/sentences.pdf', import.meta.url), 'utf8').replace('revision 1', `revision ${revision}`));
}

async function readerHarness() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-pdf-reader-'));
  const reader = readerModule();
  let revision = 1;
  const requests = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.includes('/export')) {
      requests.push(req.url);
      if (u.pathname.endsWith('/export')) return res.writeHead(302, { Location: `/export-host/${u.searchParams.get('format')}` }).end();
      if (u.pathname.endsWith('/pdf')) return res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(fixturePdf(revision));
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<html><head><style>body{display:none}</style></head><body><p>First sentence explains attention. Second sentence is revision ${revision}.</p><script>window.exportAttack=true</script><img src=x onerror="window.exportAttack=true"><iframe src="https://evil.invalid"></iframe></body></html>`);
    }
    if (u.pathname === '/embedded.pdf') return res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(fs.readFileSync(new URL('./fixtures/embedded-font.pdf', import.meta.url)));
    if (u.pathname === '/fixture.pdf') return res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(fixturePdf());
    const file = path.join(EXT_DIR, u.pathname);
    if (!file.startsWith(EXT_DIR + '/') || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const sandbox = { console, URL, TextEncoder, crypto, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  for (const file of ['source-url.js', 'coordinator.js']) vm.runInNewContext(fs.readFileSync(`${EXT_DIR}/${file}`, 'utf8'), sandbox);
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const ports = [];
  const coordinator = sandbox.DSCoordinator.createCoordinator({
    sourceUrl: sandbox.DSSourceUrl,
    connectNative: () => { const port = spawnHelperPort({ dataDir }); ports.push(port); return port; },
    getLastError: () => '', isPanelSender: () => false, getActiveTabId: () => 1,
    sendToTab: (_id, msg) => { page.evaluate(m => globalThis.__deliver?.(m), msg).catch(() => {}); },
    sendToPanels: () => {}, loadSettings: async () => null, saveSettings: async () => {},
  });
  await coordinator.init();
  await page.exposeBinding('__send', async (_context, msg) => {
    const source = new URL(page.url()).searchParams.get('source');
    if (msg.type === 'reader.fetch') return { ok: true, asset: await reader.fetchSource(source, msg.format, {
      fetch: (url, opts) => fetch(url.replace('https://docs.google.com', base), opts), fileAccess: async () => false,
    }) };
    return coordinator.handleMessage({ ...msg, source: { url: source, title: 'Fixture Source' } }, {
      tab: { id: 1, url: source, title: 'Fixture Source', windowId: 1 }, frameId: 0, reader: true,
    });
  });
  await page.addInitScript(() => {
    const listeners = [];
    globalThis.__deliver = msg => listeners.forEach(fn => fn(msg, {}, () => {}));
    globalThis.chrome = {
      runtime: { sendMessage: msg => globalThis.__send(msg), getURL: file => `${location.origin}/${file}`,
        onMessage: { addListener: fn => listeners.push(fn) } },
      tabs: { getCurrent: async () => ({ id: 1 }) },
    };
  });
  return { page, base, dataDir, errors, requests, revision: n => { revision = n; },
    async open(source, mode = 'pdf') {
      await page.goto(`${base}/pdf-viewer.html?source=${encodeURIComponent(source)}&mode=${mode}`);
      await page.getByRole('status').filter({ hasText: 'Saved Source' }).waitFor();
    },
    lessons() { return fs.readdirSync(dataDir).filter(f => fs.existsSync(path.join(dataDir, f, 'lesson.json'))).map(f => ({ dir: path.join(dataDir, f), lesson: JSON.parse(fs.readFileSync(path.join(dataDir, f, 'lesson.json'))) })); },
    async close() { for (const p of ports) p.disconnect(); await browser.close(); await new Promise(r => server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

async function askAtText(page, text, question) {
  const point = await page.locator('main').evaluate((el, text) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.data.indexOf(text);
      if (i < 0) continue;
      const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + 5);
      const b = range.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
  }, text);
  assert.ok(point);
  await page.keyboard.down('Alt');
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up('Alt');
  const draft = page.locator('doubt-stack-slot textarea').first();
  await draft.fill(question);
  await draft.press('Enter');
  await waitUntil(() => page.locator('doubt-stack-slot').first().evaluate(e => e.shadowRoot.textContent.includes('Takeaway:') && ![...e.shadowRoot.querySelectorAll('button')].some(b => b.textContent === 'Stop')), { label: 'saved Doubt answer' });
}

test('PDF text layer anchors sentences and reopens its saved Source and Doubts offline', async () => {
  const h = await readerHarness();
  try {
    const source = `${h.base}/fixture.pdf`;
    await h.open(source);
    assert.equal(await h.page.locator('main canvas').count(), 1);
    await askAtText(h.page, 'attention', 'Explain attention.');
    assert.equal(h.lessons()[0].lesson.doubts[0].anchor.quote, 'First sentence explains attention.');
    await h.open(source);
    await h.page.locator('doubt-stack-slot [data-ds-answer="1"]').first().waitFor();
    assert.equal(h.lessons().length, 1);
    assert.equal(await h.page.evaluate(() => CSS.highlights.has('doubtstack-active')), true);
    await h.page.locator('.textLayer').evaluate(layer => {
      const nodes = [];
      const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) nodes.push(n);
      const range = document.createRange();
      range.setStart(nodes[0], 0); range.setEnd(nodes.at(-1), nodes.at(-1).length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
    await h.page.keyboard.press('Alt+Shift+D');
    const selected = h.page.locator('doubt-stack-slot textarea').first();
    await selected.fill('Explain the selected sentences.');
    await selected.press('Enter');
    await waitUntil(() => h.lessons()[0].lesson.doubts.length === 2);
    assert.equal(h.lessons()[0].lesson.doubts[1].anchor.kind, 'selection');
    assert.equal(h.lessons()[0].lesson.doubts[1].anchor.quote, 'First sentence explains attention. Second sentence is revision 1.');

    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});

for (const mode of ['pdf', 'html']) test(`Google Docs ${mode} redirects, cleaned reader Anchors, and Reload from Doc preserve bound snapshots`, async () => {
  const h = await readerHarness();
  const source = 'https://docs.google.com/document/d/fixture/edit';
  try {
    await h.open(source, mode);
    await askAtText(h.page, 'attention', `Explain ${mode} attention.`);
    const before = h.lessons()[0];
    const original = before.lesson.doubts[0];
    const oldText = fs.readFileSync(path.join(before.dir, original.snapshotFile), 'utf8');
    const oldAsset = fs.readFileSync(path.join(before.dir, before.lesson.snapshots[0].assetFile));
    if (mode === 'html') {
      assert.equal(await h.page.locator('main script, main iframe, main style, main [onerror]').count(), 0);
      assert.equal(await h.page.evaluate(() => window.exportAttack), undefined);
      assert.ok(!oldAsset.toString().includes('exportAttack'));
    }
    h.revision(2);
    // Ordinary reopen uses the saved copy even though the remote Doc has changed.
    const count = h.requests.length;
    await h.open(source, mode);
    assert.equal(h.requests.length, count);
    assert.ok((await h.page.locator('main').innerText()).includes('revision 1'));
    await h.page.getByRole('button', { name: 'Reload from Doc', exact: true }).click();
    await waitUntil(() => h.page.locator('main').innerText().then(t => t.includes('revision 2')));
    await h.page.getByRole('status').filter({ hasText: 'Saved Source' }).waitFor();
    await askAtText(h.page, 'revision', 'Explain this revision.');
    const after = h.lessons()[0];
    assert.equal(h.lessons().length, 1);
    assert.equal(after.lesson.snapshots.length, 2);
    assert.equal(after.lesson.doubts[0].snapshotFile, original.snapshotFile);
    assert.notEqual(after.lesson.doubts[1].snapshotFile, original.snapshotFile);
    assert.equal(fs.readFileSync(path.join(after.dir, original.snapshotFile), 'utf8'), oldText);
    assert.deepEqual(fs.readFileSync(path.join(after.dir, before.lesson.snapshots[0].assetFile)), oldAsset);
    assert.ok(h.requests.some(u => u === `/document/d/fixture/export?format=${mode}`));
    assert.ok(h.requests.some(u => u === `/export-host/${mode}`));
    // A Doc can be edited back to exactly an earlier saved version.
    h.revision(1);
    await h.page.getByRole('button', { name: 'Reload from Doc', exact: true }).click();
    await waitUntil(() => h.page.locator('main').innerText().then(t => t.includes('revision 1')), { label: 'reverted Doc snapshot' });
    await h.open(source, mode);
    assert.ok((await h.page.locator('main').innerText()).includes('revision 1'));
    assert.equal(h.lessons()[0].lesson.snapshots.length, 2);

    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});


test('embedded PDF fonts keep selection geometry aligned with the drawn page', async () => {
  const h = await readerHarness();
  try {
    await h.open(`${h.base}/embedded.pdf`);
    const width = await h.page.locator('.textLayer').evaluate(async layer => {
      await document.fonts.ready;
      const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.data.startsWith('WWWWWWWWWW')) continue;
        const range = document.createRange(); range.setStart(n, 0); range.setEnd(n, n.length);
        return range.getBoundingClientRect().width;
      }
    });
    // The selectable run must match the independently measured PDF line width.
    assert.ok(Math.abs(width - 767.891845703125) < 1, `Expected aligned text run, measured ${width}px`);
    assert.ok(await h.page.evaluate(() => [...document.fonts].some(font => font.status === 'loaded')), 'Keep embedded font resources loaded while their PDF is displayed');
    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});
