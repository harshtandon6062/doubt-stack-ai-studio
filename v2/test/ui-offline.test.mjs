// Offline headless-browser test suite for Doubt Stack v2.
// Runs in chrome-headless-shell with REAL DSCoordinator + REAL doubtstack-helper.mjs +
// fake-claude.mjs + REAL extension content scripts + REAL panel.html (strictly enforcing
// the extension-origin panel vs page content-script security boundary).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  EXT_DIR,
  startFixtureServer,
  loadPlaywrightCore,
  findHeadlessChromium,
  spawnHelperPort,
  waitUntil,
} from './lib.mjs';

function loadNodeCoordinator() {
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    TextEncoder,
    crypto: globalThis.crypto,
    URL,
  };
  sandbox.globalThis = sandbox;
  const srcUrlCode = fs.readFileSync(path.join(EXT_DIR, 'source-url.js'), 'utf8');
  const coordCode = fs.readFileSync(path.join(EXT_DIR, 'coordinator.js'), 'utf8');
  vm.runInNewContext(srcUrlCode, sandbox, { filename: 'source-url.js' });
  vm.runInNewContext(coordCode, sandbox, { filename: 'coordinator.js' });
  return { DSSourceUrl: sandbox.DSSourceUrl, DSCoordinator: sandbox.DSCoordinator };
}

const CONTENT_SCRIPTS = [
  'vendor/marked.min.js',
  'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'handoff.js', 'fact-check.js', 'logical-text.js',
  'source-url.js',
  'sentence.js',
  'surface.js',
  'scroll-stability.js', 'shadow-card.js',
  'content.js',
].map((rel) => ({ rel, code: fs.readFileSync(path.join(EXT_DIR, rel), 'utf8') }));

const CONTENT_CSS = fs.readFileSync(path.join(EXT_DIR, 'content.css'), 'utf8');

async function createOfflineHarness() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v2-ui-'));
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const executablePath = findHeadlessChromium();
  const browser = await pw.chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });

  const { DSSourceUrl, DSCoordinator } = loadNodeCoordinator();
  const helperPorts = [];
  let savedSettings = null;
  let activeTabId = 1;
  const tabPages = new Map(); // tabId -> Page
  const panelPages = new Set();
  const pageErrors = [];
  const consoleErrors = [];

  const PANEL_ORIGIN_URL = 'chrome-extension://hjldkmglnhlbpblgfmcfpeaebjpcdooi/panel.html';

  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    connectNative: () => {
      const port = spawnHelperPort({ dataDir });
      helperPorts.push(port);
      return port;
    },
    getLastError: () => 'Helper exited',
    isPanelSender: (sender) => !sender?.tab && typeof sender?.url === 'string' && sender.url.startsWith(PANEL_ORIGIN_URL),
    getActiveTabId: () => activeTabId,
    sendToTab: (tabId, msg) => {
      const page = tabPages.get(tabId);
      if (!page || page.isClosed()) return;
      for (const frame of page.frames()) {
        frame.evaluate((m) => { globalThis.__dsDeliver?.(m); }, msg).catch(() => {});
      }
    },
    sendToPanels: (msg) => {
      for (const p of panelPages) {
        if (!p.isClosed()) {
          p.evaluate((m) => { globalThis.__dsDeliver?.(m); }, msg).catch(() => {});
        }
      }
    },
    loadSettings: async () => savedSettings,
    saveSettings: async (s) => { savedSettings = { ...s }; },
  });

  try {
    await coordinator.init();
    await waitUntil(() => coordinator.state.helper?.helperVersion === 2, { label: 'helper hello' });
  } catch (e) {
    for (const p of helperPorts) p.disconnect();
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
    throw e;
  }

  // Bridge content-script messages from a Playwright page (including nested srcdoc frames).
  async function attachTab(page, tabId) {
    tabPages.set(tabId, page);
    activeTabId = tabId;

    const frameIds = new WeakMap();
    let nextFrameId = 1;
    function getFrameId(frame) {
      if (frame === page.mainFrame()) return 0;
      if (!frameIds.has(frame)) frameIds.set(frame, nextFrameId++);
      return frameIds.get(frame);
    }

    page.on('pageerror', (err) => pageErrors.push(`[tab ${tabId}] ${err.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[tab ${tabId}] ${m.text()}`);
    });

    await page.exposeBinding('__dsHostSend', async ({ frame }, msg) => {
      const fid = getFrameId(frame);
      const topUrl = page.url();
      let topTitle = topUrl;
      try { topTitle = await page.title(); } catch {}
      // Content script sender ALWAYS carries sender.tab -> coordinator blocks permission.reply!
      return coordinator.handleMessage(msg, {
        tab: { id: tabId, windowId: 1, url: topUrl, title: topTitle },
        frameId: fid,
        url: frame.url(),
      });
    });

    const shimCode = `
      (() => {
        if (globalThis.__dsContentShim) return;
        globalThis.__dsContentShim = true;
        const listeners = [];
        globalThis.__dsDeliver = (msg) => {
          let out;
          for (const fn of listeners) {
            try { fn(msg, {}, (r) => { out = r; }); } catch {}
          }
          return out;
        };
        globalThis.chrome = {
          runtime: {
            sendMessage: (msg) => globalThis.__dsHostSend(msg),
            onMessage: { addListener: (fn) => listeners.push(fn) },
          },
        };
      })();
    `;

    async function injectIntoFrame(frame) {
      try {
        const u = frame.url();
        if (!u || u === 'about:blank' && frame === page.mainFrame()) return;
        await frame.evaluate(shimCode);
        // Inject highlight CSS via adoptedStyleSheets so even strict-csp.html works cleanly
        await frame.evaluate((css) => {
          try {
            if (Array.isArray(document.adoptedStyleSheets)) {
              const s = new CSSStyleSheet();
              s.replaceSync(css);
              document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
            }
          } catch {}
        }, CONTENT_CSS);
        for (const s of CONTENT_SCRIPTS) {
          await frame.evaluate(s.code);
        }
      } catch {}
    }

    page.on('load', async () => {
      for (const f of page.frames()) await injectIntoFrame(f);
    });

    return {
      tabId,
      page,
      async goto(urlPath) {
        await page.goto(`${server.baseUrl}${urlPath}`, { waitUntil: 'load' });
        for (const f of page.frames()) await injectIntoFrame(f);
        await new Promise((r) => setTimeout(r, 120));
      },
      async reload() {
        await page.reload({ waitUntil: 'load' });
        for (const f of page.frames()) await injectIntoFrame(f);
        await new Promise((r) => setTimeout(r, 150));
      },
      async triggerSelectionCapture(frame = page.mainFrame()) {
        return frame.evaluate(() => globalThis.__dsDeliver?.({ type: 'capture-selection' }));
      },
    };
  }

  // Open REAL panel.html in the same browser context, bound with panel-origin sender.
  async function openPanel() {
    const panel = await context.newPage();
    panelPages.add(panel);
    panel.on('pageerror', (err) => pageErrors.push(`[panel] ${err.message}`));
    panel.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[panel] ${m.text()}`);
    });

    await panel.exposeBinding('__dsPanelSend', async (_src, msg) => {
      // Strictly extension-origin panel sender (no sender.tab, URL matches PANEL_ORIGIN_URL)
      return coordinator.handleMessage(msg, { url: PANEL_ORIGIN_URL });
    });

    await panel.exposeBinding('__dsQueryActiveTab', async () => {
      const p = tabPages.get(activeTabId);
      if (!p || p.isClosed()) return [];
      let title = p.url();
      try { title = await p.title(); } catch {}
      return [{ id: activeTabId, windowId: 1, url: p.url(), title }];
    });

    await panel.addInitScript(() => {
      const listeners = [];
      globalThis.__dsDeliver = (msg) => {
        for (const fn of listeners) {
          try { fn(msg, {}, () => {}); } catch {}
        }
      };
      globalThis.chrome = {
        runtime: {
          sendMessage: (msg) => globalThis.__dsPanelSend(msg),
          onMessage: { addListener: (fn) => listeners.push(fn) },
        },
        tabs: {
          query: () => globalThis.__dsQueryActiveTab(),
          onActivated: { addListener: () => {} },
          onUpdated: { addListener: () => {} },
        },
      };
    });

    await panel.goto(`${server.baseUrl}/ext/panel.html`, { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 100));
    return panel;
  }

  async function setActiveTab(tabId) {
    activeTabId = tabId;
    coordinator.broadcastPanels(tabId);
    await new Promise((r) => setTimeout(r, 80));
  }

  return {
    dataDir,
    server,
    browser,
    context,
    coordinator,
    helperPorts,
    pageErrors,
    consoleErrors,
    attachTab,
    openPanel,
    setActiveTab,
    async close() {
      const exits = helperPorts.map((p) => {
        if (p.child.exitCode !== null) return Promise.resolve();
        const done = new Promise((resolve) => p.child.once('exit', resolve));
        p.disconnect();
        return Promise.race([done, new Promise((r) => setTimeout(r, 500))]);
      });
      await Promise.all(exits);
      await browser.close().catch(() => {});
      await server.close().catch(() => {});
      try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    },
  };
}

// Alt+click a specific text substring inside an element (even inside a nested frame or ShadowRoot).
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

// =====================================================================
// 1. Milestone 1: Alt+click -> Shadow DOM card -> nested Doubt -> reload
// =====================================================================
test('1. Milestone 1: live Shadow DOM card, nested Doubt inside Shadow DOM answer, zero keystroke leak, and reload persistence', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    const panel = await h.openPanel();
    await tab1.goto('/pages/article.html');

    // Alt+click sentence on article page
    await altClickText(p1, '#link-p', 'representation subspaces');

    // Wait for inline Shadow DOM draft card
    await waitUntil(() => p1.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      return slot?.shadowRoot?.querySelector('textarea[data-input-key="draft"]') != null;
    }), { label: 'inline draft card mounted' });

    // Reset host key log after opening card (opening used Alt), then type inside Shadow DOM;
    // host composer & host key listener must receive ZERO keystrokes!
    await p1.evaluate(() => { window.__hostKeys = []; });
    await p1.keyboard.type('Explain multi-head subspaces.');
    const leak = await p1.evaluate(() => ({
      hostKeys: window.__hostKeys,
      hostComposerVal: document.getElementById('host-composer').value,
      cardVal: document.querySelector('doubt-stack-slot').shadowRoot.querySelector('textarea[data-input-key="draft"]').value,
    }));
    assert.equal(leak.cardVal, 'Explain multi-head subspaces.');
    assert.equal(leak.hostComposerVal, '');
    assert.deepEqual(leak.hostKeys, []);

    // Press Enter to submit Doubt
    await p1.keyboard.press('Enter');

    // Wait for Tutor answer to finish streaming into Shadow DOM card
    const rootAnswer = await waitUntil(() => p1.evaluate(() => {
      const ans = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('[data-ds-answer="1"]');
      return ans && ans.textContent.includes('clear anchor for nested doubts') ? ans.textContent : null;
    }), { label: 'root Doubt answer streamed in Shadow DOM' });
    assert.match(rootAnswer, /Explain multi-head subspaces/);

    // Alt+click a sentence INSIDE the Shadow DOM answer -> opens nested Doubt inside the card!
    await altClickText(p1, '[data-ds-answer="1"]', 'clear anchor for nested doubts', { inShadow: true });

    await waitUntil(() => p1.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      return slot?.shadowRoot?.querySelector('.ds-nested textarea[data-input-key="draft"]') != null;
    }), { label: 'nested Doubt draft inside Shadow DOM' });

    await p1.keyboard.type('Go deeper on nested sentence.');
    await p1.keyboard.press('Enter');

    await waitUntil(() => p1.evaluate(() => {
      const nestedAns = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-nested [data-ds-answer="1"]');
      return nestedAns && nestedAns.textContent.includes('Go deeper on nested sentence');
    }), { label: 'nested Doubt answer streamed' });

    // Switch to another tab, then switch back & reload article.html -> both Doubts reopen intact!
    const p2 = await h.context.newPage();
    const tab2 = await h.attachTab(p2, 2);
    await tab2.goto('/pages/quirks.html');
    await h.setActiveTab(1);
    await tab1.reload();

    const reopened = await waitUntil(() => p1.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      const rootA = slot?.shadowRoot?.querySelector('[data-ds-answer="1"]')?.textContent || '';
      const nestedA = slot?.shadowRoot?.querySelector('.ds-nested [data-ds-answer="1"]')?.textContent || '';
      const rootQ = slot?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      if (rootA.includes('Explain multi-head subspaces') && nestedA.includes('Go deeper on nested sentence')) {
        return { rootA, nestedA, rootQ };
      }
      return null;
    }), { label: 'reopened root + nested Doubts after reload' });

    assert.match(reopened.rootQ, /multi-head attention layers/);
    assert.match(reopened.nestedA, /Go deeper on nested sentence/);

    // Panel also sees the Lesson
    const panelText = await panel.locator('#doubts-section').textContent();
    assert.match(panelText, /Doubt 1/);
    assert.match(panelText, /Doubt 1\.1/);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 2. Anchoring rules: link non-nav, abbreviations, <li> before nested <ul>,
//    <pre> line-by-line, actively streaming short <p>, DOM quirks, selection
// =====================================================================
test('2. Anchoring rules: link non-nav, e.g./Fig. 3, <li> before nested <ul>, <pre> line-by-line, streaming <p>, quirks, selection', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    await tab1.goto('/pages/article.html');

    // 2a. Alt+click link does NOT navigate
    await altClickText(p1, '#target-link', 'multi-head');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')));
    const navCheck = await p1.evaluate(() => ({
      linkClicked: window.__linkClicked,
      path: location.pathname,
      quote: document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '',
    }));
    assert.equal(navCheck.linkClicked, false);
    assert.equal(navCheck.path, '/pages/article.html');
    assert.match(navCheck.quote, /multi-head attention layers/);

    // 2b. Abbreviations (e.g., Fig. 3, 3.14) stay intact in a single sentence
    await altClickText(p1, '#abbrev-p', 'Fig. 3');
    const abbrevQuote = await waitUntil(() => p1.evaluate(() => {
      const q = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      return q.includes('Fig. 3') ? q : null;
    }));
    assert.match(abbrevQuote, /e\.g\. positional offsets in Fig\. 3 where alpha is 3\.14/);
    assert.ok(!abbrevQuote.includes('layer normalization'), 'Should not include the second sentence');

    // 2c. <li> with nested <ul>: host placed INSIDE <li> directly BEFORE nested <ul>
    await altClickText(p1, '#nested-li', 'softmax saturation');
    const liPlacement = await waitUntil(() => p1.evaluate(() => {
      const li = document.getElementById('nested-li');
      const ul = document.getElementById('nested-ul');
      const slot = li.querySelector(':scope > doubt-stack-slot');
      if (!slot) return null;
      return { parentId: slot.parentElement.id, nextId: slot.nextElementSibling?.id };
    }), { label: 'card inside <li> before nested <ul>' });
    assert.equal(liPlacement.parentId, 'nested-li');
    assert.equal(liPlacement.nextId, 'nested-ul');

    // 2d. Short <pre> anchors line-by-line regardless of length
    await altClickText(p1, '#code-block', 'const beta');
    const codeQuote = await waitUntil(() => p1.evaluate(() => {
      const q = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      return q.includes('beta') ? q : null;
    }));
    assert.equal(codeQuote, '“const beta = 2;”');

    // 2e. Selection capture (context-menu / Alt+Shift+D path)
    await p1.evaluate(() => {
      const el = document.querySelector('#abbrev-p');
      const r = document.createRange();
      const tn = el.firstChild;
      const idx = tn.data.indexOf('positional offsets');
      r.setStart(tn, idx);
      r.setEnd(tn, idx + 'positional offsets'.length);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await tab1.triggerSelectionCapture();
    const selQuote = await waitUntil(() => p1.evaluate(() => {
      const q = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      return q === '“positional offsets”' ? q : null;
    }));
    assert.equal(selQuote, '“positional offsets”');

    // 2f. Actively streaming short paragraph is NOT taken whole
    await tab1.goto('/pages/streaming.html');
    await new Promise((r) => setTimeout(r, 380)); // let tokens stream in
    await altClickText(p1, '#stream-p', 'First streaming');
    const streamQuote = await waitUntil(() => p1.evaluate(() => {
      const q = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      return q.includes('First streaming') ? q : null;
    }));
    assert.equal(streamQuote, '“First streaming sentence.”', 'Streaming short paragraph must split by sentence, not take whole block');

    // 2g. Quirks: skip mid-sentence <style>, .katex-mathml, and hidden copy before visible copy
    await tab1.goto('/pages/quirks.html');
    await altClickText(p1, '#style-mid-p', 'embedded style');
    const cleanQuote = await waitUntil(() => p1.evaluate(() => {
      const q = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-quote')?.textContent || '';
      return q.includes('Clean visible text') ? q : null;
    }));
    assert.ok(!cleanQuote.includes('.ignored-rule'), 'Must skip <style> content');
    assert.ok(!cleanQuote.includes('ignored mathml'), 'Must skip .katex-mathml');

    // Hidden copy check: ask on #visible-target, reload, ensure slot mounts after visible #visible-target (not hidden div!)
    await altClickText(p1, '#visible-target', 'Repeated target');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('Hidden copy check');
    await p1.keyboard.press('Enter');
    await waitUntil(() => p1.evaluate(() => document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent?.includes('Hidden copy check')));
    const prevId = await p1.evaluate(() => document.querySelector('doubt-stack-slot').previousElementSibling?.id);
    assert.equal(prevId, 'visible-target');

    // SPA pushState clears mounted cards for the new chat URL
    await p1.click('#spa-switch');
    await waitUntil(() => p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length === 0), { label: 'SPA switch clears old cards' });
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 3. Shadow DOM isolation: strict CSP + :host flow-root + dark theme
// =====================================================================
test('3. Shadow DOM isolation: strict CSP (style-src none), :host flow-root, and dark background luminance theme', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    await tab1.goto('/pages/strict-csp.html');

    await altClickText(p1, '#csp-p', 'adoptedStyleSheets');
    const styles = await waitUntil(() => p1.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      if (!slot || !slot.shadowRoot) return null;
      const card = slot.shadowRoot.querySelector('.ds-card');
      if (!card) return null;
      return {
        hostDisplay: getComputedStyle(slot).display,
        cardBg: getComputedStyle(card).backgroundColor,
        cardRadius: getComputedStyle(card).borderRadius,
        adoptedCount: slot.shadowRoot.adoptedStyleSheets.length,
        inlineStyleTags: slot.shadowRoot.querySelectorAll('style').length,
      };
    }));
    assert.equal(styles.hostDisplay, 'flow-root');
    assert.equal(styles.adoptedCount, 2);
    assert.equal(styles.inlineStyleTags, 0);
    assert.notEqual(styles.cardBg, 'rgba(0, 0, 0, 0)');
    assert.equal(styles.cardRadius, '10px');

    // Dark host surface matching on article.html (#dark-band)
    await tab1.goto('/pages/article.html');
    await altClickText(p1, '#dark-p', 'luminance detection');
    const isDark = await waitUntil(() => p1.evaluate(() => {
      const card = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-card');
      return card ? card.classList.contains('ds-dark') : null;
    }));
    assert.equal(isDark, true);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 4. Host removals (1-4x reinsert, 5th fallback), clipping, virtualized row
// =====================================================================
test('4. Reinsertion (1-4x), 5th-removal auto-fallback with live draft/stream, clipping fallback, and virtualized row restore', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    const panel = await h.openPanel();
    await tab1.goto('/pages/hostile.html');

    // 4a. Host removes card 1-4 times -> reinserts promptly preserving typed text + caret
    await altClickText(p1, '#hostile-p', 'frequently tears down');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('Unsaved draft text!');

    for (let i = 1; i <= 4; i++) {
      const removed = await p1.evaluate(() => window.removeCardOnce());
      assert.equal(removed, true, `Removal #${i} should find slot`);
      const restoredVal = await waitUntil(() => p1.evaluate(() => {
        const ta = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]');
        return ta?.isConnected ? ta.value : null;
      }), { label: `reinsertion #${i}` });
      assert.equal(restoredVal, 'Unsaved draft text!');
    }

    // 4b. 5th removal within 30s -> automatic fallback to side panel with exact typed draft preserved!
    await p1.evaluate(() => window.removeCardOnce());
    const panelDraftVal = await waitUntil(async () => {
      const slotCount = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      if (slotCount !== 0) return null;
      const ta = panel.locator('#draft-section textarea');
      if ((await ta.count()) === 0) return null;
      return ta.inputValue();
    }, { label: '5th removal auto-fallback to panel' });
    assert.equal(panelDraftVal, 'Unsaved draft text!');
    const reasonText = await panel.locator('#draft-section [data-fallback-reason="removed"]').textContent();
    assert.match(reasonText, /kept clearing the inline card/i);

    // Cancel that draft, then test 5th removal MID-STREAM preserves active Turn without starting a second Turn!
    await panel.locator('#draft-section button:has-text("Cancel")').click();
    await waitUntil(async () => (await panel.locator('#draft-section textarea').count()) === 0);

    await altClickText(p1, '#hostile-p', 'hydration and reconciliation');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('[SLOW:350] Mid-stream fallback question');
    await p1.keyboard.press('Enter');

    // Wait until streaming begins inline
    await waitUntil(() => p1.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Writing answer') || txt.includes('Starting') || txt.includes('Tutor answer');
    }), { label: 'stream started inline' });

    // Remove 5 times while streaming!
    for (let i = 1; i <= 5; i++) {
      await p1.evaluate(() => window.removeCardOnce());
      await new Promise((r) => setTimeout(r, 40));
    }

    // Wait for stream to complete cleanly inside panel.html with EXACTLY 1 Turn (no duplicate Turn!)
    const panelStreamDone = await waitUntil(async () => {
      const txt = await panel.locator('#doubts-section').textContent();
      return txt && txt.includes('Mid-stream fallback question') && txt.includes('Tutor answer') ? txt : null;
    }, { label: 'mid-stream fallback completed in panel' });
    assert.match(panelStreamDone, /Tutor answer/);

    const lessonAfterStream = [...h.coordinator.cache.values()][0];
    assert.equal(lessonAfterStream.doubts.length, 1);
    assert.equal(lessonAfterStream.doubts[0].turns.length, 1, 'Must NOT start a second Turn on fallback');

    // 4c. Clipped fixed-height overflow:hidden container -> automatic fallback to side panel
    await tab1.goto('/pages/clipped.html');
    await altClickText(p1, '#clipped-p', 'fixed-height row');
    await waitUntil(async () => {
      const reason = await panel.locator('#draft-section [data-fallback-reason="clipped"]').count();
      const slots = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      return reason === 1 && slots === 0;
    }, { label: 'clipped container auto-fallback to panel' });
    await panel.locator('#draft-section button:has-text("Cancel")').click();

    // 4d. Virtualized row unmount -> auto-fallback to panel with saved passage; remount -> restores inline without duplicate Turn!
    await altClickText(p1, '#virt-row', 'unmount when scrolled away');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('Virt row question');
    await p1.keyboard.press('Enter');
    await waitUntil(() => p1.evaluate(() => document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent?.includes('Tutor answer')));

    await p1.evaluate(() => window.unmountVirtRow());
    await waitUntil(async () => {
      const slots = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      const missingDetails = await panel.locator('#doubts-section .passage-details').count();
      return slots === 0 && missingDetails === 1;
    }, { label: 'unmounted virtualized row falls back to panel' });

    await p1.evaluate(() => window.remountVirtRow());
    await waitUntil(() => p1.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Virt row question') && txt.includes('Tutor answer');
    }), { label: 'remounted virtualized row restores inline card' });

    const virtLesson = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/clipped.html`);
    assert.equal(virtLesson.doubts[0].turns.length, 1, 'Remounting row must NOT start a second Turn');
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 5. Code editors, <canvas>, "Always use side panel", nested srcdoc frame
// =====================================================================
test('5. Code editors & canvas route to panel, Always-use-side-panel setting, and nested srcdoc frame inline card', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    const panel = await h.openPanel();
    await tab1.goto('/pages/editors.html');

    // Every unsupported editor + canvas routes straight to side panel (zero inline slots)
    const targets = [
      ['#monaco-line', 'softmax', 'code-editor'],
      ['#cm-line', 'normalize', 'code-editor'],
      ['#cm5-line', 'Math.sqrt', 'code-editor'],
      ['#ace-line', 'causalMask', 'code-editor'],
      ['#diagram-canvas', '', 'canvas'],
    ];
    for (const [sel, sub, expectedReason] of targets) {
      if (sub) {
        await altClickText(p1, sel, sub);
      } else {
        const box = await p1.locator(sel).boundingBox();
        await p1.keyboard.down('Alt');
        try {
          await p1.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } finally {
          await p1.keyboard.up('Alt');
        }
      }
      await waitUntil(async () => {
        const reason = await panel.locator(`#draft-section [data-fallback-reason="${expectedReason}"]`).count();
        const slots = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
        return reason === 1 && slots === 0;
      }, { label: `${sel} routes to panel (${expectedReason})` });
      await panel.locator('#draft-section button:has-text("Cancel")').click();
      await waitUntil(async () => (await panel.locator('#draft-section textarea').count()) === 0);
    }

    // "Always use side panel" setting routes normal pages directly to side panel
    await tab1.goto('/pages/article.html');
    await panel.click('#settings-toggle');
    await panel.check('#always-panel-toggle');
    await new Promise((r) => setTimeout(r, 80));

    await altClickText(p1, '#abbrev-p', 'Fig. 3');
    await waitUntil(async () => {
      const reason = await panel.locator('#draft-section [data-fallback-reason="setting"]').count();
      const slots = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
      return reason === 1 && slots === 0;
    }, { label: 'Always use side panel routes article capture to panel' });

    await panel.locator('#draft-section button:has-text("Cancel")').click();
    await panel.uncheck('#always-panel-toggle');
    await new Promise((r) => setTimeout(r, 80));

    // Nested srcdoc iframe: Alt+click inside srcdoc opens live Shadow DOM card INSIDE that frame & persists under parent Lesson
    await tab1.goto('/pages/nested-frame.html');
    const iframe = p1.frames().find((f) => f !== p1.mainFrame());
    assert.ok(iframe, 'Expected srcdoc child frame');

    await altClickText(iframe, '#artifact-p', 'sinusoidal encodings');
    await waitUntil(() => iframe.evaluate(() => {
      return !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]');
    }), { label: 'Shadow DOM card inside srcdoc iframe' });

    // Top frame must NOT have a duplicate card
    const topSlots = await p1.evaluate(() => document.querySelectorAll('doubt-stack-slot').length);
    assert.equal(topSlots, 0);

    await p1.keyboard.type('Why sinusoidal frequencies?');
    await p1.keyboard.press('Enter');

    await waitUntil(() => iframe.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Why sinusoidal frequencies?') && txt.includes('Tutor answer');
    }), { label: 'srcdoc Doubt answered inline' });

    // Reload nested-frame.html -> saved Doubt reopens inside the srcdoc frame!
    await tab1.reload();
    const iframeAfter = p1.frames().find((f) => f !== p1.mainFrame());
    await waitUntil(() => iframeAfter.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Why sinusoidal frequencies?') && txt.includes('Tutor answer');
    }), { label: 'srcdoc Doubt reopened after reload' });
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 6. Extension-owned approval security + hostile page attacks
// =====================================================================
test('6. Approval security: WebSearch runs auto, WebFetch only approves in panel, forged host/CS attacks rejected', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    const panel = await h.openPanel();
    await tab1.goto('/pages/hostile.html');

    // 6a. WebSearch runs without asking
    await altClickText(p1, '#hostile-p', 'frequently tears down');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('[WEBSEARCH:scaled dot product]');
    await p1.keyboard.press('Enter');

    await waitUntil(() => p1.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Searched: scaled dot product') && txt.includes('WebSearch ran automatically');
    }), { label: 'WebSearch completed without approval prompt' });
    assert.equal(await panel.locator('.approval-card').count(), 0);

    // 6b. WebFetch prompts ONLY in extension-owned panel; inline card shows banner only (no Allow/Deny, no requestId)
    await p1.evaluate(() => {
      const ta = document.querySelector('doubt-stack-slot').shadowRoot.querySelector('textarea[data-input-key^="followup:"]');
      ta.focus();
    });
    await p1.keyboard.type('[PERM:https://docs.example/attention]');
    await p1.keyboard.press('Enter');

    // Wait for real approval in panel AND redacted banner in inline card
    const realReqId = await waitUntil(async () => {
      const card = panel.locator('.approval-card');
      if ((await card.count()) === 0) return null;
      return card.first().getAttribute('data-request-id');
    }, { label: 'WebFetch approval card in panel' });

    const inlineAudit = await waitUntil(() => p1.evaluate((reqId) => {
      const slot = document.querySelector('doubt-stack-slot');
      const root = slot?.shadowRoot;
      if (!root) return null;
      const banner = root.querySelector('[data-approval-banner="1"]');
      if (!banner) return null;
      const html = root.innerHTML;
      const btnTexts = [...root.querySelectorAll('button')].map((b) => b.textContent.trim());
      return {
        bannerText: banner.textContent,
        hasAllowBtn: btnTexts.some((t) => /allow/i.test(t)),
        hasDenyBtn: btnTexts.some((t) => /deny/i.test(t)),
        leakedReqId: html.includes(reqId),
      };
    }, realReqId), { label: 'inline approval banner audit' });

    assert.equal(inlineAudit.hasAllowBtn, false, 'Inline card must NEVER render Allow button');
    assert.equal(inlineAudit.hasDenyBtn, false, 'Inline card must NEVER render Deny button');
    assert.equal(inlineAudit.leakedReqId, false, 'Inline card must NEVER receive requestId');
    assert.match(inlineAudit.bannerText, /side panel/i);

    // Attack 1: Host page fires forged window.postMessage with the real requestId
    await p1.evaluate((reqId) => window.attackForgedPostMessage(reqId), realReqId);
    // Attack 2: Host page fires untrusted scripted .click() on all Shadow DOM buttons
    await p1.evaluate(() => window.attackScriptedShadowClicks());
    // Attack 3: Compromised content script tries sending permission.reply directly to coordinator
    const csForgeryRes = await p1.evaluate((reqId) => {
      return globalThis.__dsHostSend({ type: 'permission.reply', requestId: reqId, allow: true });
    }, realReqId);
    assert.equal(csForgeryRes.ok, false);
    assert.equal(csForgeryRes.rejected, true, 'Coordinator MUST reject permission.reply from content script');

    // Verify approval is STILL pending after all 3 attacks
    assert.equal(h.coordinator.pendingApprovals.has(realReqId), true);
    assert.equal(await panel.locator('.approval-card').count(), 1);

    // Attack 4: Host page tampers with Shadow DOM answer text -> authoritative Lesson untouched!
    await p1.evaluate(() => window.tamperShadowAnswer('HOST_INJECTED_MALICIOUS_TEXT'));
    const lessonBefore = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/hostile.html`);
    assert.ok(!JSON.stringify(lessonBefore).includes('HOST_INJECTED_MALICIOUS_TEXT'));

    // Real Allow once click in panel.html completes the Turn!
    await panel.locator('.approval-card [data-action="allow-approval"]').click();
    await waitUntil(() => p1.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Allowed fetch of https://docs.example/attention') && !txt.includes('HOST_INJECTED_MALICIOUS_TEXT');
    }), { label: 'WebFetch allowed via panel' });

    // Also verify Deny in panel.html
    await p1.evaluate(() => {
      const ta = document.querySelector('doubt-stack-slot').shadowRoot.querySelector('textarea[data-input-key^="followup:"]');
      ta.focus();
    });
    await p1.keyboard.type('[PERM:https://blocked.example/secret]');
    await p1.keyboard.press('Enter');
    await waitUntil(async () => (await panel.locator('.approval-card').count()) === 1);
    await panel.locator('.approval-card [data-action="deny-approval"]').click();
    await waitUntil(() => p1.evaluate(() => {
      const txt = document.querySelector('doubt-stack-slot')?.shadowRoot?.textContent || '';
      return txt.includes('Denied fetch of https://blocked.example/secret');
    }), { label: 'WebFetch denied via panel' });

    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

// =====================================================================
// 7. Stop mid-stream + helper restart -> interrupted + in-place Retry
// =====================================================================
test('7. Stop mid-stream and helper restart -> interrupted Turn with in-place Retry', async () => {
  const h = await createOfflineHarness();
  try {
    const p1 = await h.context.newPage();
    const tab1 = await h.attachTab(p1, 1);
    const panel = await h.openPanel();
    await tab1.goto('/pages/article.html');

    // Start slow Turn and click Stop
    await altClickText(p1, '#abbrev-p', 'Fig. 3');
    await waitUntil(() => p1.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea')));
    await p1.keyboard.type('[SLOW:700] Stop me early');
    await p1.keyboard.press('Enter');

    await waitUntil(() => p1.evaluate(() => {
      const btns = [...(document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelectorAll('button') || [])];
      return btns.some((b) => b.textContent.trim() === 'Stop');
    }), { label: 'Stop button visible' });

    const stopPt = await p1.evaluate(() => {
      const btn = [...document.querySelector('doubt-stack-slot').shadowRoot.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Stop');
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await p1.mouse.click(stopPt.x, stopPt.y);

    await waitUntil(() => {
      const l = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/article.html`);
      return l?.doubts?.[0]?.turns?.[0]?.st === 'stopped';
    }, { label: 'Turn stopped cleanly' });

    // Start another slow Follow-up, kill helper -> Turn becomes interrupted -> reconnect + Retry succeeds in place!
    await p1.evaluate(() => {
      const ta = document.querySelector('doubt-stack-slot').shadowRoot.querySelector('textarea[data-input-key^="followup:"]');
      ta.focus();
    });
    await p1.keyboard.type('[SLOW:500] Survive helper crash');
    await p1.keyboard.press('Enter');

    await waitUntil(() => {
      const l = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/article.html`);
      const t = l?.doubts?.[0]?.turns?.[1];
      return t && (t.st === 'pending' || t.st === 'streaming');
    });

    // Kill the active helper OS process
    h.helperPorts[h.helperPorts.length - 1].child.kill('SIGKILL');

    // Wait for interrupted state + Reconnect banner in panel
    await waitUntil(async () => {
      const l = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/article.html`);
      return l?.doubts?.[0]?.turns?.[1]?.st === 'interrupted' && (await panel.locator('button:has-text("Reconnect")').count()) === 1;
    }, { label: 'Turn marked interrupted on helper crash' });

    // Reconnect helper via panel button
    await panel.locator('button:has-text("Reconnect")').click();
    await waitUntil(() => h.coordinator.state.helper?.helperVersion === 2, { label: 'helper reconnected' });

    // Click Retry in panel -> succeeds in place without duplicating the Turn!
    await panel.locator('#doubts-section button:has-text("Retry")').click();
    await waitUntil(() => {
      const l = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/article.html`);
      return l?.doubts?.[0]?.turns?.[1]?.st === 'done';
    }, { timeoutMs: 8000, label: 'Retry succeeded in place' });

    const finalLesson = h.coordinator.cacheBySource.get(`${h.server.baseUrl}/pages/article.html`);
    assert.equal(finalLesson.doubts[0].turns.length, 2, 'Retry must update Turn in place without duplicating');
    assert.equal(finalLesson.doubts[0].turns[1].attempt, 2);
    assert.deepEqual(h.pageErrors, []);
  } finally {
    await h.close();
  }
});

test('streaming math freezes completed blocks and retains safe Markdown, code and currency', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage();
    const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/article.html');
    const result = await page.evaluate(() => {
      const el = document.createElement('div'); document.body.append(el);
      const first = 'Before $x^2$ after.\n\n';
      DSAnswer.render(el, first + 'Next $\\fra');
      const frozen = el.firstElementChild;
      DSAnswer.render(el, first + 'Next $\\frac{1}{2}$ done.\n\n');
      const stable = frozen === el.firstElementChild;
      DSAnswer.render(el, first + 'Next $\\frac{1}{2}$ done.\n\n$$\\sum_i x_i$$\n\n`$code$` and `$$display_code$$` and $5 or $10. <img src=x onerror="alert(1)">', { final: true });
      return { stable, math: el.querySelectorAll('.katex').length, text: el.textContent,
        code: [...el.querySelectorAll('code')].map(c => c.textContent), unsafe: !!el.querySelector('[onerror]') };
    });
    assert.equal(result.stable, true);
    assert.equal(result.math, 3);
    assert.deepEqual(result.code, ['$code$', '$$display_code$$']);
    assert.match(result.text, /\$5 or \$10/);
    assert.equal(result.unsafe, false);
  } finally { await h.close(); }
});

test('math Anchors map canonical TeX before, across and after formulas in host snapshots and rebuilt Turns', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage();
    const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/article.html');
    const result = await page.evaluate(() => {
      const answer = document.createElement('article');
      answer.dataset.dsAiAnswer = '1'; answer.dataset.messageId = 'math';
      document.body.append(answer);
      DSAnswer.render(answer, 'Before $x^2$ after.\n\n$$\\frac{a}{b}$$', { final: true });
      const p = answer.querySelector('p');
      const a = p.firstChild, b = p.lastChild;
      const capture = (start, so, end, eo) => {
        const r = document.createRange(); r.setStart(start, so); r.setEnd(end, eo);
        return DSText.anchorFromSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => r }).anchor;
      };
      const before = capture(a, 0, a, 6);
      const across = capture(a, 0, b, b.length);
      const after = capture(b, 1, b, b.length);
      const snapshot = DSSurface.describeAiAnswer(answer, 0).fullText;
      const hostRecovered = DSText.findQuote(DSText.pageIndex(answer), across.quote);
      const hostText = DSText.rangeText(hostRecovered);
      answer.dataset.dsAnswer = '1'; answer.dataset.turnId = 'turn-two'; answer.dataset.doubtId = 'd1';
      const bound = capture(b, 1, b, b.length);
      const parent = document.createElement('div'); document.body.append(parent);
      for (const id of ['turn-one', 'turn-two']) {
        const el = document.createElement('div');
        el.dataset.dsAnswer = '1'; el.dataset.turnId = id; el.dataset.doubtId = 'd1';
        DSAnswer.render(el, 'Before $x^2$ after.', { final: true }); parent.append(el);
      }
      const reopened = DSText.findAnchor(parent, JSON.parse(JSON.stringify(bound)));
      const point = reopened.startContainer.parentElement.closest('[data-ds-answer]');
      return { before, across, after, snapshot, hostText, bound,
        reopened: DSText.rangeText(reopened), turn: point.dataset.turnId };
    });
    assert.equal(result.before.quote, 'Before');
    assert.equal(result.across.quote, 'Before $x^2$ after.');
    assert.equal(result.across.start, 0); assert.equal(result.across.end, 19);
    assert.equal(result.after.quote, 'after.');
    assert.equal(result.after.start, 13); assert.equal(result.after.end, 19);
    assert.equal(result.snapshot, 'Before $x^2$ after.\n$$\\frac{a}{b}$$');
    assert.equal(result.hostText, 'Before $x^2$ after.');
    assert.equal(result.reopened, 'after.'); assert.equal(result.turn, 'turn-two');
    assert.equal(result.bound.turnId, 'turn-two'); assert.equal(result.bound.block, 0);
  } finally { await h.close(); }
});

test('streamed math in strict-CSP cards and panel preserves nested Anchor identity through fold and Lesson reload', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage(); const tab = await h.attachTab(page, 1);
    const panel = await h.openPanel();
    await tab.goto('/pages/strict-csp.html');
    await altClickText(page, '#csp-p', 'adoptedStyleSheets');
    await page.locator('doubt-stack-slot').locator('textarea[data-input-key="draft"]').waitFor();
    await page.keyboard.type('[MATH_STREAM] [SLOW:100] Explain math.'); await page.keyboard.press('Enter');
    await waitUntil(() => page.evaluate(() => {
      const el = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('[data-ds-answer] p');
      if (!el?.querySelector('.katex')) return false;
      window.__frozenMath = el; return true;
    }), { label: 'first math paragraph streamed' });
    await waitUntil(() => page.evaluate(() => {
      const el = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('[data-ds-answer]');
      return el?.querySelectorAll('.katex').length === 3 && !el.textContent.includes('Takeaway:');
    }), { label: 'inline and display math completed' });
    await waitUntil(() => [...h.coordinator.cache.values()][0]?.doubts[0]?.turns[0]?.st === 'done');
    // The terminal payload may rebuild cards; stable streaming nodes are exercised separately above.
    await waitUntil(() => panel.locator('[data-ds-answer] .katex').count().then(n => n === 3));
    const styled = await page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot').shadowRoot;
      const k = root.querySelector('.katex');
      return { family: getComputedStyle(k).fontFamily, sheets: root.adoptedStyleSheets.length,
        overflow: getComputedStyle(root.querySelector('.katex-display')).overflowX };
    });
    assert.match(styled.family, /KaTeX_Main/); assert.equal(styled.sheets, 2); assert.equal(styled.overflow, 'auto');
    await altClickText(page, '[data-ds-answer]', 'After the formula', { inShadow: true });
    await page.keyboard.type('Explain the following sentence.'); await page.keyboard.press('Enter');
    await waitUntil(() => page.evaluate(() => document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('.ds-nested [data-ds-answer]')?.textContent.includes('clear anchor')));
    const lesson = [...h.coordinator.cache.values()][0];
    const child = lesson.doubts.find(d => d.parent);
    await waitUntil(() => child.turns[0]?.st === 'done');
    const savedLesson = await h.coordinator.callHelper('lesson.load', { id: lesson.id });
    const savedAnchor = savedLesson.lesson.doubts.find(d => d.id === child.id).anchor;
    assert.deepEqual(JSON.parse(JSON.stringify(child.anchor)), JSON.parse(JSON.stringify(savedAnchor)));
    assert.equal(child.anchor.quote, 'After the formula we continue reading.');
    assert.equal(child.anchor.turnId, lesson.doubts.find(d => d.id === child.parent).turns[0].id);
    assert.equal(child.anchor.textVersion, 'tex-v1');
    await page.locator('doubt-stack-slot').locator('.ds-card > .ds-head [data-action="toggle-fold"]').click();
    await page.locator('doubt-stack-slot').locator('.ds-card > .ds-head [data-action="toggle-fold"]').click();
    await tab.reload();
    const recovered = await waitUntil(() => page.evaluate((anchor) => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot; if (!root) return null;
      const r = DSText.findAnchor(root, anchor); if (!r) return null;
      return { text: DSText.rangeText(r), turn: r.startContainer.parentElement.closest('[data-ds-answer]').dataset.turnId };
    }, savedAnchor), { label: 'nested math Anchor on reopened parent Turn' });
    assert.equal(recovered.text, child.anchor.quote); assert.equal(recovered.turn, child.anchor.turnId);
    assert.deepEqual(h.pageErrors, []);
  } finally { await h.close(); }
});

test('math stream handles split code fences, lists, tables, references and surrogate pairs', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage(); const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/article.html');
    const result = await page.evaluate(() => {
      const el = document.createElement('div'); document.body.append(el);
      let text = ''; let first;
      const chunks = ['A stable $x$ paragraph.\n\n', '- first $y$\n', '- second\n\n',
        '| A | B |\n| -', '-- | --- |\n| $z$ | ok |\n\n', '`', '``tex\n$x$\n', '```\n\n',
        '[reference][r]\n\n', 'emoji \ud83d', '\ude00.\n\n', '> [r]: https://example.org/\n'];
      let stable = true;
      for (const chunk of chunks) {
        text += chunk; DSAnswer.render(el, text);
        if (!first) first = el.firstElementChild;
        stable &&= el.firstElementChild === first;
      }
      return { stable, math: el.querySelectorAll('.katex').length,
        code: el.querySelector('pre code')?.textContent, rows: el.querySelectorAll('tbody tr').length,
        list: el.querySelectorAll('li').length, link: el.querySelector('a')?.href,
        rel: el.querySelector('a')?.rel, text: el.textContent };
    });
    assert.equal(result.stable, true); assert.equal(result.math, 3);
    assert.equal(result.code, '$x$\n'); assert.equal(result.rows, 1); assert.equal(result.list, 2);
    assert.equal(result.link, 'https://example.org/'); assert.equal(result.rel, 'noopener noreferrer');
    assert.match(result.text, /emoji 😀/);
  } finally { await h.close(); }
});

test('host KaTeX snapshots and partial formula selections contain one atomic TeX source', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage(); const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/math-host.html');
    const captured = await page.evaluate(() => {
      const formula = document.querySelector('.katex-html .glyph');
      const r = document.createRange(); r.selectNodeContents(formula);
      const hit = DSText.anchorFromSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => r });
      const mapped = DSText.findQuote(DSText.pageIndex(document.body), hit.anchor.quote);
      return { anchor: hit.anchor, recovered: DSText.rangeText(mapped), source: DSSurface.describeAiAnswer(document.querySelector('article'), 0).fullText };
    });
    assert.equal(captured.anchor.quote, '$x^2$'); assert.equal(captured.recovered, '$x^2$');
    assert.equal(captured.anchor.start, 7); assert.equal(captured.anchor.end, 12);
    assert.equal(captured.source, 'Before $x^2$ after.\nDisplay $$\\frac{a}{b}$$ done.');
    await altClickText(page, '#math-p', 'after.');
    const draft = page.locator('doubt-stack-slot textarea[data-input-key="draft"]'); await draft.fill('[ECHO_BLOCKS] Explain host math.'); await draft.press('Enter');
    await waitUntil(() => [...h.coordinator.cache.values()][0]?.doubts[0]?.turns[0]?.st === 'done');
    const lesson = [...h.coordinator.cache.values()][0];
    const answer = JSON.parse(lesson.doubts[0].turns[0].a).blocks.map(b => b.text).join('\n');
    assert.match(answer, /Before \$x\^2\$ after\./);
    assert.match(answer, /Display \$\$\\frac\{a\}\{b\}\$\$ done\./);
    assert.doesNotMatch(answer, /DECORATIVE|DUPLICATE/);
    // Read through the helper's public reopen boundary, retaining the bound canonical quote.
    const reopened = await h.coordinator.callHelper('lesson.load', { id: lesson.id });
    assert.equal(reopened.lesson.doubts[0].anchor.quote, 'Before $x^2$ after.');
  } finally { await h.close(); }
});

test('selection ending at a formula boundary keeps exact offsets and canonical trailing context', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage(); const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/math-host.html');
    const result = await page.evaluate(() => {
      const p = document.querySelector('#math-p');
      const r = document.createRange(); r.setStart(p, 0); r.setEnd(p, 1);
      return DSText.anchorFromSelection({ isCollapsed: false, rangeCount: 1, getRangeAt: () => r }).anchor;
    });
    assert.equal(result.quote, 'Before'); assert.equal(result.start, 0); assert.equal(result.end, 7);
    assert.match(result.after, /^\$x\^2\$ after\./);
    assert.doesNotMatch(result.after, /DECORATIVE|DUPLICATE/);
  } finally { await h.close(); }
});

test('Trusted Types refusal leaves readable plain answer text without unsafe HTML', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage();
    await page.route('**/pages/article.html', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "default-src 'none'; style-src 'none'; script-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'" } });
    });
    const tab = await h.attachTab(page, 1); await tab.goto('/pages/article.html');
    const text = '**Readable** $x^2$ <img src=x onerror="alert(1)">';
    const result = await page.evaluate(text => {
      const el = document.createElement('div'); document.body.append(el);
      DSAnswer.render(el, text, { final: true });
      return { text: el.textContent, math: el.querySelectorAll('.katex').length, unsafe: el.querySelectorAll('img').length };
    }, text);
    assert.equal(result.text, text); assert.equal(result.math, 0); assert.equal(result.unsafe, 0);
  } finally { await h.close(); }
});

test('Fact-check: settings, evidence blocks, Source/Tutor marks, Dismiss reload, and uncapped whole-page Check at Off', async () => {
  const h = await createOfflineHarness();
  try {
    const page = await h.context.newPage();
    const tab = await h.attachTab(page, 1);
    await tab.goto('/pages/fact-check.html');
    const panel = await h.openPanel();
    await panel.locator('#settings-toggle').click();
    assert.equal(await panel.locator('#fact-check-default').inputValue(), 'Notice');
    assert.equal(await panel.locator('#ask-fact-check-level').isChecked(), true);
    await altClickText(page, '#claim', 'Two plus two is five.');
    const picker = page.locator('.ds-lesson-setup [data-fact-check-level]');
    assert.equal(await picker.inputValue(), 'Notice');
    assert.equal(await page.locator('.ds-lesson-setup').count(), 1);
    await picker.selectOption('Check');
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson?.factCheckLevel === 'Check', { label: 'setup level persisted' });
    await page.locator('textarea[data-input-key="draft"]').fill('[FACT_CHECK]');
    await page.keyboard.press('Enter');
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson?.doubts?.[0]?.turns?.[0]?.st === 'done', { label: 'first fact-check answer' });
    await page.locator('[data-fact-check-flag]').first().waitFor({ timeout: 3000 });
    assert.match(await page.locator('[data-fact-check-flag]').first().innerText(), /Tutor disagrees[\s\S]*Two plus two is five[\s\S]*2 \+ 2 = 4/);
    await waitUntil(() => page.evaluate(() => CSS.highlights.get('doubtstack-flags')?.size === 1), { label: 'Source Flag mark' });
    const lesson = h.coordinator.buildTabPayload(1).lesson;
    const root = lesson.doubts[0];
    const turnId = root.turns[0].id;
    await panel.evaluate(({ lessonId, parentId, turnId }) => chrome.runtime.sendMessage({ type: 'panel.nestedDraft', tabId: 1, lessonId, parentId, anchor: { quote: 'Two plus two is five.', turnId } }), { lessonId: lesson.id, parentId: root.id, turnId });
    await panel.evaluate(({ parentId, turnId }) => chrome.runtime.sendMessage({ type: 'panel.askDraft', tabId: 1, question: `[FACT_CHECK] [FACT_TARGET:${parentId}:${turnId}]` }), { parentId: root.id, turnId });
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson.doubts[1]?.turns[0]?.st === 'done', { label: 'Tutor answer Flag' });
    await waitUntil(() => panel.locator('[data-fact-check-flag]').count().then(n => n === 2), { label: 'panel Source and Tutor Flags' });
    assert.match(await panel.locator('[data-fact-check-flag]').last().innerText(), /Tutor's earlier Doubt/);
    await page.locator('[data-dismiss-flag]').first().click();
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson.dismissedFlags?.length === 1, { label: 'dismissal persisted' });
    await tab.goto('/pages/fact-check.html');
    await waitUntil(() => page.evaluate(() => [...(CSS.highlights.get('doubtstack-flags') || [])].every(r => r.startContainer.getRootNode() !== document)), { label: 'Source mark remains dismissed after reload' });
    await panel.locator('#fact-check-default').selectOption('Off');
    await panel.locator('#lesson-fact-check-field [data-fact-check-level]').selectOption('Off');
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson.factCheckLevel === 'Off', { label: 'current Lesson level changed' });
    await panel.locator('#check-whole-source-btn').click();
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson.doubts.some(d => d.checkWhole && d.turns[0]?.st === 'done'), { label: 'whole Source checked at Off' });
    const whole = h.coordinator.buildTabPayload(1).lesson.doubts.find(d => d.checkWhole);
    assert.equal(whole.anchor.kind, 'whole-source');
    assert.equal(whole.turns[0].factCheckLevel, 'Off');
    assert.equal(whole.turns[0].factChecks.filter(c => c.verdict === 'Tutor disagrees').length, 3, 'all four audited; dismissed claim suppressed');
    await waitUntil(() => page.evaluate(() => [...(CSS.highlights.get('doubtstack-flags') || [])].filter(r => r.startContainer.getRootNode() === document).length === 3), { label: 'every whole-page Flag marked' });
    // Page-order navigation may put the whole-Source audit first; check the original Tutor Turn.
    await panel.locator(`.turn[data-turn-id="${turnId}"] [data-action="check-whole-answer"]`).click();
    await waitUntil(() => h.coordinator.buildTabPayload(1).lesson.doubts.some(d => d.checkWhole && d.parent === root.id && d.turns[0]?.st === 'done'), { label: 'whole Tutor answer checked' });
    const tutorAudit = h.coordinator.buildTabPayload(1).lesson.doubts.find(d => d.checkWhole && d.parent === root.id);
    assert.equal(tutorAudit.anchor.kind, 'whole-answer');
    assert.equal(tutorAudit.turns[0].factChecks.filter(c => c.verdict === 'Tutor disagrees').length, 4);
    assert.ok(tutorAudit.turns[0].factChecks.every(c => c.target.turnId === turnId));
    await panel.locator('#ask-fact-check-level').uncheck();
    const nextPage = await h.context.newPage();
    const nextTab = await h.attachTab(nextPage, 2);
    await nextTab.goto('/pages/article.html');
    await altClickText(nextPage, '#link-p', 'representation subspaces');
    await nextPage.locator('.ds-lesson-setup').waitFor();
    assert.equal(await nextPage.locator('[data-fact-check-level]').count(), 0, 'toggle hides only the level picker in the shared card');
    await nextPage.locator('textarea[data-input-key="draft"]').fill('[ECHO_BLOCKS]');
    await nextPage.keyboard.press('Enter');
    await waitUntil(() => h.coordinator.buildTabPayload(2).lesson?.doubts[0]?.turns[0]?.st === 'done', { label: 'first Doubt at default Off without level prompt' });
    assert.equal(h.coordinator.buildTabPayload(2).lesson.factCheckLevel, 'Off');
    assert.equal(h.pageErrors.length, 0, h.pageErrors.join('\n'));
  } finally { await h.close(); }
});
