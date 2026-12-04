// PROTOTYPE 22. The worker can stop while this document stays open. Reconnect the
// runtime ports without replacing the editor or moving private data into the page.
let port = null, retries = 0, painted = false, paired = false;
const pending = [];
const boot = document.querySelector('#boot');
const view = DSCardView.create(document.body, msg => {
  if (port && paired) { try { port.postMessage(msg); return; } catch {} }
  // Inputs remain in the DOM and are snapshotted on resume. Retain explicit actions.
  if (msg.type === 'action') pending.push(msg);
});
function connect() {
  let connection;
  try { connection = chrome.runtime.connect({name: `card:${location.hash.slice(1)}`}); }
  catch { if (boot.isConnected) boot.textContent = 'Extension unavailable; reload the page.'; return; }
  port = connection; paired = false;
  if (!painted) boot.textContent = 'Card scripts loaded; waiting for the runtime connection…';
  connection.onMessage.addListener(msg => {
    if (port !== connection) return;
    if (msg.type === 'paint') {
      retries = 0; paired = true;
      const keep = msg.resume && painted ? view.snapshot() : msg.keep;
      boot.remove(); view.paint(msg.state, keep); painted = true;
      connection.postMessage({type: 'inputs', keep: view.snapshot()});
      for (const action of pending.splice(0)) connection.postMessage(action);
    }
    if (msg.type === 'focus') view.focus();
    if (msg.type === 'text') view.text(msg);
  });
  connection.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message || 'runtime connection closed';
    if (port !== connection) return;
    port = null; paired = false;
    if (++retries <= 3) setTimeout(connect, 100);
    else {
      boot.textContent = `Prototype disconnected: ${reason}. Reload this page to reconnect.`;
      document.body.prepend(boot);
    }
  });
}
connect();
const observer = new ResizeObserver(() => {
  if (!port || !paired) return;
  const height = Math.ceil(view.wrap.getBoundingClientRect().height);
  try { port.postMessage({type: 'height', height}); } catch {}
});
observer.observe(view.wrap);
