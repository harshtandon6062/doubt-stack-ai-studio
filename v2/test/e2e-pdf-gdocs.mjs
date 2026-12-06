// Real Google Chrome + unpacked extension + native host. Uses a disposable profile.
// Optional DS_PDF_LIVE_DOC points at a Doc accessible from DS_PDF_CHROME_PROFILE.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXT_DIR, FAKE_CLAUDE, loadPlaywrightCore, waitUntil } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-pdf-chrome-'));
const profile = process.env.DS_PDF_CHROME_PROFILE || path.join(tmp, 'profile');
const id = 'hjldkmglnhlbpblgfmcfpeaebjpcdooi';
const hostManifest = path.join(profile, 'NativeMessagingHosts/com.doubtstack.helper.json');
const previousHost = fs.existsSync(hostManifest) ? fs.readFileSync(hostManifest) : null;
const fixture = fs.readFileSync(path.join(here, 'fixtures/sentences.pdf'));
let revision = 1;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.endsWith('/export')) return res.writeHead(302, { Location: `/export-host/${u.searchParams.get('format')}` }).end();
  if (u.pathname === '/export-host/html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<p>First sentence explains attention. Second sentence is revision ${revision}.</p><script>window.exportAttack=1</script>`);
  res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(Buffer.from(fixture.toString().replace('revision 1', `revision ${revision}`)));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let context;
try {
  execFileSync('bash', [path.join(here, '../helper/install.sh')], { env: { ...process.env,
    DOUBTSTACK_DATA: path.join(tmp, 'helper-data'), DOUBTSTACK_ROOT: path.join(tmp, 'lessons'),
    DOUBTSTACK_HOST_DIRS: path.join(profile, 'NativeMessagingHosts'), DOUBTSTACK_CLAUDE_BIN: FAKE_CLAUDE,
  }, stdio: 'pipe' });
  const pw = await loadPlaywrightCore();
  context = await pw.chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: process.env.HEADED !== '1',
    ignoreDefaultArgs: ['--disable-extensions', '--password-store=basic', '--use-mock-keychain'], args: ['--no-sandbox', '--enable-unsafe-extension-debugging'],
  });
  const cdp = await context.browser().newBrowserCDPSession();
  assert.equal((await cdp.send('Extensions.loadUnpacked', { path: EXT_DIR })).id, id);
  const worker = await waitUntil(() => context.serviceWorkers().find(w => w.url().includes(id)), { label: 'extension worker' });
  // Substitute only the external Docs origin for the mock; credentials, redirects,
  // worker messaging, PDF.js, cards and disk snapshots remain production code.
  await worker.evaluate(base => {
    const realFetch = fetch;
    globalThis.fetch = (url, opts) => realFetch(String(url).replace('https://docs.google.com/document/d/fixture', `${base}/document/d/fixture`), opts);
  }, base);
  let page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  async function open(source, mode = 'pdf') {
    await page.goto(`chrome-extension://${id}/pdf-viewer.html?source=${encodeURIComponent(source)}&mode=${mode}`);
    await waitUntil(() => page.locator('#status').innerText().then(t => {
      if (/failed|Could not|Invalid|Sign in/.test(t)) throw new Error(t);
      return t.includes('Saved Source');
    }), { label: 'PDF reader ready', timeoutMs: 20000 });
  }
  async function ask() {
    const point = await page.locator('main').evaluate(el => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const i = n.data.indexOf('attention'); if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 5);
        const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    });
    await page.keyboard.down('Alt'); await page.mouse.click(point.x, point.y); await page.keyboard.up('Alt');
    const input = page.locator('doubt-stack-slot textarea').first();
    await input.fill('Explain attention in this PDF.'); await input.press('Enter');
    await waitUntil(() => page.locator('doubt-stack-slot').first().evaluate(e => e.shadowRoot.textContent.includes('Takeaway:')), { label: 'real native Tutor answer' });
  }
  await open(`${base}/fixture.pdf`);
  await ask();
  await page.reload();
  await page.locator('doubt-stack-slot [data-ds-answer="1"]').first().waitFor();
  assert.equal(await page.evaluate(() => CSS.highlights.has('doubtstack-active')), true);
  await page.locator('doubt-stack-slot button').filter({ hasText: 'Move to panel' }).first().click();
  await waitUntil(() => worker.evaluate(async () => (await chrome.storage.session.get('lastOpen')).lastOpen?.ok), { label: 'reader card moved to side panel' });
  console.log('PASS real Chrome: web PDF, sentence Anchor, native Tutor, saved Doubt, highlights and side-panel placement');

  const fileSource = pathToFileURL(path.join(here, 'fixtures/sentences.pdf')).href;
  const extensions = await context.newPage();
  await extensions.goto(`chrome://extensions/?id=${id}`);
  const devMode = extensions.locator('#devMode');
  if (await devMode.getAttribute('checked') === null) await devMode.click();
  const fileToggle = extensions.locator('#allow-on-file-urls cr-toggle');
  // CDP-loaded unpacked extensions initially have file access in Chrome.
  if (await fileToggle.getAttribute('checked') !== null) {
    const restarted = context.waitForEvent('serviceworker');
    await fileToggle.click();
    await restarted;
  }
  page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`chrome-extension://${id}/pdf-viewer.html?source=${encodeURIComponent(fileSource)}`);
  await page.getByRole('status').filter({ hasText: 'Allow access to file URLs' }).waitFor();
  const enabledWorker = context.waitForEvent('serviceworker');
  await fileToggle.click();
  await enabledWorker;
  await extensions.close();
  page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await open(fileSource);
  assert.equal(await page.locator('main canvas').count(), 1);
  await ask();
  console.log('PASS real Chrome: local PDF denial guidance, permission enabled, file fetch and Doubt');

  const currentWorker = await waitUntil(() => context.serviceWorkers().find(w => w.url().includes(id)));
  await currentWorker.evaluate(base => {
    const realFetch = fetch;
    globalThis.fetch = (url, opts) => realFetch(String(url).replace('https://docs.google.com/document/d/fixture', `${base}/document/d/fixture`), opts);
  }, base);
  const doc = 'https://docs.google.com/document/d/fixture/edit';
  for (const mode of ['pdf', 'html']) {
    revision = 1;
    await open(doc, mode);
    await ask();
    revision = 2;
    await page.getByRole('button', { name: 'Reload from Doc', exact: true }).click();
    await waitUntil(() => page.locator('main').innerText().then(t => t.includes('revision 2')));
    await page.locator('doubt-stack-slot [data-ds-answer="1"]').first().waitFor();
    assert.equal(await page.locator('main script').count(), 0);
  }
  console.log('PASS real Chrome: worker PDF/HTML export redirects, cleaned HTML, Reload from Doc with existing Doubts');
  // Opening the real panel on a Doc selects PDF.js by default.
  await context.route(doc, route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture Doc</title><p>Original Google Doc surface.</p>' }));
  const original = await context.newPage();
  await original.goto(doc);
  await original.bringToFront();
  await currentWorker.evaluate(id => chrome.tabs.create({ url: `chrome-extension://${id}/panel.html`, active: false }), id);
  const automatic = await waitUntil(() => context.pages().find(p => p !== page && p.url().includes('pdf-viewer.html') && p.url().includes('mode=pdf')), { label: 'automatic PDF reader' });
  await automatic.getByRole('status').filter({ hasText: 'Saved Source' }).waitFor();
  assert.equal(new URL(automatic.url()).searchParams.get('mode'), 'pdf');
  console.log('PASS real Chrome: opening Doubt Stack on Google Docs selects PDF.js by default');
  await automatic.close();
  await original.close();

  if (process.env.DS_PDF_LIVE_DOC) {
    await currentWorker.evaluate(() => {
      const previousFetch = fetch;
      globalThis.__liveExports = [];
      globalThis.fetch = async (url, opts) => {
        const response = await previousFetch(url, opts);
        if (String(url).includes('/export?')) globalThis.__liveExports.push({
          host: new URL(response.url).hostname, type: response.headers.get('content-type'), status: response.status,
        });
        return response;
      };
    });
    await open(process.env.DS_PDF_LIVE_DOC);
    assert.ok(await page.locator('main canvas').count());
    await open(process.env.DS_PDF_LIVE_DOC, 'html');
    assert.ok((await page.locator('main').innerText()).trim().length);
    const exports = await currentWorker.evaluate(() => globalThis.__liveExports);
    assert.ok(exports.some(item => item.host.endsWith('.googleusercontent.com') && item.type.includes('application/pdf')));
    assert.ok(exports.some(item => item.type.includes('text/html')));
    console.log('PASS live authenticated Google Docs PDF redirect to googleusercontent.com, PDF.js render and HTML export');
  } else console.log('SKIP live Google Docs: set DS_PDF_LIVE_DOC and DS_PDF_CHROME_PROFILE to a signed-in test profile');
  assert.deepEqual(errors, []);
} finally {
  await context?.close();
  if (previousHost) fs.writeFileSync(hostManifest, previousHost);
  else fs.rmSync(hostManifest, { force: true });
  await new Promise(r => server.close(r));
  if (!process.env.DS_PDF_KEEP_TEMP) fs.rmSync(tmp, { recursive: true, force: true });
  else console.log(`Kept test files: ${tmp}`);
}
