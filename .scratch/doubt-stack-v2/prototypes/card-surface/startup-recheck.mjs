// Focused prototype diagnosis: fresh installation and runtime.reload startup.
// Uses a disposable Chrome profile; it does not reproduce the browser-agent session.
import assert from 'node:assert/strict';
import {chromium} from '../../../../first-test-version/test/node_modules/playwright-core/index.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const here = new URL('.', import.meta.url).pathname;
const profile = await mkdtemp(join(tmpdir(), 'ds-startup-'));
const server = createServer((req, res) => {
  if (req.url === '/strict') res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'none'; style-src 'none'; frame-src 'none'; require-trusted-types-for 'script'");
  res.end('<!doctype html><html><head><title>Startup fixture</title></head><body><p id="passage">A hash table maps keys to buckets. A collision needs a key comparison.</p></body></html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const results = [];
let running;
async function launch() {
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync'];
  args.push('--enable-unsafe-extension-debugging');
  const child = spawn('/usr/bin/google-chrome', [...args, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  let stderr = '';
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 12000);
    child.stderr.on('data', d => {stderr += d; const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) {clearTimeout(timer); resolve(m[1]);}});
  });
  const browser = await chromium.connectOverCDP(endpoint);
  return {browser, child};
}
async function close() {
  if (!running) return;
  const {browser, child} = running; running = null;
  await browser.close();
  if (child.exitCode === null) {child.kill(); await new Promise(resolve => {child.once('exit', resolve); setTimeout(resolve, 1000);});}
}
async function check(label, path = '/') {
  const {browser} = running;
  const page = await browser.contexts()[0].newPage();
  const errors = [], requests = [];
  page.on('console', msg => {if (msg.type() === 'error') errors.push(msg.text());});
  page.on('pageerror', e => errors.push(e.message));
  page.on('requestfailed', req => requests.push({url: req.url(), failure: req.failure()?.errorText}));
  await page.goto(base + path);
  await page.locator('#passage').click({modifiers: ['Alt']});
  await page.waitForTimeout(300);
  const frame = page.frames().find(f => f.url().includes('/card.html'));
  if (frame) await frame.locator('textarea').waitFor({timeout: 2500}).catch(() => {});
  const loaded = !!frame && await frame.locator('textarea').count() > 0;
  const outcome = {label, browser: browser.version(), loaded,
    shell: await page.evaluate(() => document.querySelector('doubt-stack-slot')?.shadowRoot.querySelector('.loading')?.textContent || 'no shell'),
    frameSrc: await page.evaluate(() => document.querySelector('doubt-stack-slot')?.shadowRoot.querySelector('iframe')?.src || null),
    frames: await Promise.all(page.frames().slice(1).map(f => f.evaluate(() => ({url: location.href, text: document.body?.innerText.slice(0, 400)})).catch(e => ({error: e.message})))),
    errors, requests};
  results.push(outcome); console.log(JSON.stringify(outcome));
  await page.close();
  return loaded;
}
try {
  running = await launch();
  const cdp = await running.browser.newBrowserCDPSession();
  await cdp.send('Extensions.loadUnpacked', {path: here + 'extension'});
  assert.ok(await check('fresh DevTools install'));
  const context = running.browser.contexts()[0];
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.runtime.reload()).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.ok(await check('after runtime.reload'), 'Frame stayed blank after extension reload');
  assert.ok(await check('after reload with strict CSP', '/strict'));
} catch (e) {process.exitCode = 1; console.error('FAIL', e.message);}
finally {
  await close(); server.close();
  await writeFile(here + 'startup-observations.json', JSON.stringify(results, null, 2) + '\n');
  await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
