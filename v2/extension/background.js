// Doubt Stack v2 MV3 background service worker.
// Holds the authoritative DSCoordinator (native messaging port, Lesson cache, drafts,
// fallback routing, and strict extension-owned approval gate).
// Calls sidePanel.open() synchronously inside user-gesture handlers before any await.
importScripts('source-url.js', 'handoff.js', 'coordinator.js', 'picture-capture.js', 'gdocs.js', 'chat-sources.js');

const PANEL_URL_PREFIX = chrome.runtime.getURL('panel.html');
let activeTabId = null;

function openPanelSync(tabId, windowId) {
  if (tabId == null && windowId == null) return Promise.resolve(false);
  return chrome.sidePanel.open(tabId != null ? { tabId, windowId } : { windowId }).then(
    () => true,
    (e) => {
      console.warn('sidePanel.open failed:', e && e.message);
      return false;
    },
  );
}

const coordinator = globalThis.DSCoordinator.createCoordinator({
  sourceUrl: globalThis.DSSourceUrl,
  connectNative: (host) => chrome.runtime.connectNative(host),
  getLastError: () => chrome.runtime.lastError?.message || null,
  isPanelSender: (sender) => {
    if (sender?.id && sender.id !== chrome.runtime.id) return false;
    if (typeof sender?.url !== 'string' || !sender.url.startsWith(PANEL_URL_PREFIX)) return false;
    if (sender.tab) {
      return typeof sender.tab.url === 'string' && sender.tab.url.startsWith(PANEL_URL_PREFIX) && (sender.frameId ?? 0) === 0;
    }
    return true;
  },
  isLessonReaderSender: sender => {
    if (sender?.id && sender.id !== chrome.runtime.id) return false;
    try {
      const url = new URL(sender.url);
      const expected = new URL(chrome.runtime.getURL('lesson-reader.html'));
      return url.protocol === expected.protocol && url.host === expected.host && url.pathname === expected.pathname
        && (sender.frameId ?? 0) === 0;
    } catch { return false; }
  },
  getActiveTabId: () => activeTabId,
  draftChat: (tabId, text) => chrome.tabs.sendMessage(tabId, { type: 'ds.handoffDraft', text }, { frameId: 0 }),
  openChatTab: url => chrome.tabs.create({ url }),
  loadHandoffOrigins: async () => (await chrome.storage.session.get('handoffOrigins')).handoffOrigins || [],
  saveHandoffOrigins: rows => chrome.storage.session.set({ handoffOrigins: rows }),
  sendToTab: (tabId, msg) => {
    chrome.tabs.sendMessage(tabId, msg).catch(() => {});
    readerIntegration.deliver(tabId, msg);
  },
  sendToPanels: (msg) => {
    chrome.runtime.sendMessage(msg).catch(() => {});
  },
  captureLazySource: async tabId => {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['chat-sources.js'] });
    const results = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: async () => DSChatSources.captureLazy({ extractText: () => globalThis.DSSurface?.extractCleanElementText(document.body) || document.body.innerText }) });
    return results[0]?.result;
  },
  captureChat: (tabId, url) => captureChat(tabId, url),
  loadSettings: async () => {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      return settings || null;
    } catch { return null; }
  },
  saveSettings: async (settings) => {
    try { await chrome.storage.local.set({ settings }); } catch {}
  },
});

const readerIntegration = DSReader.install({ coordinator, openPanelSync });
void coordinator.init();

// Picture Anchors: captureVisibleTab + crop, panel-started picker, saved picture read/rename.
const pictureService = globalThis.DSPictureCapture.createPictureService({
  coordinator,
  isPanelSender: (sender) => {
    // Same rule as the coordinator: extension-owned panel.html (side panel, or opened as a top-level tab).
    if (sender?.id && sender.id !== chrome.runtime.id) return false;
    if (typeof sender?.url !== 'string' || !sender.url.startsWith(PANEL_URL_PREFIX)) return false;
    if (sender.tab) return typeof sender.tab.url === 'string' && sender.tab.url.startsWith(PANEL_URL_PREFIX) && (sender.frameId ?? 0) === 0;
    return true;
  },
  getActiveTabId: () => activeTabId,
  captureVisibleTab: (windowId) => chrome.tabs.captureVisibleTab(windowId, { format: 'png' }),
  cropImage: (dataUrl, box, viewport) => globalThis.DSPictureCapture.cropDataUrl(dataUrl, box, viewport),
  sendToTab: (tabId, msg) => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }),
});

chrome.runtime.onInstalled.addListener(async () => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'ds-ask', title: 'Ask a doubt about “%s”', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ds-ask-whole-source', title: 'Ask a doubt about the whole Source', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'ds-ask-whole-answer', title: 'Ask a doubt about this whole answer', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'ds-ask-picture', title: 'Ask a doubt about this picture', contexts: ['image', 'video'] });
    chrome.contextMenus.create({ id: 'ds-snip-picture', title: 'Snip a region and ask a doubt', contexts: ['page', 'image', 'video'] });
  });
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] })) {
    chrome.scripting.insertCSS({ target: { tabId: tab.id, allFrames: true }, files: ['content.css'] }).catch(() => {});
    chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ['vendor/marked.min.js', 'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'handoff.js', 'fact-check.js', 'logical-text.js', 'source-url.js', 'sentence.js', 'surface.js', 'scroll-stability.js', 'shadow-card.js', 'picture-capture.js', 'chat-sources.js', 'content.js'],
    }).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then((t) => {
    if (t.url?.startsWith(PANEL_URL_PREFIX)) return;
    activeTabId = tabId;
    const sourceTab = readerIntegration.tabInfo(t);
    coordinator.setTabInfo(t.id, { url: sourceTab.url, title: t.title, windowId: t.windowId });
  }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (tab.url?.startsWith(PANEL_URL_PREFIX)) return;
  if (info.url || info.title) {
    const sourceTab = readerIntegration.tabInfo(tab);
    coordinator.setTabInfo(tabId, { url: sourceTab.url, title: tab.title, windowId: tab.windowId });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  coordinator.removeTab(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (pictureService.handles(msg)) {
    pictureService.handle(msg, sender).then(reply);
    return true;
  }
  // Open side panel synchronously inside user-gesture messages BEFORE any await!
  if (sender.tab) {
    const tab = sender.tab;
    const needsPanelOpen =
      msg.type === 'cs.openPanel' ||
      msg.type === 'cs.focusHeld' ||
      (msg.type === 'cs.capture' && (msg.surface === 'panel' || coordinator.state.settings.alwaysSidePanel)) ||
      (msg.type === 'cs.fallbackToPanel' && msg.fromGesture);
    if (needsPanelOpen) {
      openPanelSync(tab.id, tab.windowId).then((ok) => {
        chrome.storage.session.set({ lastOpen: { ok, at: Date.now(), via: msg.type } }).catch(() => {});
      });
    }
    if (msg.type === 'cs.openPanel') {
      reply({ ok: true });
      return;
    }
  }
  readerIntegration.handleMessage(msg, sender).then(
    (res) => reply(res),
    (err) => reply({ ok: false, error: err?.message || String(err) }),
  );
  return true;
});

async function triggerContentCapture(tab, frameId, messageType, via) {
  if (!tab?.id) return;
  if (coordinator.state.settings.alwaysSidePanel) {
    openPanelSync(tab.id, tab.windowId).then((ok) => {
      chrome.storage.session.set({ lastOpen: { ok, at: Date.now(), via } }).catch(() => {});
    });
  }
  if (tab.url?.startsWith(chrome.runtime.getURL('pdf-viewer.html'))) {
    readerIntegration.deliver(tab.id, { type: messageType });
    return;
  }
  try {
    const opts = frameId != null ? { frameId } : undefined;
    await chrome.tabs.sendMessage(tab.id, { type: messageType }, opts);
  } catch {
    openPanelSync(tab.id, tab.windowId);
    chrome.runtime.sendMessage({ type: 'page.unsupported', tabId: tab.id, url: tab.url }).catch(() => {});
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'ask-selection') void triggerContentCapture(tab, undefined, 'capture-selection', 'shortcut');
  if (command === 'pick-picture') void triggerContentCapture(tab, 0, 'start-picture-picker', 'shortcut');
  if (command === 'snip-picture') void triggerContentCapture(tab, 0, 'start-picture-snip', 'shortcut');
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Route context-menu capture specifically to the originating frame (including nested srcdoc frames).
  if (info.menuItemId === 'ds-ask') void triggerContentCapture(tab, info.frameId ?? 0, 'capture-selection', 'context-menu');
  if (info.menuItemId === 'ds-ask-whole-source') void triggerContentCapture(tab, 0, 'capture-whole-source', 'context-menu');
  if (info.menuItemId === 'ds-ask-whole-answer') void triggerContentCapture(tab, info.frameId ?? 0, 'capture-whole-answer', 'context-menu');
  if (info.menuItemId === 'ds-ask-picture') void triggerContentCapture(tab, 0, 'picture-pick-context', 'context-menu');
  if (info.menuItemId === 'ds-snip-picture') void triggerContentCapture(tab, 0, 'start-picture-snip', 'context-menu');
});

// All conversation API traffic runs in the site's existing browser session, only
// after an extension-owned panel action. Tokens never leave that isolated world.
async function captureChat(tabId, url) {
  const source = new URL(url);
  if (!['claude', 'chatgpt'].includes(DSChatSources.platformFor(source.href))) throw new Error('Enter a Claude or ChatGPT conversation URL.');
  let target = await chrome.tabs.get(tabId), temporary = false;
  try {
    if (new URL(target.url).origin !== source.origin) {
      const tabs = await chrome.tabs.query({ url: source.origin + '/*' });
      target = tabs[0];
      if (!target) {
        target = await chrome.tabs.create({ url: source.href, active: false }); temporary = true;
        await new Promise((resolve, reject) => {
          const finish = error => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(updated); error ? reject(error) : resolve(); };
          const updated = (id, change) => { if (id === target.id && change.status === 'complete') finish(); };
          const timer = setTimeout(() => finish(new Error('The Chat did not finish loading. Open it, sign in, then try again.')), 30000);
          chrome.tabs.onUpdated.addListener(updated);
          chrome.tabs.get(target.id).then(t => { if (t.status === 'complete') finish(); }, finish);
        });
      }
    }
    await chrome.scripting.executeScript({ target: { tabId: target.id, frameIds: [0] }, files: ['chat-sources.js'] });
    const results = await chrome.scripting.executeScript({ target: { tabId: target.id, frameIds: [0] },
      func: async url => { try { return await DSChatSources.loadFullChat({ url }); } catch (e) { return { error: e.message }; } }, args: [source.href] });
    const result = results[0]?.result;
    if (result?.error) throw new Error(result.error);
    return result;
  } finally { if (temporary && target) await chrome.tabs.remove(target.id).catch(() => {}); }
}
