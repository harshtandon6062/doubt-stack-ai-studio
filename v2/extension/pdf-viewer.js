import { getDocument, GlobalWorkerOptions, TextLayer } from './vendor/pdfjs/pdf.min.mjs';

GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const reader = globalThis.DSReader;
const params = new URLSearchParams(location.search);
const root = document.getElementById('source');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
let source;
try { source = reader.sourceUrl(params.get('source')); }
catch (error) {
  status.textContent = 'Open a PDF or Google Doc, then choose Open PDF / Google Doc reader in Doubt Stack.';
  throw error;
}
const format = params.get('mode') === 'html' ? 'html' : 'pdf';
const isDoc = !!reader.docUrl(source);
const listeners = [];
let snapshotId = null;
let sourceText = '';
let tabId;
const pdfDocuments = new Set();
const targetDocuments = new WeakMap();
window.addEventListener('pagehide', event => {
  if (!event.persisted) for (const pdf of pdfDocuments) void pdf.destroy();
});

async function request(msg) {
  const result = await chrome.runtime.sendMessage({ ...msg, readerTabId: tabId });
  if (!result?.ok) throw new Error(result?.error || 'Could not connect to Doubt Stack. Check that the native helper is installed, then retry.');
  return result;
}

// Reuse the same Anchor, highlight, Shadow DOM card and fallback engine as web pages.
// All identity and snapshot metadata are attached here, outside exported HTML.
globalThis.DSReaderRuntime = {
  root, watchKind: format,
  sendMessage(msg) {
    return request({ ...msg, source: { url: source, title: document.title }, url: source,
      pageText: sourceText, snapshotId });
  },
  onMessage: { addListener(fn) { listeners.push(fn); } },
};
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.readerTabId != null && msg.readerTabId !== tabId) return;
  for (const fn of listeners) fn(msg, sender, reply);
});

async function renderPdf(asset, target = root) {
  const bytes = Uint8Array.from(atob(asset.data), c => c.charCodeAt(0));
  const pdf = await getDocument({ data: bytes, isEvalSupported: false,
    cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href, cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
    wasmUrl: new URL('./vendor/pdfjs/wasm/', import.meta.url).href,
    iccUrl: new URL('./vendor/pdfjs/iccs/', import.meta.url).href,
  }).promise;
  pdfDocuments.add(pdf);
  targetDocuments.set(target, pdf);
  let rendered = false;
  try {
    document.title = (await pdf.getMetadata().catch(() => null))?.info?.Title || (isDoc ? 'Google Doc · Doubt Stack' : new URL(source).pathname.split('/').pop() || 'PDF');
    const texts = [];
    let pageOffset = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: Math.min(1.25, Math.max(0.3, (innerWidth - 32) / page.getViewport({ scale: 1 }).width)) });
      const section = document.createElement('section');
      section.className = 'pdf-page';
      section.setAttribute('aria-label', `Page ${number}`);
      section.style.width = `${viewport.width}px`;
      section.style.height = `${viewport.height}px`;
      section.style.setProperty('--total-scale-factor', viewport.scale);
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      const ratio = devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const layer = document.createElement('div');
      layer.className = 'textLayer';
      section.append(canvas, layer);
      target.append(section);
      const textContent = await page.getTextContent();
      const pageStart = pageOffset;
      const pageText = textContent.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('');
      section.dataset.watchSourceStart = String(pageStart);
      texts.push(pageText);
      pageOffset += pageText.length + 2;
      await Promise.all([
        page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [ratio, 0, 0, ratio, 0, 0] }).promise,
        new TextLayer({ textContentSource: textContent, container: layer, viewport }).render(),
      ]);
      for (const br of layer.querySelectorAll('br')) br.before(document.createTextNode(' '));
      let cursor = 0;
      for (const span of layer.querySelectorAll('span')) {
        const index = pageText.indexOf(span.textContent, cursor);
        if (index < 0 || !span.textContent) continue;
        span.dataset.watchSourceStart = String(pageStart + index); cursor = index + span.textContent.length;
      }
      page.cleanup();
    }
    rendered = true;
    return texts.join('\n\n');
  } finally {
    // FontFaces belong to the PDF and must stay alive with its displayed text layer.
    if (!rendered) { pdfDocuments.delete(pdf); await pdf.destroy(); }
  }
}

function renderHtml(asset, target = root) {
  const html = new TextDecoder().decode(Uint8Array.from(atob(asset.data), c => c.charCodeAt(0)));
  // A reader copy: remove active content and exported CSS, which could hide passages
  // or overlap extension controls. No remote subframes, forms or executable attributes.
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true, USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style', 'id', 'name', 'class', 'hidden', 'data-ds-ui'], ALLOW_DATA_ATTR: false,
  });
  for (const a of fragment.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  // Avoid leaking signed export URLs or session state through remote image requests.
  for (const img of fragment.querySelectorAll('img')) img.remove();
  target.classList.add('html-reader');
  target.append(fragment);
  asset.data = reader.encode(new TextEncoder().encode(target.innerHTML));
  return target.innerText || target.textContent;
}

async function load() {
  tabId = (await chrome.tabs.getCurrent())?.id;
  const saved = await request({ type: 'cs.readerLoad', format });
  const asset = saved.asset || (await request({ type: 'reader.fetch', format })).asset;
  root.replaceChildren();
  sourceText = format === 'html' ? renderHtml(asset) : await renderPdf(asset);
  const stored = await request({ type: 'cs.readerSnapshot', asset, pageText: sourceText, title: document.title });
  snapshotId = stored.snapshot.id;
  // PDF cards live after each page rather than inside the positioned text overlay.
  const surface = globalThis.DSSurface;
  const place = surface.placeHost;
  surface.placeHost = (block, host, opts) => place(block?.closest?.('.pdf-page') || block, host, opts);
  const text = globalThis.DSText;
  const index = text.pageIndex;
  text.pageIndex = element => index(!element || element === document.body ? root : element);
  // An extension page has no automatically injected content script.
  await import('./content.js');
  document.addEventListener('keydown', event => {
    if (event.altKey && event.shiftKey && event.code === 'KeyD') {
      event.preventDefault();
      for (const fn of listeners) fn({ type: 'capture-selection' }, {}, () => {});
    }
  });
  status.textContent = 'Saved Source · Alt+click a sentence to ask a Doubt.';
}

function fail(error) { status.textContent = error.message; retry.hidden = false; }
document.getElementById('original').href = source;
document.getElementById('panel').onclick = () => request({ type: 'cs.openPanel' }).catch(fail);
retry.onclick = () => location.reload();
const mode = document.getElementById('mode');
mode.hidden = !isDoc;
mode.textContent = format === 'pdf' ? 'HTML reader' : 'PDF layout';
mode.onclick = () => { params.set('mode', format === 'pdf' ? 'html' : 'pdf'); location.search = params.toString(); };
const reload = document.getElementById('reload');
reload.hidden = !isDoc;
reload.onclick = async () => {
  reload.disabled = true;
  try {
    // Keep the current view and Doubts intact on network or authentication failure.
    const { asset } = await request({ type: 'reader.fetch', format });
    const staged = document.createElement('main');
    staged.style.position = 'absolute';
    staged.style.left = '-100000px';
    staged.setAttribute('data-ds-ui', '');
    document.body.append(staged);
    try {
      const text = format === 'html' ? renderHtml(asset, staged) : await renderPdf(asset, staged);
      await request({ type: 'cs.readerSnapshot', asset, pageText: text, title: document.title });
    } finally {
      staged.remove();
      const pdf = targetDocuments.get(staged);
      if (pdf) { pdfDocuments.delete(pdf); await pdf.destroy(); }
    }
    location.reload();
  } catch (e) { fail(e); reload.disabled = false; }
};
load().catch(fail);
