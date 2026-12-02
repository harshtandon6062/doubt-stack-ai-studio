// PROTOTYPE 22: evidence recorder, not a production test suite.
// Uses a disposable Chrome profile and local synthetic pages; never the signed-in profile.
import {chromium} from '../../../../first-test-version/test/node_modules/playwright-core/index.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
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
  const {id} = await cdp.send('Extensions.loadUnpacked', {path: here + 'extension'});
  const context = browser.contexts()[0];
  context.on('console', msg => {if (msg.type() === 'error') console.log('BROWSER ERROR:', msg.text());});
  const page = await context.newPage();
  page.on('pageerror', e => results.errors.push(e.message));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const add = async (target, selector = '#passage') => {
    await target.locator(selector).click({modifiers: ['Alt']});
    const frame = page.frames().find(f => f.url().includes('/card.html')) || await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No card frame')), 5000);
      page.on('framenavigated', function handler(f) {if (f.url().includes('/card.html')) {clearTimeout(timer); page.off('framenavigated', handler); resolve(f);}});
    });
    await frame.getByText('Extension frame · canned answers', {exact: false}).waitFor({timeout: 8000});
    return frame;
  };
  await page.goto(base + '/article');
  await page.evaluate(() => {window.keyCount = 0; window.addEventListener('keydown', () => window.keyCount++, true);});
  let frame = await add(page);
  await page.evaluate(() => window.keyCount = 0);
  const draft = frame.locator('textarea[data-key="draft"]');
  await draft.fill('DRAFT_SECRET_22');
  await draft.press('End'); await page.keyboard.type(' typed');
  note('frame typing and page keyboard capture', {value: await draft.inputValue(), pageKeys: await page.evaluate(() => window.keyCount)});
  note('page attempts to read frame', await page.evaluate(() => {
    const host = document.querySelector('doubt-stack-slot'), iframe = host.shadowRoot.querySelector('iframe');
    return {contentDocument: iframe.contentDocument, exposedText: host.shadowRoot.textContent, hasRuntime: !!window.chrome?.runtime?.connect};
  }));
  await frame.getByRole('button', {name: 'Show mock approval', exact: true}).click();
  await page.evaluate(() => {document.querySelector('doubt-stack-slot').shadowRoot.querySelector('iframe').contentWindow.postMessage({type: 'action', action: 'decision', payload: {decision: 'Allow'}}, '*');});
  note('forged page postMessage', await frame.locator('.probe-result').innerText());
  await frame.getByRole('button', {name: 'Allow', exact: true}).click();
  note('trusted frame approval', await frame.locator('.probe-result').innerText());
  // Remove from page script, after ensuring focus and its latest value were reported.
  await draft.click(); await draft.press('End');
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('doubt-stack-slot').remove());
  // Deliberately type at once to measure the reload gap instead of waiting for our own UI.
  await page.keyboard.type('_during_reload', {delay: 10});
  await page.waitForTimeout(600);
  frame = page.frames().find(f => f.url().includes('/card.html'));
  await frame.locator('textarea').waitFor();
  note('frame reinsertion during typing', {value: await frame.locator('textarea[data-key="draft"]').inputValue(), pageKeys: await page.evaluate(() => window.keyCount), stats: await frame.locator('.probe').first().innerText()});
  await frame.getByRole('button', {name: 'Use Shadow DOM', exact: true}).click();
  const host = page.locator('doubt-stack-slot');
  await host.getByText('Shadow DOM · canned answers', {exact: false}).waitFor();
  note('draft across frame to shadow switch', await host.locator('textarea[data-key="draft"]').inputValue());
  note('page can read shadow draft', await page.evaluate(() => document.querySelector('doubt-stack-slot').shadowRoot.querySelector('textarea').value));
  await page.evaluate(() => {const root = document.querySelector('doubt-stack-slot').shadowRoot; [...root.querySelectorAll('button')].find(b => b.textContent === 'Deny').click();});
  note('scripted shadow approval click', await host.locator('.probe-result').innerText());
  await host.getByRole('button', {name: 'Deny', exact: true}).click();
  note('trusted shadow approval', await host.locator('.probe-result').innerText());
  await host.getByRole('button', {name: 'Use extension frame', exact: true}).click();
  frame = page.frames().find(f => f.url().includes('/card.html'));
  if (!frame) {await page.waitForTimeout(500); frame = page.frames().find(f => f.url().includes('/card.html'));}
  await frame.getByRole('button', {name: 'Stream long answer', exact: true}).click();
  await frame.locator('.ds-a h3').first().waitFor();
  await page.locator('#after').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.querySelector('#after').scrollIntoView({block: 'center'}));
  const y0 = await page.locator('#after').evaluate(el => el.getBoundingClientRect().top);
  await page.waitForTimeout(1500);
  const y1 = await page.locator('#after').evaluate(el => el.getBoundingClientRect().top);
  note('streaming height and reading position', {frameHeight: await frame.evaluate(() => innerHeight), contentHeight: await frame.locator('.ds').first().evaluate(el => Math.ceil(el.getBoundingClientRect().height)), readingDrift: Math.round(y1 - y0)});
  // Stop then nested doubt, copying and keyboard traversal.
  await frame.getByRole('button', {name: 'Stop', exact: true}).click();
  await page.waitForTimeout(150);
  note('settled frame size', {frameHeight: await frame.evaluate(() => innerHeight), contentHeight: await frame.locator('.ds').first().evaluate(el => Math.ceil(el.getBoundingClientRect().height))});
  await frame.locator('.ds-a p').first().click({modifiers: ['Alt']});
  note('nested doubt', await frame.locator('.ds-dhead').innerText());
  await frame.locator('textarea[data-key="draft"]').fill('nested question');
  await frame.locator('textarea[data-key="draft"]').press('Escape');
  note('Esc cancels nested draft', await frame.locator('textarea[data-key="draft"]').count());
  const beforeRemoval = await frame.locator('.ds-a').first().innerText();
  await page.evaluate(() => document.querySelector('doubt-stack-slot').remove());
  await page.waitForTimeout(400);
  frame = page.frames().find(f => f.url().includes('/card.html'));
  note('answer survives frame reload', {unchanged: await frame.locator('.ds-a').first().innerText() === beforeRemoval});
  await frame.locator('textarea').first().focus(); await page.keyboard.press('Tab');
  note('Tab within frame', await frame.evaluate(() => ({tag: document.activeElement.tagName, text: document.activeElement.textContent})));
  // Real keyboard copy; report only clipboard permission-independent copy event payload.
  await frame.locator('.ds-a p').first().click();
  await frame.evaluate(() => {window.copied = null; document.addEventListener('copy', () => window.copied = getSelection().toString(), true); const range = document.createRange(); range.selectNodeContents(document.querySelector('.ds-a p')); getSelection().removeAllRanges(); getSelection().addRange(range);});
  await page.keyboard.press('Control+c');
  note('copy event from frame answer', await frame.evaluate(() => window.copied));
  for (const route of ['/strict', '/nested']) {
    await page.goto(base + route);
    const target = route === '/nested' ? page.frameLocator('#artifact') : page;
    frame = await add(target);
    note(route === '/strict' ? 'frame-src none plus Trusted Types' : 'all_frames srcdoc artifact-shaped page', {url: frame.url().split('#')[0], visible: await frame.locator('textarea').isVisible()});
  }
  // A public page needs no account. Network failure is evidence, not a pass.
  try {
    await page.goto('https://en.wikipedia.org/wiki/Hash_table', {timeout: 20000});
    frame = await add(page, '#mw-content-text p:visible >> nth=0');
    note('live Wikipedia', {title: await page.title(), frameLoaded: await frame.locator('textarea').isVisible()});
  } catch (e) {note('live Wikipedia', {error: e.message.split('\n')[0], url: page.url(), title: await page.title(), paragraphs: await page.locator('#mw-content-text p').count(), pageText: (await page.locator('body').innerText()).slice(0, 300)});}
  void id; void worker;
} catch (e) {
  results.errors.push(e.stack); console.error(e.message);
  for (const page of browser.contexts()[0].pages()) for (const frame of page.frames()) {console.log('FRAME', frame.url(), await frame.evaluate(() => document.body?.innerText.slice(0, 1000)).catch(() => 'unavailable'));}
} finally {
  await writeFile(here + (process.argv[2] || 'observations.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close(); chrome.kill(); server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
