// PROTOTYPE 22. Only size and focus metadata leave through runtime; no window.postMessage.
const port = chrome.runtime.connect({name: `card:${location.hash.slice(1)}`});
const view = DSCardView.create(document.body, msg => port.postMessage(msg));
port.onMessage.addListener(msg => {
  if (msg.type === 'paint') view.paint(msg.state, msg.keep);
  if (msg.type === 'focus') view.focus();
  if (msg.type === 'text') view.text(msg);
});
const observer = new ResizeObserver(() => {
  const height = Math.ceil(view.wrap.getBoundingClientRect().height);
  port.postMessage({type: 'height', height});
});
observer.observe(view.wrap);
port.onDisconnect.addListener(() => { document.body.textContent = 'Prototype disconnected. Reload this page to reconnect.'; });
