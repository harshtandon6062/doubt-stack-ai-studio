// PROTOTYPE for ticket 13. Throwaway code. Same job as the first test version's worker: open the
// side panel inside the click's user gesture (no await before sidePanel.open), then hand the
// capture to the panel.

chrome.runtime.onInstalled.addListener(async () => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({ id: 'dsp-ask', title: 'Ask a doubt about “%s” (prototype)', contexts: ['selection'] });
  // Content scripts only load on new page loads; add them to tabs that were already open.
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file:///*'] })) {
    chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['vendor/marked.min.js', 'vendor/purify.min.js', 'sentence.js', 'unit.js', 'tree.js', 'content.js'] }).catch(() => {});
  }
});

function openPanel(tabId, windowId) {
  return chrome.sidePanel.open(tabId != null ? { tabId, windowId } : { windowId }).then(() => true, () => false);
}

async function forward(capture) {
  await chrome.storage.session.set({ pendingCapture: capture });
  chrome.runtime.sendMessage({ type: 'capture', capture }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender.tab) return;
  const tab = sender.tab;
  if (msg.type === 'cs.capture') {
    openPanel(tab.id, tab.windowId);
    forward({ ...msg, type: undefined, tabId: tab.id, windowId: tab.windowId, id: crypto.randomUUID() });
    reply({ ok: true });
  }
});

async function captureSelection(tab) {
  if (!tab?.id) return;
  openPanel(tab.id, tab.windowId);
  try { await chrome.tabs.sendMessage(tab.id, { type: 'capture-selection' }); } catch {}
}

chrome.commands.onCommand.addListener((command, tab) => { if (command === 'ask-selection') captureSelection(tab); });
chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === 'dsp-ask') captureSelection(tab); });
