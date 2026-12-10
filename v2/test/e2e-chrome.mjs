// Local real-Chrome unpacked-extension E2E suite for Doubt Stack v2.
// Launches real Google Chrome with --enable-unsafe-extension-debugging and loads /v2/extension/
// via CDP Extensions.loadUnpacked (required on Chrome 137+ where --load-extension was removed),
// connects through the real com.doubtstack.helper native messaging host installed into a
// throwaway profile, and verifies Milestone 1, strict CSP, clipped/removing fallbacks,
// editors/canvas, nested srcdoc frame, and extension-owned approval security end-to-end.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  EXT_DIR,
  startFixtureServer,
  loadPlaywrightCore,
  waitUntil,
} from './lib.mjs';

const EXT_ID = 'hjldkmglnhlbpblgfmcfpeaebjpcdooi';

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find Google Chrome binary. Set CHROME_PATH=/path/to/google-chrome.');
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function launchChromeWithExtension({ profileDir, headless }) {
  const pw = await loadPlaywrightCore();
  const chromeBin = findChromeBinary();
  const debugPort = await getFreePort();
  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${debugPort}`,
    '--enable-unsafe-extension-debugging',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--window-size=1360,900',
  ];
  if (headless) args.push('--headless=new');

  const chrome = spawn(chromeBin, [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  chrome.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

  await waitUntil(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      return r.ok;
    } catch {
      return false;
    }
  }, { timeoutMs: 15000, intervalMs: 150, label: 'Chrome DevTools endpoint' });

  const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: EXT_DIR });
  assert.equal(id, EXT_ID, `Expected extension ID ${EXT_ID}, got ${id}`);
  const context = browser.contexts()[0];

  return {
    chrome,
    browser,
    cdp,
    context,
    id,
    get stderr() { return stderr; },
    async close() {
      await browser.close().catch(() => {});
      if (chrome.exitCode === null) {
        const exited = new Promise((resolve) => chrome.once('exit', resolve));
        try { chrome.kill('SIGTERM'); } catch {}
        await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
        if (chrome.exitCode === null) {
          try { chrome.kill('SIGKILL'); } catch {}
        }
      }
    },
  };
}

async function altClickText(frameOrPage, selector, substring, { inShadow = false } = {}) {
  const pt = await frameOrPage.evaluate(({ sel, sub, inSh }) => {
    const findInRoot = (root) => {
      const el = root.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        let idx = -1;
        let len = 4;
        if (sub) {
          idx = n.data.indexOf(sub);
          len = Math.min(sub.length, 6);
        } else {
          const m = /[A-Za-z]{4,}/.exec(n.data);
          if (m) { idx = m.index; len = 4; }
        }
        if (idx >= 0) {
          const r = document.createRange();
          r.setStart(n, idx);
          r.setEnd(n, Math.min(n.data.length, idx + len));
          const rect = r.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          }
        }
      }
      const b = el.getBoundingClientRect();
      return { x: b.left + Math.min(20, b.width / 2), y: b.top + Math.min(12, b.height / 2) };
    };
    if (inSh) {
      const slot = document.querySelector('doubt-stack-slot');
      return slot?.shadowRoot ? findInRoot(slot.shadowRoot) : null;
    }
    return findInRoot(document);
  }, { sel: selector, sub: substring, inSh: inShadow });

  assert.ok(pt, `Could not find "${substring || '<word>'}" inside ${selector}`);
  const page = typeof frameOrPage.page === 'function' ? frameOrPage.page() : frameOrPage;
  let x = pt.x, y = pt.y;
  if (typeof frameOrPage.frameElement === 'function') {
    const fe = await frameOrPage.frameElement();
    const box = await fe.boundingBox();
    x += box.x;
    y += box.y;
  }
  await page.keyboard.down('Alt');
  try {
    await page.mouse.click(x, y);
  } finally {
    await page.keyboard.up('Alt');
  }
}

async function run() {
  const server = await startFixtureServer();
  const profileDir = process.env.DS_CHROME_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-chrome-prof-'));
  const useRealClaude = process.env.DS_REAL_CLAUDE === '1';
  const headless = process.env.HEADED !== '1';

  const launched = await launchChromeWithExtension({ profileDir, headless });
  const { context } = launched;

  try {
    console.log(`✓ Loaded unpacked extension ${launched.id} via CDP (${headless ? 'headless=new' : 'headed'})`);

    // Open extension-owned panel.html tab to inspect panel state and real tool approvals
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${EXT_ID}/panel.html`, { waitUntil: 'load' });

    // 1. Milestone 1: Alt+click -> Shadow DOM card -> nested Doubt -> reload persistence
    const page = await context.newPage();
    await page.goto(`${server.baseUrl}/pages/article.html`, { waitUntil: 'load' });
    await page.bringToFront();

    await altClickText(page, '#link-p', 'representation subspaces');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')), { label: 'inline Shadow DOM draft card' });
    await page.keyboard.type('Explain multi-head representation subspaces briefly.');
    await page.keyboard.press('Enter');

    await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const ans = root?.querySelector('[data-ds-answer="1"]');
      const busy = [...(root?.querySelectorAll('button') || [])].some((b) => b.textContent.trim() === 'Stop');
      return ans && !busy && ans.textContent.trim().length > 20;
    }), { timeoutMs: useRealClaude ? 60000 : 12000, label: 'root answer streamed' });

    // Nested Doubt inside Shadow DOM answer
    await altClickText(page, '[data-ds-answer="1"]', '', { inShadow: true });
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-nested textarea')), { label: 'nested draft card' });
    await page.keyboard.type('Clarify that nested point in one sentence.');
    await page.keyboard.press('Enter');

    await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const ans = root?.querySelector('.ds-nested [data-ds-answer="1"]');
      const busy = [...(root?.querySelectorAll('button') || [])].some((b) => b.textContent.trim() === 'Stop');
      return ans && !busy && ans.textContent.trim().length > 15;
    }), { timeoutMs: useRealClaude ? 60000 : 12000, label: 'nested answer streamed' });

    // Reload -> both Doubts reopen intact!
    await page.reload({ waitUntil: 'load' });
    await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return root && root.querySelectorAll('[data-ds-answer="1"]').length >= 2;
    }), { label: 'reopened root + nested Doubts after reload' });
    console.log('✓ Milestone 1 passed (inline Shadow DOM + nested Doubt + reload persistence)');

    // 2. Strict CSP page
    await page.goto(`${server.baseUrl}/pages/strict-csp.html`, { waitUntil: 'load' });
    await altClickText(page, '#csp-p', 'adoptedStyleSheets');
    const cspStyles = await waitUntil(() => page.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      const card = slot?.shadowRoot?.querySelector('.ds-card');
      return card ? { display: getComputedStyle(slot).display, bg: getComputedStyle(card).backgroundColor } : null;
    }));
    assert.equal(cspStyles.display, 'flow-root');
    assert.notEqual(cspStyles.bg, 'rgba(0, 0, 0, 0)');
    console.log('✓ Strict CSP Shadow DOM styling passed');
    if (!useRealClaude) {
      const draft = page.locator('doubt-stack-slot textarea[data-input-key="draft"]');
      await draft.fill('[MATH_STREAM] Explain math.'); await draft.press('Enter');
      await waitUntil(() => page.locator('doubt-stack-slot .katex').count().then(n => n === 3), { label: 'strict-CSP math with actual extension scripts' });
      const fontStatus = await page.evaluate(async () => {
        const root = document.querySelector('doubt-stack-slot').shadowRoot;
        await document.fonts.ready;
        const family = getComputedStyle(root.querySelector('.katex')).fontFamily;
        const faces = [...document.fonts].filter(f => f.family.includes('KaTeX'));
        return { family, strutHeight: parseFloat(getComputedStyle(root.querySelector('.strut')).height), loaded: faces.some(f => f.status === 'loaded'), failed: faces.filter(f => f.status === 'error').map(f => f.family) };
      });
      assert.match(fontStatus.family, /KaTeX_Main/);
      assert.equal(fontStatus.loaded, true, JSON.stringify(fontStatus));
      assert.deepEqual(fontStatus.failed, []);
      assert.ok(fontStatus.strutHeight > 0, 'KaTeX inline formula metrics survive strict style CSP');
      console.log('✓ Strict CSP KaTeX rendering and bundled font loading passed');
    }

    // 3. Clipped container -> automatic fallback to side panel
    await page.goto(`${server.baseUrl}/pages/clipped.html`, { waitUntil: 'load' });
    await altClickText(page, '#clipped-p', 'fixed-height row');
    await waitUntil(async () => {
      const slots = await page.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      const count = await panel.locator('#draft-section [data-fallback-reason="clipped"]').count();
      return slots === 0 && count === 1;
    }, { label: 'clipped fallback in panel' });
    await panel.locator('#draft-section button:has-text("Cancel")').click();
    await waitUntil(async () => (await panel.locator('#draft-section textarea').count()) === 0);
    console.log('✓ Clipped container automatic fallback passed');

    // 4. Host removing card 5x -> automatic fallback preserving live draft
    await page.goto(`${server.baseUrl}/pages/hostile.html`, { waitUntil: 'load' });
    await page.bringToFront();
    await altClickText(page, '#hostile-p', 'frequently tears down');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await page.keyboard.type('Draft survives 5 host removals');
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => window.removeCardOnce());
      await new Promise((r) => setTimeout(r, 60));
    }
    const preserved = await waitUntil(async () => {
      const ta = panel.locator('#draft-section textarea');
      return (await ta.count()) === 1 ? ta.inputValue() : null;
    }, { label: '5-removal fallback draft in panel' });
    assert.equal(preserved, 'Draft survives 5 host removals');
    await panel.locator('#draft-section button:has-text("Cancel")').click();
    await waitUntil(async () => (await panel.locator('#draft-section textarea').count()) === 0);
    console.log('✓ Host DOM removal (5x) automatic fallback passed');

    // 5. Editors & canvas route directly to side panel
    await page.goto(`${server.baseUrl}/pages/editors.html`, { waitUntil: 'load' });
    await page.bringToFront();
    await altClickText(page, '#monaco-line', 'softmax');
    await waitUntil(async () => (await panel.locator('#draft-section [data-fallback-reason="code-editor"]').count()) === 1);
    await panel.locator('#draft-section button:has-text("Cancel")').click();
    await waitUntil(async () => (await panel.locator('#draft-section textarea').count()) === 0);
    console.log('✓ Code editor automatic panel routing passed');

    // 6. Nested srcdoc iframe inline card
    await page.goto(`${server.baseUrl}/pages/nested-frame.html`, { waitUntil: 'load' });
    await page.bringToFront();
    const iframe = page.frames().find((f) => f !== page.mainFrame());
    assert.ok(iframe, 'Expected srcdoc iframe');
    await altClickText(iframe, '#artifact-p', 'sinusoidal encodings');
    await waitUntil(() => iframe.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    console.log('✓ Nested srcdoc frame Shadow DOM card passed');

    // 7. Extension-owned WebFetch approval security (offline fake-claude mode)
    if (!useRealClaude) {
      await page.goto(`${server.baseUrl}/pages/hostile.html`, { waitUntil: 'load' });
      await page.bringToFront();
      await altClickText(page, '#hostile-p', 'frequently tears down');
      await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
      await page.keyboard.type('[PERM:https://docs.example/e2e]');
      await page.keyboard.press('Enter');

      const reqId = await waitUntil(async () => {
        const card = panel.locator('.approval-card');
        return (await card.count()) === 1 ? card.first().getAttribute('data-request-id') : null;
      }, { label: 'WebFetch approval in panel' });

      // Forged postMessage + scripted Shadow DOM clicks must NOT approve!
      await page.evaluate((id) => window.attackForgedPostMessage(id), reqId);
      await page.evaluate(() => window.attackScriptedShadowClicks());
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(await panel.locator('.approval-card').count(), 1, 'Forged page attacks must not approve WebFetch');

      // Real Allow once in panel completes the Turn!
      await panel.locator('.approval-card [data-action="allow-approval"]').click();
      await waitUntil(() => page.evaluate(() => {
        const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
        return txt.includes('Allowed fetch of https://docs.example/e2e');
      }), { label: 'real panel Allow once completed Turn' });
      console.log('✓ Extension-owned approval security passed');
    }

    console.log('\nALL REAL-CHROME E2E CHECKS PASSED!');
  } finally {
    await launched.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
