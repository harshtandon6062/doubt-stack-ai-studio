// PROTOTYPE 22: focused regression probe for the reported loading/focus failures.
import assert from 'node:assert/strict';
// Uses a disposable Chrome profile and local synthetic pages; never the signed-in profile.
import {chromium} from '../../../../first-test-version/test/node_modules/playwright-core/index.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, writeFile, rm, cp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const here = new URL('.', import.meta.url).pathname;
const profile = await mkdtemp(join(tmpdir(), 'ds-surface-'));
const phrase = 'A hash table maps keys to buckets. A collision needs a key comparison.';
const text = `<p id="passage">${phrase}</p>`;
const article = `${text}<p id="after">The next paragraph should stay where you are reading while the answer grows above it.</p>`;
const server = createServer((req, res) => {
  if (req.url === '/strict') res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'none'; style-src 'none'; frame-src 'none'; require-trusted-types-for 'script'");
  const body = req.url === '/nested' ? `<h1>Outer page</h1><iframe id="artifact" style="width:800px;height:650px" srcdoc="${article.replaceAll('"', '&quot;')}"></iframe>` : `<h1>Card surface experiment</h1><div id="row">${article}</div>` + '<p>More reading space below the card.</p>'.repeat(100);
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Synthetic ${req.url}</title></head><body>${body}</body></html>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const chrome = spawn('/usr/bin/google-chrome', [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--enable-unsafe-extension-debugging', '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
let stderr = '';
const endpoint = await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Chrome did not start')), 15000);
  chrome.stderr.on('data', d => { stderr += d; const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) {clearTimeout(timeout); resolve(match[1]);} });
});
const browser = await chromium.connectOverCDP(endpoint);
const cdp = await browser.newBrowserCDPSession();
const results = {date: new Date().toISOString(), browser: browser.version(), observations: [], errors: []};
const note = (name, result) => {results.observations.push({name, result}); console.log(name, JSON.stringify(result));};
try {
  let extension = here + 'extension';
  if (process.argv.includes('--card-first')) {
    extension = profile + '/extension'; await cp(here + 'extension', extension, {recursive: true});
    const workerPath = extension + '/background.js';
    const original = await readFile(workerPath, 'utf8');
    const scheduling = `// Controlled probe: delay only the host's onConnect delivery.\nconst registerConnect = chrome.runtime.onConnect.addListener.bind(chrome.runtime.onConnect);\nchrome.runtime.onConnect.addListener = listener => registerConnect(port => port.name.startsWith('host:') ? setTimeout(() => listener(port), 200) : listener(port));\n`;
    await writeFile(workerPath, scheduling + original);
    assert.equal((await readFile(workerPath, 'utf8')).slice(scheduling.length), original, 'probe must not alter the worker beyond its scheduling prefix');
    note('controlled schedule', {delayedHostMs: 200, originalWorkerUnchanged: true});
  }
  await cdp.send('Extensions.loadUnpacked', {path: extension});
  const context = browser.contexts()[0];
  const page = await context.newPage();
  page.on('pageerror', e => results.errors.push(e.message));
  const frameErrors = [];
  page.on('console', msg => {if (msg.type() === 'error') frameErrors.push(msg.text());});
  await page.goto(base + '/article');
  await page.locator('#passage').click({modifiers: ['Alt']});
  await page.waitForTimeout(500);
  const frame = page.frames().find(f => f.url().includes('/card.html'));
  if (frame) await frame.locator('textarea').waitFor({timeout: 3000}).catch(() => {});
  const loaded = frame && await frame.locator('textarea').count() > 0;
  note('fresh frame loading', {loaded, errors: frameErrors});
  assert.ok(loaded, 'frame stayed loading');
  if (process.argv.includes('--card-first')) {console.log('PASS card-first browser handshake');} else {
    await frame.getByRole('button', {name: 'Use Shadow DOM', exact: true}).click();
    const host = page.locator('doubt-stack-slot');
    const draft = host.locator('textarea[data-key="draft"]');
    for (let attempt = 1; attempt <= 2; attempt++) {
      await draft.fill('Fresh draft');
      await draft.press('End');
      await host.getByRole('button', {name: 'Remove and put back', exact: true}).click();
      await page.keyboard.type('xyz');
      const result = {attempt, value: await draft.inputValue(), focused: await draft.evaluate(el => el.getRootNode().activeElement === el)};
      note('shadow remove button then immediate typing', result);
      assert.equal(result.value, 'Fresh draftxyz', 'reinsertion lost the immediate xyz input');
      assert.ok(result.focused, 'draft did not regain focus');
    }
    // A page-driven removal while the editor is still focused must retain its caret.
    await draft.fill('Fresh draft');
    await draft.press('Home');
    await draft.press('ArrowRight');
    await page.evaluate(() => document.querySelector('doubt-stack-slot').remove());
    await page.keyboard.type('xyz');
    const external = {value: await draft.inputValue(), focused: await draft.evaluate(el => el.getRootNode().activeElement === el)};
    note('shadow page-driven removal with caret in middle', external);
    assert.equal(external.value, 'Fxyzresh draft');
    assert.ok(external.focused);
    // A followed-up doubt uses a different input key; recovery must not jump to the draft.
    await draft.press('End'); await draft.press('Enter');
    const followup = host.locator('textarea').first();
    await followup.fill('Follow-up'); await followup.press('End');
    await host.getByRole('button', {name: 'Remove and put back', exact: true}).click();
    await page.keyboard.type('xyz');
    note('shadow follow-up field after removal', {value: await followup.inputValue()});
    assert.equal(await followup.inputValue(), 'Follow-upxyz');
  }
} catch (e) {results.errors.push(e.message); process.exitCode = 1; console.error('FAIL', e.message);}
finally {
  await writeFile(here + (process.argv.includes('--card-first') ? 'card-first-observations.json' : 'recheck-observations.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close(); chrome.kill(); server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
