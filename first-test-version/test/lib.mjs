import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';

export const TMP = process.env.DS_TMP || '/tmp/doubtstack-e2e';
export const EXT = new URL('../extension', import.meta.url).pathname;
export const PAGES = new URL('./pages', import.meta.url).pathname;
export const EXT_ID = 'hjldkmglnhlbpblgfmcfpeaebjpcdooi';
export async function launch({ headless = true, port = 9333 } = {}) {
  const args = [`--user-data-dir=${TMP}/profile`, `--remote-debugging-port=${port}`, '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--window-size=1400,900'];
  if (headless) args.push('--headless=new');
  const chrome = spawn('/usr/bin/google-chrome', [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; chrome.stderr.on('data', d => err += d);
  for (let i = 0; i < 50; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: EXT });
  const ctx = browser.contexts()[0];
  return { chrome, browser, cdp, ctx, id, stderr: () => err };
}
export async function targets(cdp) { return (await cdp.send('Target.getTargets')).targetInfos; }
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Screen point in the middle of the first occurrence of `text` inside element `sel`.
export async function pointOf(page, sel, text) {
  return page.evaluate(([sel, text]) => {
    const el = document.querySelector(sel);
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.data.indexOf(text);
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); const b = r.getClientRects()[0]; return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }
    }
    return null;
  }, [sel, text]);
}
export async function altClick(page, pt) {
  await page.keyboard.down('Alt');
  await page.mouse.click(pt.x, pt.y);
  await page.keyboard.up('Alt');
}
// Minimal CDP client for the side panel, which Playwright doesn't list as a page.
export async function attachPanel(port = 9333, timeout = 8000) {
  const t0 = Date.now();
  let t;
  while (Date.now() - t0 < timeout) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    t = list.find(x => x.url.includes(EXT_ID + '/panel.html'));
    if (t) break;
    await sleep(200);
  }
  if (!t) throw new Error('panel not found');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let n = 0; const wait = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => {
    const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'eval error');
    return m.result?.result?.value;
  };
  const until = async (expr, ms = 60000, every = 200) => {
    const s = Date.now();
    while (Date.now() - s < ms) { const v = await ev(expr).catch(() => null); if (v) return v; await sleep(every); }
    throw new Error('timeout waiting for: ' + expr);
  };
  const click = async (x, y, modifiers = 0) => {
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, modifiers });
  };
  const type = async (text) => send('Input.insertText', { text });
  const key = async (k, code, keyCode) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: keyCode, text: k === 'Enter' ? '\r' : undefined }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode }); };
  return { ws, send, ev, until, click, type, key, close: () => ws.close() };
}
