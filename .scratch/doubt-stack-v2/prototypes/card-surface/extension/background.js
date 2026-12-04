// PROTOTYPE 22. The page never carries messages containing drafts, answers or actions.
// Only extension runtime ports connect the isolated content script to the card document.
const pairs = new Map();
chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (sender?.id !== chrome.runtime.id || !sender?.tab || !/^(host|card):[\w-]+$/.test(port.name)) return port.disconnect();
  const [role, token] = port.name.split(':');
  // use_dynamic_url gives the frame a session-specific extension origin. Check the
  // browser-supplied sender identity, scheme and path, rather than a fixed hostname.
  const url = new URL(sender.url);
  if (role === 'card' && (url.protocol !== 'chrome-extension:' || url.pathname !== '/card.html')) return port.disconnect();
  // A page script cannot open a runtime port. Do not add externally_connectable.
  const key = `${sender.tab.id}:${token}`;
  const pair = pairs.get(key) || {};
  pairs.set(key, pair);
  if (pair[role]) pair[role].disconnect();
  pair[role] = port;
  if (role === 'host') port.postMessage({type: 'host-connected'});
  // Accept either arrival order, including a host whose card is already present.
  if (pair.host && pair.card) pair.host.postMessage({type: 'ready', documentId: pair.card.sender.documentId});
  port.onMessage.addListener(msg => {
    const other = pair[role === 'host' ? 'card' : 'host'];
    if (other) other.postMessage(msg);
  });
  port.onDisconnect.addListener(() => {
    if (pair[role] !== port) return;
    delete pair[role];
    if (role === 'card') pair.host?.postMessage({type: 'unloaded'});
    if (!pair.host && !pair.card) pairs.delete(key);
  });
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id: 'surface-ask', title: 'Compare card surfaces on “%s”', contexts: ['selection']});
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'surface-ask') chrome.tabs.sendMessage(tab.id, {type: 'capture-selection'}, {frameId: info.frameId || 0}).catch(() => {});
});
chrome.action.onClicked.addListener(tab => {
  chrome.tabs.sendMessage(tab.id, {type: 'demo'}, {frameId: 0}).catch(() => {});
});
