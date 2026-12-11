import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { EXT_DIR, startFixtureServer, loadPlaywrightCore, findHeadlessChromium } from './lib.mjs';

async function browserFixture(t, file = 'reading.html') {
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); await server.close(); });
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.goto(`${server.baseUrl}/pages/${file}`);
  for (const file of ['logical-text.js', 'sentence.js', 'surface.js']) await page.addScriptTag({ path: path.join(EXT_DIR, file) });
  return { page, browser, server };
}

test('email paragraphs and table rows place cards immediately below the captured passage; saved text stays readable', async (t) => {
  const { page } = await browserFixture(t);
  const result = await page.evaluate(() => {
    function place(id) {
      const node = document.querySelector(id).firstChild;
      const range = document.createRange(); range.selectNodeContents(node);
      const { block } = DSSurface.resolvePlacementBlock(range);
      const host = document.createElement('doubt-stack-slot'); DSSurface.placeHost(block, host);
      return { parent: host.parentElement.tagName, before: host.previousSibling?.textContent, cell: host.closest('td')?.id, row: host.closest('tr')?.previousElementSibling?.id, span: host.closest('td')?.colSpan };
    }
    const email = place('#email');
    const layout = place('#newsletter-p');
    const data = place('#diff-code');
    return { email, layout, data, saved: DSSurface.extractCleanElementText(document.querySelector('main')) };
  });
  assert.equal(result.email.before, 'First email paragraph.');
  assert.equal(result.layout.cell, 'newsletter-cell');
  assert.equal(result.data.row, 'diff-row');
  assert.equal(result.data.span, 3);
  assert.match(result.saved, /First email paragraph\.\n\nSecond email paragraph\./);
  assert.doesNotMatch(result.saved, /NOISY CITATION/);
  assert.match(result.saved, /Newsletter paragraph\.\n\nMore newsletter text\./);
});

test('stream growth crosses the middle before instant compensation, and changes above the reader keep their place', async (t) => {
  const { page } = await browserFixture(t);
  await page.addScriptTag({ path: path.join(EXT_DIR, 'scroll-stability.js') });
  const result = await page.evaluate(() => {
    const grow = document.createElement('div'); grow.style.height = '100px';
    const spacer = document.querySelector('#spacer'); spacer.before(grow);
    window.scrollTo({ top: grow.getBoundingClientRect().top + scrollY - 200, behavior: 'instant' });
    const first = scrollY;
    DSReading.stable(() => grow.style.height = '180px', { growing: grow });
    const below = scrollY - first;
    DSReading.stable(() => grow.style.height = '260px', { growing: grow });
    const crossing = scrollY - first;
    DSReading.stable(() => grow.style.height = '360px', { growing: grow });
    const after = scrollY - first;
    DSReading.stable(() => grow.style.height = '300px', { growing:grow });
    const shrink = scrollY - first;
    const target = document.querySelector('#reading-position');
    window.scrollTo({ top: target.getBoundingClientRect().top + scrollY - 300, behavior: 'instant' });
    const old = target.getBoundingClientRect().top;
    DSReading.stable(() => grow.style.height = '80px');
    return { below, crossing, after, shrink, shift: target.getBoundingClientRect().top - old };
  });
  assert.equal(result.below, 0);
  assert.equal(result.crossing, 60);
  assert.equal(result.after, 160);
  assert.equal(result.shrink, 100);
  assert.ok(Math.abs(result.shift) < 2);
});

const doubt = (id, parent, seq, quote, st = 'done') => ({ id, parent, seq, uid:id, status:'active', kind:'normal', title:`Question ${id}`, created:`2026-12-10T00:00:0${seq}Z`, anchor:{ kind:'sentence', quote, paragraph:quote }, turns:[{ id:`t-${id}`, q:`Question ${id}`, a:'A complete answer.\n\nAnother paragraph to continue reading.', st, mode:'full' }] });
async function installContent(page, lesson, settings = {}) {
  const payload = { lesson, settings, openState:{}, surfaces:{}, tab:{ id:1 }, draft:null };
  await page.evaluate((payload) => {
    globalThis.fixturePayload = payload; globalThis.requests = [];
    const listeners = [];
    globalThis.deliver = (msg) => listeners.forEach((fn) => fn(msg, {}, () => {}));
    globalThis.chrome = { runtime: { onMessage:{ addListener:fn => listeners.push(fn) }, sendMessage:async (msg) => {
      requests.push(msg);
      if (msg.type === 'cs.ready') return { ok:true, frameId:0, payload:fixturePayload };
      if (msg.type === 'cs.capture') {
        fixturePayload.draft = {id:'draft-1', surface:'inline',frameId:0, anchor:msg.anchor, text:'', lessonId:fixturePayload.lesson.id};
        queueMicrotask(() => deliver({type:'ds.tabState',payload:fixturePayload}));
      }
      if (msg.type === 'cs.toggleOpen') {
        fixturePayload.openState[msg.doubtId] = msg.open;
        queueMicrotask(() => deliver({ type:'ds.tabState', payload:fixturePayload }));
      }
      if (msg.type === 'cs.draftCancel') {
        fixturePayload.draft = null; queueMicrotask(() => deliver({type:'ds.tabState',payload:fixturePayload}));
      }
      return {ok:true};
    } } };
  }, payload);
  const files = JSON.parse(fs.readFileSync(path.join(EXT_DIR,'manifest.json'))).content_scripts[0].js;
  for (const file of files) await page.addScriptTag({ path:path.join(EXT_DIR,file) });
  await page.waitForSelector('doubt-stack-slot');
  return payload;
}

test('four nested levels share rail/chip/dot colors, Esc folds the deepest Doubt and typing keeps j/k', async (t) => {
  const { page } = await browserFixture(t);
  const lesson = { id:'lesson', doubts:[doubt('d1',null,1,'First email paragraph.'),doubt('d2','d1',1,'A complete answer.'),doubt('d3','d2',1,'A complete answer.'),doubt('d4','d3',1,'A complete answer.')] };
  await installContent(page,lesson);
  const colors = await page.evaluate(() => [...document.querySelector('doubt-stack-slot').shadowRoot.querySelectorAll('[data-reading-card]')].map((el) => ({ rail:getComputedStyle(el).borderLeftColor, chip:getComputedStyle(el.querySelector(':scope > :is(.ds-head,.ds-nested-head) .ds-label')).color, dots:el.querySelector(':scope > :is(.ds-head,.ds-nested-head) .ds-depth').children.length })));
  assert.equal(new Set(colors.map((c) => c.rail)).size,4);
  assert.deepEqual(colors.map((c) => c.dots),[1,2,3,4]);
  assert.ok(colors.every((c) => c.rail === c.chip));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => fixturePayload.openState.d4 === false);
  const input = page.locator('doubt-stack-slot').locator('textarea').first();
  await input.fill('jk');
  assert.equal(await input.inputValue(),'jk');
  assert.equal(await page.evaluate(() => requests.filter((m) => m.type === 'cs.toggleOpen').length),1);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => requests.filter((m) => m.type === 'cs.toggleOpen').length),1);
});

test('auto-fold waits for a seen end and scroll settle; busy cards and Btw stay open, and the Setting disables folding', async (t) => {
  const { page } = await browserFixture(t);
  const d1 = doubt('d1',null,1,'First email paragraph.');
  const d2 = doubt('d2',null,2,'Second email paragraph.','streaming');
  const btw = {...doubt('d3',null,3,'Signature.'),kind:'btw'};
  await installContent(page,{id:'lesson',doubts:[d1,d2,btw]}, {autoFold:false});
  for (const id of ['d1','d2','d3']) {
    await page.evaluate((id) => {
      const card = [...document.querySelectorAll('doubt-stack-slot')].map((h) => h.shadowRoot.querySelector(`[data-doubt-id="${id}"][data-reading-card]`)).find(Boolean);
      const end = card.querySelector(':scope > [data-endmark]');
      scrollTo({top:end.getBoundingClientRect().top + scrollY - 400,behavior:'instant'});
    }, id);
    await page.waitForTimeout(50);
  }
  await page.evaluate(() => scrollTo({top:document.querySelector('#reading-position').getBoundingClientRect().top + scrollY - 300,behavior:'instant'}));
  await page.waitForTimeout(450);
  assert.deepEqual(await page.evaluate(() => requests.filter((m) => m.type === 'cs.toggleOpen')),[]);
  await page.evaluate(() => {
    fixturePayload.settings.autoFold = true;
    deliver({type:'ds.tabState',payload:fixturePayload});
    scrollBy({top:1,behavior:'instant'});
  });
  await page.waitForFunction(() => fixturePayload.openState.d1 === false);
  assert.equal(await page.evaluate(() => fixturePayload.openState.d2),undefined);
  assert.equal(await page.evaluate(() => fixturePayload.openState.d3),undefined);
  await page.keyboard.press('k');
  await page.waitForFunction(() => requests.some((m) => m.type === 'cs.selectGroupTab'));
});

test('redrawing a diff row moves its draft to the panel and preserves typed text', async (t) => {
  const { page } = await browserFixture(t);
  await installContent(page,{id:'lesson',doubts:[doubt('d1',null,1,'const answer = 42;')]});
  const input = page.locator('doubt-stack-slot').locator('textarea').first();
  await input.fill('Still thinking');
  await page.evaluate(() => document.querySelector('[data-ds-card-row]').remove());
  await page.waitForFunction(() => requests.some((m) => m.type === 'cs.fallbackToPanel'));
  const fallback = await page.evaluate(() => requests.find((m) => m.type === 'cs.fallbackToPanel'));
  assert.equal(fallback.reason,'removed');
  assert.equal(fallback.followupText,'Still thinking');
});

test('a newly opened card is revealed in a bottom-pinned smooth timeline', async (t) => {
  const { page } = await browserFixture(t,'timeline.html');
  await installContent(page,{id:'lesson',doubts:[doubt('d1',null,1,'Earlier answer.')]});
  await page.locator('#last-answer').click({modifiers:['Alt']});
  const draft = page.locator('doubt-stack-slot').locator('[data-card-kind="draft"]');
  await draft.waitFor();
  await page.waitForTimeout(80);
  const position = await page.evaluate(() => {
    const host = [...document.querySelectorAll('doubt-stack-slot')].find((h) => h.shadowRoot.querySelector('[data-card-kind="draft"]'));
    const root = document.querySelector('#timeline').getBoundingClientRect();
    return {top:host.getBoundingClientRect().top - root.top,bottom:host.getBoundingClientRect().bottom - root.top,height:root.height};
  });
  assert.ok(position.top >= 0 && position.top < position.height - 100,JSON.stringify(position));
});

async function panelFixture(t,payload) {
  const { browser, server } = await browserFixture(t);
  const page = await browser.newPage({viewport:{width:440,height:800}});
  await page.addInitScript((payload) => {
    globalThis.fixturePayload = payload; globalThis.requests = [];
    const listeners = [];
    globalThis.deliver = (msg) => listeners.forEach((fn) => fn(msg));
    globalThis.chrome = {runtime:{onMessage:{addListener:fn => listeners.push(fn)}, sendMessage:async (msg) => {
      requests.push(msg);
      if (msg.type === 'panel.getState') return {ok:true,payload:fixturePayload};
      if (msg.type === 'panel.updateSettings') Object.assign(fixturePayload.settings,msg.settings);
      if (msg.type === 'panel.toggleOpen') fixturePayload.openState[msg.doubtId] = msg.open;
      if (['panel.updateSettings','panel.toggleOpen'].includes(msg.type)) queueMicrotask(() => deliver({type:'ds.panelState',tabId:1,payload:fixturePayload}));
      return {ok:true,lessons:[],topics:[],content:''};
    }}};
  }, payload);
  await page.goto(`${server.baseUrl}/ext/panel.html`);
  await page.waitForSelector('#doubts-section [data-reading-card]');
  return page;
}

test('panel page order, Newest first, reading follow/pause/resume, jump list, Source end and selection Setting', async (t) => {
  const payload = {tab:{id:1,title:'Reading'},lesson:{id:'lesson',doubts:[doubt('d1',null,1,'First passage.'),doubt('d2',null,2,'Second passage.'),doubt('d3','d2',1,'A complete answer.')]},settings:{},openState:{},readingOrder:['d1','d2']};
  const page = await panelFixture(t,payload);
  assert.deepEqual(await page.locator('#doubts-section > .card').evaluateAll((els) => els.map((el) => el.dataset.doubtId)),['d1','d2']);
  await page.locator('#settings-toggle').click();
  await page.locator('#setting-newestFirst').check();
  await page.waitForFunction(() => fixturePayload.settings.newestFirst);
  assert.deepEqual(await page.locator('#doubts-section > .card').evaluateAll((els) => els.map((el) => el.dataset.doubtId)),['d2','d1']);
  await page.locator('#setting-newestFirst').uncheck();
  await page.locator('#settings-toggle').click();
  await page.evaluate(() => deliver({type:'ds.readingPosition',tabId:1,lessonId:'lesson',order:['d2','d1'],doubtId:'d1'}));
  assert.deepEqual(await page.locator('#doubts-section > .card').evaluateAll((els) => els.map((el) => el.dataset.doubtId)),['d2','d1']);
  await page.mouse.wheel(0,120);
  await page.locator('#follow-page').waitFor({state:'visible'});
  await page.waitForTimeout(450);
  const before = await page.evaluate(() => scrollY);
  await page.evaluate(() => deliver({type:'ds.readingPosition',tabId:1,lessonId:'lesson',order:['d2','d1'],doubtId:'d2'}));
  assert.equal(await page.evaluate(() => scrollY),before);
  await page.locator('#follow-page').click();
  await page.locator('#follow-page').waitFor({state:'hidden'});
  await page.locator('#jump-doubts').selectOption('d1');
  await page.locator('#source-end').click();
  assert.ok(await page.evaluate(() => requests.some((m) => m.type === 'panel.jumpDoubt' && m.doubtId === 'd1')));
  assert.ok(await page.evaluate(() => requests.some((m) => m.type === 'panel.sourceEnd')));
  const input = page.locator('#doubts-section textarea').first();
  await input.pressSequentially('typing');
  assert.ok(await page.evaluate(() => requests.some((m) => m.type === 'panel.clearSelection')));
  await page.locator('#settings-toggle').click();
  await page.locator('#setting-clearSelectionOnType').uncheck();
  await page.locator('#settings-toggle').click();
  const count = await page.evaluate(() => requests.filter((m) => m.type === 'panel.clearSelection').length);
  await input.pressSequentially('more');
  assert.equal(await page.evaluate(() => requests.filter((m) => m.type === 'panel.clearSelection').length),count);
});

test('Got it returns its chip to 20 percent and highlights the next parent paragraph; Esc cancels an active draft; Source end and selection cleanup work', async (t) => {
  const { page } = await browserFixture(t);
  await installContent(page,{id:'lesson',doubts:[doubt('d1',null,1,'First email paragraph.')]});
  await page.locator('doubt-stack-slot').locator('[data-action="toggle-fold"]').click();
  await page.waitForFunction(() => fixturePayload.openState.d1 === false);
  assert.equal(await page.evaluate(() => [...CSS.highlights.get('doubtstack-reading-focus')][0].toString()), 'Second email paragraph.');
  // This card sits at the top of the Source: the scroll boundary clamps its return.
  assert.ok(await page.locator('doubt-stack-slot').evaluate((el) => el.getBoundingClientRect().top <= innerHeight * .2 + 1));
  await page.evaluate(() => {
    fixturePayload.draft = {id:'draft-1',surface:'inline',frameId:0,lessonId:'lesson',anchor:{kind:'sentence',quote:'Second email paragraph.'},text:'Unsent'};
    deliver({type:'ds.tabState',payload:fixturePayload});
  });
  await page.locator('doubt-stack-slot').locator('textarea[data-input-key="draft"]').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => fixturePayload.draft === null);
  await page.evaluate(() => {
    const range = document.createRange(); range.selectNodeContents(document.querySelector('#reading-position'));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    deliver({type:'ds.clearSelection'});
  });
  assert.equal(await page.evaluate(() => getSelection().toString()),'');
  await page.evaluate(() => deliver({type:'ds.sourceEnd'}));
  assert.ok(await page.locator('#reading-position').evaluate((el) => Math.abs(el.getBoundingClientRect().bottom - innerHeight + 24) < 2));
});

test('host scroll anchoring is disabled only while an inline card or draft is mounted', async t => {
  const { page } = await browserFixture(t);
  await page.addScriptTag({ path: path.join(EXT_DIR, 'scroll-stability.js') });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowAnchor), 'auto');
  await installContent(page, { id: 'lesson', doubts: [doubt('d1', null, 1, 'First email paragraph.')] });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).overflowAnchor === 'none');
  await page.evaluate(() => { fixturePayload.lesson.doubts = []; deliver({ type: 'ds.tabState', payload: fixturePayload }); });
  await page.waitForFunction(() => !document.querySelector('doubt-stack-slot'));
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowAnchor), 'auto');
});

test('Escape in a host input keeps an inline draft, while Escape in that draft cancels it', async t => {
  const { page } = await browserFixture(t);
  await installContent(page, { id: 'lesson', doubts: [doubt('d1', null, 1, 'First email paragraph.')] });
  await page.evaluate(() => {
    const input = document.createElement('input'); input.id = 'host-search'; document.body.prepend(input);
    fixturePayload.draft = { id: 'escape-draft', surface: 'inline', frameId: 0, anchor: { quote: 'Second email paragraph.' }, text: '', lessonId: 'lesson' };
    deliver({ type: 'ds.tabState', payload: fixturePayload });
  });
  await page.locator('#host-search').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => requests.filter(m => m.type === 'cs.draftCancel').length), 0);
  const draft = page.locator('doubt-stack-slot').locator('textarea').last();
  await draft.focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => requests.some(m => m.type === 'cs.draftCancel'));
});

test('BR paragraph capture and placement preserve host nodes and other live highlights', async t => {
  const { page } = await browserFixture(t);
  const result = await page.evaluate(() => {
    const email = document.querySelector('#email');
    const original = [...email.childNodes], html = email.innerHTML;
    const first = document.createRange(); first.selectNodeContents(original[0]);
    const third = document.createRange(); third.selectNodeContents(original.at(-1));
    const second = document.createRange(); second.selectNodeContents(original[3]);
    const selected = DSSurface.resolvePlacementBlock(second);
    const afterCapture = email.innerHTML;
    const host = document.createElement('doubt-stack-slot'); DSSurface.placeHost(selected.block, host);
    const placed = host.previousSibling === original[3] && host.nextSibling === original[4];
    const paragraph = DSText.anchorFromSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => second }).anchor.paragraph;
    host.remove();
    return { html, afterCapture, after: email.innerHTML, same: original.every((n, i) => email.childNodes[i] === n), first: first.toString(), third: third.toString(), paragraph, placed };
  });
  assert.equal(result.afterCapture, result.html);
  assert.equal(result.after, result.html);
  assert.equal(result.same, true);
  assert.equal(result.first, 'First email paragraph.');
  assert.equal(result.third, 'Signature.');
  assert.equal(result.paragraph, 'Second email paragraph.');
  assert.equal(result.placed, true);
});

test('a scroll burst paints Flags once per frame', async t => {
  const { page } = await browserFixture(t);
  await installContent(page, { id: 'lesson', doubts: [doubt('d1', null, 1, 'First email paragraph.')] });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const paints = await page.evaluate(async () => {
    let paints = 0;
    const paint = DSFactCheck.paint;
    DSFactCheck.paint = (root, ...args) => { if (root === document.body) paints++; return paint(root, ...args); };
    for (let i = 0; i < 30; i++) document.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return paints;
  });
  assert.equal(paints, 1);
});

test('Flags share one page text index across paints and invalidate it after host mutations', async t => {
  const { page } = await browserFixture(t);
  await page.addScriptTag({ path: path.join(EXT_DIR, 'fact-check.js') });
  const result = await page.evaluate(async () => {
    let builds = 0;
    const units = DSLogical.units;
    DSLogical.units = (root, ...args) => { if (root === document.body) builds++; return units(root, ...args); };
    const claims = ['First email paragraph.', 'Second email paragraph.', 'Signature.'].map((quote, i) => ({ quote, quoteHash: String(i), target: {}, verdict: 'Tutor disagrees' }));
    const lesson = { doubts: [{ id: 'd1', status: 'active', turns: [{ factChecks: claims }] }] };
    DSFactCheck.paint(document.body, lesson, { source: true });
    DSFactCheck.paint(document.body, lesson, { source: true });
    const initial = builds;
    document.querySelector('#email').firstChild.data = 'Changed email paragraph.';
    // Mutation invalidation must also work before observer callbacks are delivered.
    const changed = DSText.findAnchor(document.body, { quote: 'Changed email paragraph.' });
    return { initial, after: builds, changed: changed?.toString() };
  });
  assert.equal(result.initial, 1);
  assert.equal(result.after, 2);
  assert.equal(result.changed, 'Changed email paragraph.');
});

test('ordinary text ticks do not schedule full reanchoring and Source extraction', async t => {
  const { page } = await browserFixture(t);
  await installContent(page, { id: 'lesson', doubts: [doubt('d1', null, 1, 'First email paragraph.')] });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    globalThis.reanchorScans = 0;
    const find = DSSurface.findAiAnswerElements;
    DSSurface.findAiAnswerElements = (...args) => { reanchorScans++; return find(...args); };
  });
  for (let i = 0; i < 3; i++) {
    await page.evaluate(i => document.querySelector('#reading-position').firstChild.data = `Clock tick ${i}`, i);
    await page.waitForTimeout(160);
  }
  assert.equal(await page.evaluate(() => reanchorScans), 0);
});
