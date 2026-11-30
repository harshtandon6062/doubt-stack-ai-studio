// Service worker. It opens the side panel (which needs a user gesture, so open() is called
// before any await) and hands captures to the panel. The panel, not this worker, holds the
// native messaging port, so the worker's 30 s idle stop doesn't cut off a streaming answer.

chrome.runtime.onInstalled.addListener(async () => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({ id: 'ds-ask', title: 'Ask a doubt about “%s”', contexts: ['selection'] });
  // Content scripts only load on new page loads; add them to tabs that were already open.
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] })) {
    chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['source-url.js', 'sentence.js', 'content.js'] }).catch(() => {});
  }
});

function openPanel(tabId, windowId) {
  // No await before this call: it must run inside the user gesture.
  return chrome.sidePanel.open(tabId != null ? { tabId, windowId } : { windowId }).then(() => true, (e) => {
    console.warn('sidePanel.open failed:', e && e.message);
    return false;
  });
}

async function forward(capture) {
  await chrome.storage.session.set({ pendingCapture: capture });
  chrome.runtime.sendMessage({ type: 'capture', capture }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender.tab) return; // only content scripts talk to the worker
  const tab = sender.tab;
  if (msg.type === 'cs.capture') {
    const opened = openPanel(tab.id, tab.windowId);
    const capture = { ...msg, type: undefined, tabId: tab.id, windowId: tab.windowId, id: crypto.randomUUID() };
    forward(capture);
    opened.then((ok) => chrome.storage.session.set({ lastOpen: { ok, at: Date.now(), via: 'alt-click' } }));
    reply({ ok: true });
  }
  // Other cs.* messages reach the open panel directly; the panel reads sender.tab itself.
});

async function captureSelection(tab, via) {
  if (!tab?.id) return;
  const opened = openPanel(tab.id, tab.windowId);
  opened.then((ok) => chrome.storage.session.set({ lastOpen: { ok, at: Date.now(), via } }));
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'capture-selection' });
  } catch {
    // No content script (chrome:// pages, the PDF viewer, the Web Store).
    chrome.runtime.sendMessage({ type: 'page.unsupported', tabId: tab.id, url: tab.url }).catch(() => {});
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'ask-selection') captureSelection(tab, 'shortcut');
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'ds-ask') captureSelection(tab, 'context-menu');
});
