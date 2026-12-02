// PROTOTYPE 22. All card messages use extension runtime; no window.postMessage.
const port = chrome.runtime.connect({name: `card:${location.hash.slice(1)}`});
document.querySelector('#boot').textContent = 'Card scripts loaded; waiting for the runtime connection…';
const view = DSCardView.create(document.body, msg => port.postMessage(msg));
port.onMessage.addListener(msg => {
  if (msg.type === 'paint') { document.querySelector('#boot')?.remove(); view.paint(msg.state, msg.keep); }
  if (msg.type === 'focus') view.focus();
  if (msg.type === 'text') view.text(msg);
});
const observer = new ResizeObserver(() => {
  const height = Math.ceil(view.wrap.getBoundingClientRect().height);
  port.postMessage({type: 'height', height});
});
observer.observe(view.wrap);
port.onDisconnect.addListener(() => { document.body.textContent = `Prototype disconnected: ${chrome.runtime.lastError?.message || 'runtime connection closed'}. Reload this page to reconnect.`; });
