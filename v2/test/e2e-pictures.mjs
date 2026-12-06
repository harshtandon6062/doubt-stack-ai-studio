// Real-Chrome unpacked-extension E2E for Picture Anchors (ticket 07).
// Runs after e2e-chrome.mjs from run-e2e.sh, against the same throwaway native-messaging install.
// Verifies, with the real service worker's chrome.tabs.captureVisibleTab + OffscreenCanvas crop:
//   element picker on an SVG (crop pixels + SVG labels), inline image block delivery to the Tutor,
//   PNG saved under <lessonDir>/pictures/, auto title, snip box over a canvas, video timestamp,
//   reopen redraw of the regions, and missing-element fallback to the panel with the saved picture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EXT_DIR, startFixtureServer, loadPlaywrightCore, waitUntil } from './lib.mjs';

const EXT_ID = 'hjldkmglnhlbpblgfmcfpeaebjpcdooi';
const LESSON_ROOT = process.env.DOUBTSTACK_ROOT || path.join(os.homedir(), 'DoubtStack');
const useRealClaude = process.env.DS_REAL_CLAUDE === '1';
const ANSWER_MS = useRealClaude ? 90000 : 15000;

function findChromeBinary() {
  const c = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  const hit = c.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('Could not find Google Chrome binary. Set CHROME_PATH=/path/to/google-chrome.');
  return hit;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function launch({ profileDir, headless }) {
  const pw = await loadPlaywrightCore();
  const debugPort = await freePort();
  const args = [`--user-data-dir=${profileDir}`, `--remote-debugging-port=${debugPort}`, '--enable-unsafe-extension-debugging',
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--window-size=1360,900', '--autoplay-policy=no-user-gesture-required'];
  if (headless) args.push('--headless=new');
  const chrome = spawn(findChromeBinary(), [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', () => {});
  await waitUntil(async () => { try { return (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok; } catch { return false; } },
    { timeoutMs: 15000, intervalMs: 150, label: 'Chrome DevTools endpoint' });
  const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: EXT_DIR });
  assert.equal(id, EXT_ID);
  return {
    context: browser.contexts()[0],
    async close() {
      await browser.close().catch(() => {});
      if (chrome.exitCode === null) {
        const exited = new Promise((r) => chrome.once('exit', r));
        try { chrome.kill('SIGTERM'); } catch {}
        await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
        if (chrome.exitCode === null) try { chrome.kill('SIGKILL'); } catch {}
      }
    },
  };
}

function findLessonDir(urlPart) {
  for (const name of fs.existsSync(LESSON_ROOT) ? fs.readdirSync(LESSON_ROOT) : []) {
    const f = path.join(LESSON_ROOT, name, 'lesson.json');
    try {
      const l = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (String(l.source?.url || '').includes(urlPart)) return { dir: path.join(LESSON_ROOT, name), lesson: l };
    } catch {}
  }
  return null;
}

const rectOf = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);
const slotText = (page) => page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].map((s) => s.shadowRoot?.textContent || '').join('\n'));
const slotsAfter = (page) => page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].map((s) => s.previousElementSibling?.id).sort());
const regionBoxes = (page) => page.evaluate(() => {
  const root = document.querySelector('doubt-stack-regions')?.shadowRoot;
  return [...(root?.querySelectorAll('.r') || [])].filter((d) => d.style.display !== 'none').map((d) => {
    const r = d.getBoundingClientRect();
    return { id: d.dataset.doubtId, label: d.querySelector('.lbl')?.textContent || '', x: r.left, y: r.top, w: r.width, h: r.height };
  });
});

async function pixelAt(page, dataUrl, x, y) {
  return page.evaluate(async ([d, px, py]) => {
    const bmp = await createImageBitmap(await (await fetch(d)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return { px: [...g.getImageData(px, py, 1, 1).data], w: bmp.width, h: bmp.height };
  }, [dataUrl, x, y]);
}
const near = (a, b, tol = 24) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

async function askInDraft(page, afterId, question) {
  const pick = (id) => [...document.querySelectorAll('doubt-stack-slot')].find((s) => s.previousElementSibling?.id === id)?.shadowRoot?.querySelector('textarea');
  await waitUntil(() => page.evaluate(`!!(${pick})(${JSON.stringify(afterId)})`), { label: `inline draft card after #${afterId}` });
  await page.evaluate(`(${pick})(${JSON.stringify(afterId)}).focus()`);
  await page.keyboard.type(question);
  await page.keyboard.press('Enter');
}

async function startFromPanel(panel, page, action) {
  await page.bringToFront();
  await panel.click(`[data-action="${action}"]`);
  await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-picker')), { label: `${action} overlay` });
}

async function run() {
  const server = await startFixtureServer();
  const profileDir = process.env.DS_CHROME_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-chrome-pic-'));
  const headless = process.env.HEADED !== '1';
  const launched = await launch({ profileDir, headless });
  const { context } = launched;
  const pageErrors = [];
  try {
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${EXT_ID}/panel.html`, { waitUntil: 'load' });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`${server.baseUrl}/pages/pictures.html`, { waitUntil: 'load' });
    await page.bringToFront();
    await new Promise((r) => setTimeout(r, 400));
    const dpr = await page.evaluate(() => devicePixelRatio);

    // 1. Element picker on the SVG -> captureVisibleTab crop -> inline image to the Tutor -> PNG on disk + auto title.
    await page.evaluate(() => document.getElementById('svg-fig').scrollIntoView({ block: 'center' }));
    await startFromPanel(panel, page, 'picture-pick');
    const svgRect = await rectOf(page, '#diagram');
    await page.mouse.move(svgRect.x + 60, svgRect.y + 70);
    await page.mouse.click(svgRect.x + 60, svgRect.y + 70);
    await askInDraft(page, 'svg-fig', 'What does this diagram show?');
    await waitUntil(async () => (useRealClaude ? /Tokens|Attention|FFN/i : /Saw 1 inline image block\(s\) \(image\/png base64 \d+ chars\)/).test(await slotText(page)),
      { timeoutMs: ANSWER_MS, label: 'Tutor received the picture inline' });
    const found = await waitUntil(() => {
      const f = findLessonDir('/pages/pictures.html');
      return f?.lesson.library?.[0]?.titleSource && f.lesson.library[0].titleSource !== 'auto' ? f : null;
    }, { timeoutMs: ANSWER_MS, label: 'auto title saved' });
    const lib1 = found.lesson.library[0];
    assert.equal(lib1.handle, '@pic-1');
    if (!useRealClaude) assert.equal(lib1.title, 'Fake figure from turn 1');
    const d1 = found.lesson.doubts[0];
    assert.deepEqual(d1.anchor.picture.svgLabels, ['Encoder block diagram', 'Tokens', 'Attention', 'FFN']);
    assert.ok(!fs.readFileSync(path.join(found.dir, 'lesson.json'), 'utf8').includes('data:image/png'));
    const png1 = `data:image/png;base64,${fs.readFileSync(path.join(found.dir, 'pictures', 'pic-1.png')).toString('base64')}`;
    const tokens = await pixelAt(panel, png1, Math.round(30 * dpr), Math.round(50 * dpr));
    assert.deepEqual([tokens.w, tokens.h], [Math.round(320 * dpr), Math.round(140 * dpr)], 'captureVisibleTab crop is exactly the SVG');
    assert.ok(near(tokens.px, [0xff, 0xe0, 0x8a]), `crop shows the Tokens box (got ${tokens.px})`);
    await waitUntil(async () => (await regionBoxes(page)).some((b) => b.label.startsWith('@pic-1 · ')), { label: 'region label with handle and title' });
    console.log(`✓ Element picker: captureVisibleTab crop ${tokens.w}x${tokens.h} @${dpr}x, SVG labels, inline image block, @pic-1 "${lib1.title}"`);

    // 2. Snip box over the red bar of the canvas chart.
    await page.evaluate(() => document.getElementById('chart').scrollIntoView({ block: 'center' }));
    await startFromPanel(panel, page, 'picture-snip');
    const chart = await rectOf(page, '#chart');
    await page.mouse.move(chart.x + 205, chart.y + 40);
    await page.mouse.down();
    await page.mouse.move(chart.x + 230, chart.y + 90, { steps: 4 });
    await page.mouse.move(chart.x + 255, chart.y + 130, { steps: 4 });
    await page.mouse.up();
    await askInDraft(page, 'chart-wrap', 'Why is this bar tallest?');
    const f2 = await waitUntil(() => {
      const f = findLessonDir('/pages/pictures.html');
      return f?.lesson.doubts?.[1]?.turns?.[0]?.st === 'done' ? f : null;
    }, { timeoutMs: ANSWER_MS, label: 'snip doubt answered' });
    const d2 = f2.lesson.doubts[1];
    assert.equal(d2.anchor.picture.mode, 'snip');
    assert.equal(d2.anchor.picture.elementKind, 'canvas');
    const png2 = `data:image/png;base64,${fs.readFileSync(path.join(f2.dir, 'pictures', 'pic-2.png')).toString('base64')}`;
    const red = await pixelAt(panel, png2, Math.round(25 * dpr), Math.round(45 * dpr));
    assert.deepEqual([red.w, red.h], [Math.round(50 * dpr), Math.round(90 * dpr)]);
    assert.ok(near(red.px, [0xdd, 0x22, 0x22]), `snip shows the red bar (got ${red.px})`);
    console.log('✓ Snip box over canvas chart: crop and relative box saved');

    // 3. Video frame with playback timestamp.
    await page.evaluate(() => document.getElementById('clip').scrollIntoView({ block: 'center' }));
    await waitUntil(() => page.evaluate(() => document.getElementById('clip').currentTime > 0.3), { label: 'video playing' });
    await startFromPanel(panel, page, 'picture-pick');
    const v = await rectOf(page, '#clip');
    await page.mouse.move(v.x + 100, v.y + 60);
    await page.mouse.click(v.x + 100, v.y + 60);
    await askInDraft(page, 'video-wrap', useRealClaude ? 'What is in this video frame?' : '[ECHO_BLOCKS] what moves here?');
    const f3 = await waitUntil(() => {
      const f = findLessonDir('/pages/pictures.html');
      return f?.lesson.doubts?.[2]?.turns?.[0]?.st === 'done' ? f : null;
    }, { timeoutMs: ANSWER_MS, label: 'video doubt answered' });
    const d3 = f3.lesson.doubts[2];
    assert.ok(d3.anchor.picture.videoTime > 0.3, `video timestamp recorded (${d3.anchor.picture.videoTime})`);
    if (!useRealClaude) {
      const a = d3.turns[0].a;
      const echo = JSON.parse(a.slice(a.indexOf('{')));
      assert.equal(echo.blocks[echo.blocks.length - 2].type, 'image');
      assert.match(echo.blocks[echo.blocks.length - 1].text, /Video timestamp: 0:\d\d\.\d/);
    }
    console.log(`✓ Video frame: timestamp ${d3.anchor.picture.videoTime}s recorded and sent with the image`);

    // 4. Reopen: regions redraw over each element and the cards open beneath them.
    await page.reload({ waitUntil: 'load' });
    await waitUntil(async () => (await regionBoxes(page)).length === 3, { label: 'three regions after reload' });
    await page.evaluate(() => document.getElementById('chart').scrollIntoView({ block: 'center' }));
    await new Promise((r) => setTimeout(r, 200));
    const chart2 = await rectOf(page, '#chart');
    const box2 = (await regionBoxes(page)).find((b) => b.id === d2.id);
    assert.ok(box2 && Math.abs(box2.x - (chart2.x + 205)) < 1.5 && Math.abs(box2.w - 50) < 1.5 && Math.abs(box2.h - 90) < 1.5, 'snip region redrawn at saved offset/size');
    await waitUntil(async () => JSON.stringify(await slotsAfter(page)) === JSON.stringify(['chart-wrap', 'svg-fig', 'video-wrap']), { label: 'cards reopen beneath their pictures' });
    console.log('✓ Reopen redraws picture regions and inline cards');

    // 5. Missing element -> panel fallback with the saved picture.
    await page.evaluate(() => window.removeChart());
    await waitUntil(() => panel.evaluate((id) => {
      const card = document.querySelector(`#doubts-section [data-doubt-id="${id}"][data-surface="panel"]`);
      const img = card?.querySelector('img[data-ds-picture="1"]');
      return !!(card?.querySelector('[data-fallback-reason="unmounted"]') && img?.naturalWidth > 0);
    }, d2.id), { label: 'missing element falls back to the panel with the saved picture' });
    await waitUntil(async () => !(await regionBoxes(page)).some((b) => b.id === d2.id), { label: 'region removed' });
    console.log('✓ Missing element falls back to the side panel with the saved picture');

    assert.deepEqual(pageErrors, []);
    console.log('\nALL PICTURE ANCHOR E2E CHECKS PASSED!');
  } finally {
    await launched.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
