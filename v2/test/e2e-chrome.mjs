// Local real-Chrome unpacked-extension E2E suite for Doubt Stack v2.
// Launches real Google Chrome with the unpacked /v2/extension/ loaded, connects through
// the real com.doubtstack.helper native messaging host installed into a throwaway profile,
// and verifies Milestone 1, strict CSP, clipped/removing fallbacks, editors/canvas,
// nested srcdoc frame, and extension-owned approval security end-to-end.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EXT_DIR,
  startFixtureServer,
  loadPlaywrightCore,
  waitUntil,
} from './lib.mjs';

const EXT_ID = 'hjldkmglnhlbpblgfmcfpeaebjpcdooi';

async function altClickText(frameOrPage, selector, substring, { inShadow = false } = {}) {
  const pt = await frameOrPage.evaluate(({ sel, sub, inSh }) => {
    const findInRoot = (root) => {
      const el = root.querySelector(sel);
      if (!el) return null;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const idx = n.data.indexOf(sub);
        if (idx >= 0) {
          const r = document.createRange();
          r.setStart(n, idx);
          r.setEnd(n, idx + Math.min(sub.length, 6));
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

  assert.ok(pt, `Could not find "${substring}" inside ${selector}`);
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
  const pw = await loadPlaywrightCore();
  const server = await startFixtureServer();
  const profileDir = process.env.DS_CHROME_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-chrome-prof-'));
  const chromeBin = process.env.CHROME_PATH || undefined;
  const useRealClaude = process.env.DS_REAL_CLAUDE === '1';

  const context = await pw.chromium.launchPersistentContext(profileDir, {
    headless: false,
    executablePath: chromeBin,
    channel: chromeBin ? undefined : 'chrome',
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  try {
    // Wait for extension MV3 service worker
    let sw = context.serviceWorkers().find((w) => w.url().includes(EXT_ID));
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', {
        predicate: (w) => w.url().includes(EXT_ID),
        timeout: 15000,
      });
    }
    console.log('✓ Extension service worker active:', sw.url());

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
      const ans = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('[data-ds-answer="1"]');
      return ans && ans.textContent.trim().length > 20 && !ans.textContent.includes('Thinking');
    }), { timeoutMs: useRealClaude ? 45000 : 12000, label: 'root answer streamed' });

    // Nested Doubt inside Shadow DOM answer
    await altClickText(page, '[data-ds-answer="1"]', ' ', { inShadow: true });
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-nested textarea')), { label: 'nested draft card' });
    await page.keyboard.type('Clarify that nested point in one sentence.');
    await page.keyboard.press('Enter');

    await waitUntil(() => page.evaluate(() => {
      const ans = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-nested [data-ds-answer="1"]');
      return ans && ans.textContent.trim().length > 15 && !ans.textContent.includes('Thinking');
    }), { timeoutMs: useRealClaude ? 45000 : 12000, label: 'nested answer streamed' });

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

    // 3. Clipped container -> automatic fallback to side panel
    await page.goto(`${server.baseUrl}/pages/clipped.html`, { waitUntil: 'load' });
    await altClickText(page, '#clipped-p', 'fixed-height row');
    await waitUntil(async () => {
      const slots = await page.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      const count = await panel.locator('#draft-section [data-fallback-reason="clipped"]').count();
      return slots === 0 && count === 1;
    }, { label: 'clipped fallback in panel' });
    await panel.locator('#draft-section button:has-text("Cancel")').click();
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
    console.log('✓ Host DOM removal (5x) automatic fallback passed');

    // 5. Editors & canvas route directly to side panel
    await page.goto(`${server.baseUrl}/pages/editors.html`, { waitUntil: 'load' });
    await page.bringToFront();
    await altClickText(page, '#monaco-line', 'softmax');
    await waitUntil(async () => (await panel.locator('#draft-section [data-fallback-reason="code-editor"]').count()) === 1);
    await panel.locator('#draft-section button:has-text("Cancel")').click();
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
    await context.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
