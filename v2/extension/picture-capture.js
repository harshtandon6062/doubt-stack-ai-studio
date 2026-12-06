// Doubt Stack v2 Picture Anchors (ticket 07).
// One file, three contexts:
//   - Content script (top frame): element picker, snip-box overlay, picture Anchor building,
//     region highlight redraw over the element on reopen.
//   - Background service worker: captureVisibleTab + crop (OffscreenCanvas) and the
//     ds.picture.* message service (start picker from panel, read/rename saved pictures).
//   - Side panel: saved picture preview, @pic-N handle + title, Rename, and Picture/Snip buttons.
// The PNG is captured once and travels on the draft anchor as a data URL; the helper writes it
// to <lessonDir>/pictures/pic-N.png on the first save and strips the data URL from lesson.json.
(() => {
  if (globalThis.DSPictureCapture) return;

  const HOST_TAGS = new Set(['doubt-stack-slot', 'doubt-stack-toast', 'doubt-stack-picker', 'doubt-stack-regions']);
  const VISUAL = new Set(['img', 'svg', 'canvas', 'video']);
  const MAX_EDGE = 1568; // keep images well under the Tutor's 5 MB inline image limit
  const MIN_SNIP = 6;
  const hasDom = typeof document !== 'undefined';

  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const round4 = (n) => Math.round(Number(n) * 10000) / 10000;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function fnv8(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  function uuid() {
    try { return crypto.randomUUID(); } catch { return `cap-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
  }

  // ---------- Pure geometry (shared by content + background) ----------
  function relBoxOf(box, elRect) {
    const w = Math.max(1, elRect.width);
    const h = Math.max(1, elRect.height);
    return {
      x: round4((box.left - elRect.left) / w),
      y: round4((box.top - elRect.top) / h),
      w: round4(box.width / w),
      h: round4(box.height / h),
    };
  }

  function absBoxFromRel(rel, elRect) {
    const r = rel || { x: 0, y: 0, w: 1, h: 1 };
    return {
      left: elRect.left + r.x * elRect.width,
      top: elRect.top + r.y * elRect.height,
      width: r.w * elRect.width,
      height: r.h * elRect.height,
    };
  }

  // Viewport CSS-pixel box -> integer source rect inside the captured screenshot.
  function cropRect(box, viewport, image) {
    const sx = image.width / Math.max(1, viewport.w);
    const sy = image.height / Math.max(1, viewport.h);
    const x = clamp(Math.round(box.left * sx), 0, image.width - 1);
    const y = clamp(Math.round(box.top * sy), 0, image.height - 1);
    const right = clamp(Math.round((box.left + box.width) * sx), x + 1, image.width);
    const bottom = clamp(Math.round((box.top + box.height) * sy), y + 1, image.height);
    return { x, y, w: right - x, h: bottom - y, scale: sx };
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  }

  // Crop a captureVisibleTab screenshot to a viewport box. Works in service workers and pages.
  async function cropDataUrl(dataUrl, box, viewport) {
    const blob = await (await fetch(dataUrl)).blob();
    const bmp = await createImageBitmap(blob);
    try {
      const r = cropRect(box, viewport, { width: bmp.width, height: bmp.height });
      const down = Math.min(1, MAX_EDGE / Math.max(r.w, r.h));
      const outW = Math.max(1, Math.round(r.w * down));
      const outH = Math.max(1, Math.round(r.h * down));
      const canvas = new OffscreenCanvas(outW, outH);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
      const out = await canvas.convertToBlob({ type: 'image/png' });
      const b64 = bytesToBase64(new Uint8Array(await out.arrayBuffer()));
      return { dataUrl: `data:image/png;base64,${b64}`, width: outW, height: outH, rect: r };
    } finally {
      try { bmp.close(); } catch {}
    }
  }

  // ---------- Element hints ----------
  function isOurs(el) {
    let n = el;
    while (n) {
      if (n.nodeType === 1 && HOST_TAGS.has(n.localName)) return true;
      n = n.parentNode || n.host || null;
    }
    return false;
  }

  function visualElementFrom(node) {
    let el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el || isOurs(el)) return null;
    if (el.localName === 'picture') return el.querySelector('img');
    if (typeof SVGElement !== 'undefined' && el instanceof SVGElement) {
      let top = el.localName === 'svg' ? el : el.closest('svg');
      while (top?.parentElement?.closest?.('svg')) top = top.parentElement.closest('svg');
      return top || null;
    }
    return VISUAL.has(el.localName) ? el : null;
  }

  function visualElementAt(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (isOurs(el)) continue;
      const v = visualElementFrom(el);
      if (v) return v;
    }
    return null;
  }

  function srcOf(el) {
    const raw = el.localName === 'img'
      ? (el.currentSrc || el.getAttribute('src') || '')
      : el.localName === 'video'
        ? (el.currentSrc || el.getAttribute('src') || el.getAttribute('poster') || '')
        : '';
    if (!raw) return '';
    return raw.startsWith('data:') ? `data:${raw.length}:${fnv8(raw)}` : raw.slice(0, 400);
  }

  function elementLabel(el) {
    const direct = el.getAttribute?.('alt') || el.getAttribute?.('aria-label') || el.getAttribute?.('title');
    if (norm(direct)) return norm(direct).slice(0, 300);
    if (el.localName === 'svg') {
      const t = el.querySelector(':scope > title');
      if (norm(t?.textContent)) return norm(t.textContent).slice(0, 300);
    }
    const by = el.getAttribute?.('aria-labelledby');
    if (by) {
      const txt = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ');
      if (norm(txt)) return norm(txt).slice(0, 300);
    }
    const cap = el.closest?.('figure')?.querySelector('figcaption');
    return norm(cap?.textContent).slice(0, 300);
  }

  function cssPathOf(el) {
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== document.body && n !== document.documentElement) {
      if (n.id && /^[A-Za-z][\w-]*$/.test(n.id)) {
        parts.unshift(`#${n.id}`);
        return parts.join(' > ');
      }
      const tag = n.localName;
      let idx = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === tag) idx++;
      parts.unshift(`${tag}:nth-of-type(${idx})`);
      n = n.parentElement;
    }
    parts.unshift('body');
    return parts.join(' > ');
  }

  function elementKindOf(el) {
    return VISUAL.has(el?.localName) ? el.localName : 'other';
  }

  function svgLabelsOf(svg) {
    if (!svg || svg.localName !== 'svg') return [];
    const out = [];
    const seen = new Set();
    for (const t of svg.querySelectorAll('title, text')) {
      if (t.localName === 'title' && t.parentElement !== svg) continue;
      const s = norm(t.textContent);
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s.slice(0, 200));
      if (out.length >= 60) break;
    }
    return out;
  }

  function textAround(block, dir, limit) {
    const parts = [];
    let used = 0;
    let n = block;
    while (n && used < limit) {
      const sib = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
      if (sib) {
        n = sib;
        if (isOurs(sib)) continue;
        const t = norm(sib.innerText || sib.textContent);
        if (t) {
          parts[dir < 0 ? 'unshift' : 'push'](t);
          used += t.length;
        }
      } else {
        n = n.parentElement;
        if (!n || n === document.body || n === document.documentElement) break;
      }
    }
    const joined = parts.join('\n');
    return dir < 0 ? joined.slice(-limit) : joined.slice(0, limit);
  }

  // Block-level element after which the inline card goes (never inside a <p> or inline run).
  function placementBlockFor(el) {
    if (!el) return null;
    let b = el.closest('figure') || el;
    const inlineParents = new Set(['p', 'a', 'span', 'button', 'label', 'picture', 'em', 'strong', 'b', 'i', 'small']);
    while (b.parentElement && b.parentElement !== document.body && b.parentElement !== document.documentElement) {
      const disp = getComputedStyle(b).display;
      if (!disp.startsWith('inline') && disp !== 'contents' && !inlineParents.has(b.parentElement.localName)) break;
      b = b.parentElement;
    }
    return b;
  }

  function findPictureElement(anchor, doc = document) {
    const pic = anchor?.picture;
    if (!pic) return null;
    const hint = pic.element || {};
    const ok = (el) => !!el && el.isConnected && el.localName === hint.tag && !isOurs(el)
      && (!hint.src || srcOf(el) === hint.src);
    if (hint.id) {
      const el = doc.getElementById(hint.id);
      if (ok(el)) return el;
    }
    if (pic.selectorHint) {
      try {
        const el = doc.querySelector(pic.selectorHint);
        if (ok(el)) return el;
      } catch {}
    }
    if (hint.tag && (hint.src || hint.label)) {
      for (const el of doc.querySelectorAll(hint.tag)) {
        if (!ok(el)) continue;
        if (hint.src || elementLabel(el) === hint.label) return el;
      }
    }
    return null;
  }

  function quoteFor(kind, label, mode) {
    const noun = { img: 'Image', svg: 'Diagram', canvas: 'Chart', video: 'Video frame', other: 'Page region' }[kind] || 'Picture';
    const base = label ? `${noun}: ${label}` : noun;
    return mode === 'snip' && kind !== 'other' ? `Snip of ${base[0].toLowerCase()}${base.slice(1)}` : base;
  }

  function buildPictureAnchor({ el, box, mode, capture }) {
    const rect = el.getBoundingClientRect();
    const kind = elementKindOf(el);
    const label = elementLabel(el);
    const relBox = mode === 'element' ? { x: 0, y: 0, w: 1, h: 1 } : relBoxOf(box, rect);
    const selectorHint = cssPathOf(el);
    const src = srcOf(el);
    const block = placementBlockFor(el);
    const fig = el.closest('figure');
    const caption = norm(fig?.querySelector('figcaption')?.textContent);
    const before = textAround(block, -1, 900);
    const after = textAround(block, 1, 600);
    const paragraph = [caption, before].filter(Boolean).join('\n').slice(0, 1500);
    const isVideo = el.localName === 'video';
    const dur = isVideo && Number.isFinite(el.duration) ? round4(el.duration) : null;
    return {
      kind: 'picture',
      quote: quoteFor(kind, label, mode),
      prefix: `pic:${fnv8(selectorHint + '|' + src)}`,
      suffix: `box:${relBox.x.toFixed(2)},${relBox.y.toFixed(2)},${relBox.w.toFixed(2)},${relBox.h.toFixed(2)}`,
      paragraph,
      after,
      how: mode === 'snip' ? 'snip-box' : 'element-picker',
      tag: el.localName,
      picture: {
        captureId: uuid(),
        capturedAt: new Date().toISOString(),
        mode,
        elementKind: kind,
        selectorHint,
        element: { tag: el.localName, id: el.id || '', src, label },
        relBox,
        svgLabels: el.localName === 'svg' ? svgLabelsOf(el) : [],
        videoTime: isVideo ? round4(el.currentTime || 0) : null,
        videoDuration: dur,
        videoPaused: isVideo ? !!el.paused : null,
        nearbyText: paragraph.slice(0, 600),
        width: capture?.width || null,
        height: capture?.height || null,
        dataUrl: capture?.dataUrl || null,
      },
    };
  }

  // ---------- Content-script UI: picker, snip box, capture ----------
  let overlay = null;
  let lastContextTarget = null;
  if (hasDom) {
    document.addEventListener('contextmenu', (e) => { lastContextTarget = e.target; }, true);
  }

  function overlayStyles() {
    return `
      :host { all: initial; }
      .hint { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
        font: 13px/1.4 system-ui, sans-serif; background: #1f2430; color: #fff; padding: 8px 14px;
        border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.3); pointer-events: none; max-width: 80vw; }
      .hint.err { background: #8a1c1c; }
      .hl { position: fixed; z-index: 2147483646; border: 2px solid #4f7cff; background: rgba(79,124,255,.12);
        pointer-events: none; border-radius: 3px; display: none; }
      .shade { position: fixed; inset: 0; z-index: 2147483645; cursor: crosshair; background: rgba(15,20,30,.18); }
      .snip { position: fixed; z-index: 2147483646; border: 2px dashed #4f7cff; background: rgba(79,124,255,.10);
        pointer-events: none; display: none; }
    `;
  }

  function removeOverlay() {
    if (!overlay) return;
    overlay.cleanup?.();
    overlay.host.remove();
    overlay = null;
  }

  function makeOverlay(text) {
    removeOverlay();
    const host = document.createElement('doubt-stack-picker');
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = overlayStyles();
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = text;
    root.append(style, hint);
    document.documentElement.appendChild(host);
    overlay = { host, root, hint, cleanup: null };
    return overlay;
  }

  function flashMessage(text, ms = 3500) {
    const o = makeOverlay(text);
    o.hint.classList.add('err');
    const t = setTimeout(() => { if (overlay === o) removeOverlay(); }, ms);
    o.cleanup = () => clearTimeout(t);
  }

  function pickElement() {
    return new Promise((resolve) => {
      const o = makeOverlay('Click a picture, diagram, chart, or video. Press Esc to cancel.');
      const hl = document.createElement('div');
      hl.className = 'hl';
      o.root.appendChild(hl);
      let current = null;
      const show = (el) => {
        current = el;
        if (!el) { hl.style.display = 'none'; return; }
        const r = el.getBoundingClientRect();
        Object.assign(hl.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      };
      const block = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      };
      const onMove = (e) => show(visualElementAt(e.clientX, e.clientY));
      const onClick = (e) => {
        if (!e.isTrusted) return;
        block(e);
        const el = visualElementAt(e.clientX, e.clientY);
        if (!el) return;
        finish(el);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { block(e); finish(null); }
      };
      const opts = { capture: true };
      document.addEventListener('mousemove', onMove, opts);
      document.addEventListener('pointerdown', block, opts);
      document.addEventListener('mousedown', block, opts);
      document.addEventListener('mouseup', block, opts);
      document.addEventListener('click', onClick, opts);
      document.addEventListener('keydown', onKey, opts);
      o.cleanup = () => {
        document.removeEventListener('mousemove', onMove, opts);
        document.removeEventListener('pointerdown', block, opts);
        document.removeEventListener('mousedown', block, opts);
        document.removeEventListener('mouseup', block, opts);
        document.removeEventListener('click', onClick, opts);
        document.removeEventListener('keydown', onKey, opts);
      };
      function finish(el) {
        if (overlay === o) removeOverlay();
        resolve(el ? { el, box: el.getBoundingClientRect(), mode: 'element' } : null);
      }
    });
  }

  function snipBox() {
    return new Promise((resolve) => {
      const o = makeOverlay('Drag a box over what you want to ask about. Press Esc to cancel.');
      const shade = document.createElement('div');
      shade.className = 'shade';
      const rectEl = document.createElement('div');
      rectEl.className = 'snip';
      o.root.append(shade, rectEl);
      let start = null;
      let box = null;
      const draw = (x, y) => {
        const left = Math.min(start.x, x);
        const top = Math.min(start.y, y);
        box = { left, top, width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
        Object.assign(rectEl.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${box.width}px`, height: `${box.height}px` });
      };
      shade.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        start = { x: e.clientX, y: e.clientY };
        box = null;
        try { shade.setPointerCapture(e.pointerId); } catch {}
      });
      shade.addEventListener('pointermove', (e) => { if (start) draw(e.clientX, e.clientY); });
      shade.addEventListener('pointerup', (e) => {
        if (!start) return;
        draw(e.clientX, e.clientY);
        start = null;
        if (box && box.width >= MIN_SNIP && box.height >= MIN_SNIP) finish(box);
        else rectEl.style.display = 'none';
      });
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
      };
      document.addEventListener('keydown', onKey, true);
      o.cleanup = () => document.removeEventListener('keydown', onKey, true);
      function finish(b) {
        if (overlay === o) removeOverlay();
        if (!b) return resolve(null);
        resolve({ el: underlyingElement(b), box: b, mode: 'snip' });
      }
    });
  }

  // The element a snip box sits on: a visual element under the box if any, else the block under its centre.
  function underlyingElement(box) {
    const pts = [
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + box.width * 0.25, box.top + box.height * 0.25],
      [box.left + box.width * 0.75, box.top + box.height * 0.75],
    ];
    for (const [x, y] of pts) {
      const v = visualElementAt(x, y);
      if (v) return v;
    }
    const [cx, cy] = pts[0];
    for (const el of document.elementsFromPoint(cx, cy)) {
      if (isOurs(el) || el === document.documentElement || el === document.body) continue;
      return el;
    }
    return document.body;
  }

  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  async function captureBox(box) {
    // Let the overlay disappear from the composited frame before the screenshot.
    await nextFrame();
    await nextFrame();
    await new Promise((r) => setTimeout(r, 30));
    const vb = {
      left: Math.max(0, box.left),
      top: Math.max(0, box.top),
      width: Math.min(innerWidth, box.left + box.width) - Math.max(0, box.left),
      height: Math.min(innerHeight, box.top + box.height) - Math.max(0, box.top),
    };
    if (vb.width < 2 || vb.height < 2) throw new Error('That picture is not visible on screen. Scroll it into view and try again.');
    const res = await chrome.runtime.sendMessage({
      type: 'ds.picture.capture',
      box: vb,
      viewport: { w: innerWidth, h: innerHeight },
    });
    if (!res?.ok || !res.dataUrl) throw new Error(res?.error || 'Could not capture the tab.');
    return res;
  }

  // mode: 'element' | 'snip' | 'context' (element under the last right-click).
  // Resolves { anchor, block } or null when cancelled.
  async function startCapture(mode) {
    if (!hasDom || window !== window.top) return null;
    let picked;
    if (mode === 'context') {
      const el = visualElementFrom(lastContextTarget);
      if (!el) {
        flashMessage('Right-click a picture, diagram, chart, or video first.');
        return null;
      }
      picked = { el, box: el.getBoundingClientRect(), mode: 'element' };
    } else {
      picked = mode === 'snip' ? await snipBox() : await pickElement();
    }
    if (!picked) return null;
    try {
      const capture = await captureBox(picked.box);
      const anchor = buildPictureAnchor({ el: picked.el, box: picked.box, mode: picked.mode, capture });
      return { anchor, block: placementBlockFor(picked.el), element: picked.el };
    } catch (e) {
      flashMessage(`Couldn't capture the picture: ${e.message || e}`);
      return null;
    }
  }

  // ---------- Region highlight redraw ----------
  let regions = null;
  function ensureRegions() {
    if (regions?.host.isConnected) return regions;
    const host = document.createElement('doubt-stack-regions');
    host.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483640;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .r { position: absolute; border: 2px solid #4f7cff; border-radius: 3px; box-sizing: border-box;
        background: rgba(79,124,255,.08); pointer-events: none; }
      .r[data-active="0"] { border-style: dashed; border-color: rgba(79,124,255,.6); background: transparent; }
      .r[data-pending="1"] { border-color: #f0a020; background: rgba(240,160,32,.10); }
      .lbl { position: absolute; left: -2px; top: -20px; font: 11px/16px system-ui, sans-serif; color: #fff;
        background: #4f7cff; padding: 1px 6px; border-radius: 4px 4px 0 0; white-space: nowrap; max-width: 260px;
        overflow: hidden; text-overflow: ellipsis; }
      .r[data-pending="1"] .lbl { background: #f0a020; }
    `;
    root.appendChild(style);
    document.documentElement.appendChild(host);
    regions = { host, root, items: [], boxes: new Map(), raf: 0 };
    const reposition = () => {
      if (regions.raf) return;
      regions.raf = requestAnimationFrame(() => { regions.raf = 0; layoutRegions(); });
    };
    addEventListener('scroll', reposition, { capture: true, passive: true });
    addEventListener('resize', reposition, { passive: true });
    return regions;
  }

  function layoutRegions() {
    if (!regions) return;
    const seen = new Set();
    for (const it of regions.items) {
      seen.add(it.key);
      let div = regions.boxes.get(it.key);
      if (!div) {
        div = document.createElement('div');
        div.className = 'r';
        const lbl = document.createElement('span');
        lbl.className = 'lbl';
        div.appendChild(lbl);
        regions.root.appendChild(div);
        regions.boxes.set(it.key, div);
      }
      div.dataset.doubtId = it.key;
      div.dataset.active = it.active ? '1' : '0';
      div.dataset.pending = it.pending ? '1' : '0';
      div.firstChild.textContent = it.label || '';
      const r = it.el?.isConnected ? it.el.getBoundingClientRect() : null;
      if (!r || (r.width === 0 && r.height === 0)) {
        div.style.display = 'none';
        continue;
      }
      const b = absBoxFromRel(it.relBox, r);
      Object.assign(div.style, {
        display: 'block',
        left: `${b.left + scrollX}px`,
        top: `${b.top + scrollY}px`,
        width: `${Math.max(4, b.width)}px`,
        height: `${Math.max(4, b.height)}px`,
      });
    }
    for (const [k, div] of [...regions.boxes.entries()]) {
      if (!seen.has(k)) { div.remove(); regions.boxes.delete(k); }
    }
  }

  // items: [{ key, el, relBox, label, active, pending }]
  function renderRegions(items) {
    if (!hasDom) return;
    if (!items.length && !regions) return;
    const reg = ensureRegions();
    reg.items = items;
    layoutRegions();
  }

  function pictureLabel(anchor, lesson) {
    const pic = anchor?.picture || {};
    if (!pic.handle) return 'New picture';
    const e = (lesson?.library || []).find((x) => x.handle === pic.handle);
    return e?.title && e.title !== pic.handle ? `${pic.handle} · ${e.title}` : pic.handle;
  }

  // ---------- Background service ----------
  // env: { captureVisibleTab(windowId) -> dataUrl, cropImage(dataUrl, box, viewport) -> {dataUrl,width,height},
  //        coordinator, isPanelSender(sender), sendToTab(tabId, msg) -> Promise, getActiveTabId() }
  function createPictureService(env) {
    const num = (v) => Number.isFinite(Number(v)) ? Number(v) : NaN;
    async function handle(msg, sender = {}) {
      const fromPanel = !!env.isPanelSender?.(sender);
      switch (msg.type) {
        case 'ds.picture.capture': {
          if (!sender.tab) return { ok: false, error: 'Pictures can only be captured from a page.' };
          const box = { left: num(msg.box?.left), top: num(msg.box?.top), width: num(msg.box?.width), height: num(msg.box?.height) };
          const viewport = { w: num(msg.viewport?.w), h: num(msg.viewport?.h) };
          if (![box.left, box.top, box.width, box.height, viewport.w, viewport.h].every(Number.isFinite) || box.width < 1 || box.height < 1) {
            return { ok: false, error: 'Bad capture box.' };
          }
          const shot = await env.captureVisibleTab(sender.tab.windowId);
          const out = await env.cropImage(shot, box, viewport);
          return { ok: true, dataUrl: out.dataUrl, width: out.width, height: out.height };
        }
        case 'ds.picture.start': {
          if (!fromPanel) return { ok: false, rejected: true, error: 'Only the side panel can start the picker.' };
          const tabId = msg.tabId ?? env.getActiveTabId?.();
          if (tabId == null) return { ok: false, error: 'Open a page first.' };
          const type = msg.mode === 'snip' ? 'start-picture-snip' : 'start-picture-picker';
          try {
            await env.sendToTab(tabId, { type });
            return { ok: true };
          } catch {
            return { ok: false, error: "Doubt Stack can't capture pictures on this page. Reload the page and try again." };
          }
        }
        case 'ds.picture.read': {
          if (!fromPanel) return { ok: false, rejected: true, error: 'Only the side panel can read saved pictures.' };
          const res = await env.coordinator.callHelper('picture.read', { lessonId: msg.lessonId, handle: msg.handle });
          return { ok: true, dataUrl: res.dataUrl, entry: res.entry };
        }
        case 'ds.picture.rename': {
          if (!fromPanel) return { ok: false, rejected: true, error: 'Rename pictures from the side panel.' };
          const res = await env.coordinator.callHelper('picture.rename', { lessonId: msg.lessonId, handle: msg.handle, title: msg.title });
          const lesson = env.coordinator.cache.get(msg.lessonId);
          if (lesson && Array.isArray(res.library)) lesson.library = res.library;
          env.coordinator.broadcastForLesson(msg.lessonId);
          return { ok: true, entry: res.entry };
        }
        default:
          return { ok: false, error: `Unknown picture message ${msg.type}` };
      }
    }
    return {
      handles: (msg) => typeof msg?.type === 'string' && msg.type.startsWith('ds.picture.'),
      handle: (msg, sender) => handle(msg, sender).catch((e) => ({ ok: false, error: e?.message || String(e) })),
    };
  }

  // ---------- Side panel ----------
  const panelCache = new Map(); // `${lessonId}|${handle}` -> dataUrl | Promise
  const renaming = new Map();   // `${lessonId}|${handle}` -> draft title while the Rename box is open
  let panelEnv = null;

  function panelStyles() {
    return `
      .ds-pic { margin: 6px 0 2px; display: flex; flex-direction: column; gap: 4px; }
      .ds-pic img { max-width: 100%; max-height: 220px; object-fit: contain; align-self: flex-start;
        border: 1px solid var(--border, rgba(127,127,127,.35)); border-radius: 6px; background: #fff; }
      .ds-pic-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; min-width: 0; }
      .ds-pic-handle { font-family: ui-monospace, monospace; opacity: .75; }
      .ds-pic-title { font-weight: 600; overflow-wrap: anywhere; }
      .ds-pic-meta input { font: inherit; padding: 2px 6px; min-width: 0; flex: 1; }
      .ds-pic-meta button { font: inherit; font-size: 11px; padding: 1px 8px; cursor: pointer; }
      .ds-pic-extra, .ds-pic-missing { font-size: 11px; opacity: .7; }
      .ds-pictures { margin: 4px 12px; display: flex; flex-direction: column; gap: 4px; }
      .ds-pictures > h3 { font-size: 12px; margin: 4px 0 0; opacity: .8; font-weight: 600; }
    `;
  }

  function installPanel({ quickbar, send, getTabId }) {
    panelEnv = { send, getTabId, rerender: null, list: null };
    const style = document.createElement('style');
    style.textContent = panelStyles();
    document.head.appendChild(style);
    if (!quickbar) return;
    for (const [mode, label, title] of [
      ['element', 'Picture', 'Pick a picture, diagram, chart, or video on the page'],
      ['snip', 'Snip', 'Drag a box over any part of the page'],
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn-chip';
      b.dataset.action = mode === 'snip' ? 'picture-snip' : 'picture-pick';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', async () => {
        const res = await send({ type: 'ds.picture.start', mode, tabId: getTabId?.() ?? null });
        b.title = res && !res.ok && res.error ? res.error : title;
      });
      quickbar.appendChild(b);
    }
    const list = document.createElement('section');
    list.className = 'ds-pictures';
    list.dataset.pictureList = '1';
    list.hidden = true;
    quickbar.after(list);
    panelEnv.list = list;
  }

  // "@pic-N  Title  [Rename]" — or an inline rename box while renaming.
  function buildTitleRow(lesson, handle) {
    const entry = (lesson?.library || []).find((e) => e.handle === handle);
    const key = `${lesson?.id || ''}|${handle}`;
    const row = document.createElement('div');
    row.className = 'ds-pic-meta';
    row.dataset.pictureHandle = handle;
    const h = document.createElement('span');
    h.className = 'ds-pic-handle';
    h.textContent = handle;
    row.appendChild(h);
    if (renaming.has(key)) {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = renaming.get(key);
      input.maxLength = 80;
      input.dataset.action = 'picture-rename-input';
      input.setAttribute('aria-label', `New title for ${handle}`);
      input.addEventListener('input', () => renaming.set(key, input.value));
      const close = () => { renaming.delete(key); row.replaceWith(buildTitleRow(lesson, handle)); };
      const commit = async () => {
        const title = input.value.trim();
        if (!title || title === entry?.title) return close();
        const res = await panelEnv?.send({ type: 'ds.picture.rename', lessonId: lesson.id, handle, title });
        renaming.delete(key);
        if (!res?.ok) {
          row.replaceWith(buildTitleRow(lesson, handle));
          return;
        }
        panelEnv?.rerender?.();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); void commit(); }
        if (e.key === 'Escape') { e.preventDefault(); close(); }
      });
      const save = document.createElement('button');
      save.type = 'button';
      save.textContent = 'Save';
      save.dataset.action = 'picture-rename-save';
      save.addEventListener('click', () => void commit());
      row.append(input, save);
      queueMicrotask(() => { if (input.isConnected && document.activeElement !== input) input.focus(); });
      return row;
    }
    const t = document.createElement('span');
    t.className = 'ds-pic-title';
    t.textContent = entry?.title || '';
    row.appendChild(t);
    if (lesson?.id && entry) {
      const rn = document.createElement('button');
      rn.type = 'button';
      rn.textContent = 'Rename';
      rn.dataset.action = 'picture-rename';
      rn.addEventListener('click', () => {
        renaming.set(key, entry.title || '');
        row.replaceWith(buildTitleRow(lesson, handle));
      });
      row.appendChild(rn);
    }
    return row;
  }

  // Pictures in this Lesson: handle + title + Rename (no thumbnails).
  function renderPanelPictures(lesson) {
    const list = panelEnv?.list;
    if (!list) return;
    if (list.contains(document.activeElement)) return; // don't clobber an open rename box
    const pics = (lesson?.library || []).filter((e) => e?.kind === 'picture');
    list.replaceChildren();
    list.hidden = !pics.length;
    if (!pics.length) return;
    const h = document.createElement('h3');
    h.textContent = 'Pictures in this Lesson';
    list.appendChild(h);
    for (const e of pics) list.appendChild(buildTitleRow(lesson, e.handle));
  }

  function fmtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
  }

  function loadSavedPicture(img, lesson, handle) {
    const key = `${lesson.id}|${handle}`;
    const cached = panelCache.get(key);
    if (typeof cached === 'string') { img.src = cached; return; }
    const p = cached || panelEnv.send({ type: 'ds.picture.read', lessonId: lesson.id, handle }).then((res) => {
      if (res?.ok && res.dataUrl) { panelCache.set(key, res.dataUrl); return res.dataUrl; }
      panelCache.delete(key);
      return null;
    });
    panelCache.set(key, p);
    p.then((url) => {
      if (url) { img.src = url; return; }
      const miss = document.createElement('div');
      miss.className = 'ds-pic-missing';
      miss.textContent = "The saved picture couldn't be loaded. Check that the helper is running, then reopen the panel.";
      img.replaceWith(miss);
    });
  }

  // Adds the saved picture, its @pic-N handle, title, and Rename to an anchor bar in the panel.
  function decoratePanelAnchor(bar, anchor, lesson) {
    if (!bar || anchor?.kind !== 'picture' || !anchor.picture) return;
    const pic = anchor.picture;
    const wrap = document.createElement('div');
    wrap.className = 'ds-pic';
    const img = document.createElement('img');
    img.alt = anchor.quote || 'Saved picture';
    img.dataset.dsPicture = '1';
    if (pic.dataUrl) img.src = pic.dataUrl;
    else if (pic.handle && lesson?.id && panelEnv) loadSavedPicture(img, lesson, pic.handle);
    wrap.appendChild(img);
    if (pic.handle) wrap.appendChild(buildTitleRow(lesson, pic.handle));
    const extras = [];
    if (pic.videoTime != null) extras.push(`Video at ${fmtTime(pic.videoTime)}`);
    if (Array.isArray(pic.svgLabels) && pic.svgLabels.length) extras.push(`${pic.svgLabels.length} diagram labels`);
    if (extras.length) {
      const ex = document.createElement('div');
      ex.className = 'ds-pic-extra';
      ex.textContent = extras.join(' · ');
      wrap.appendChild(ex);
    }
    bar.appendChild(wrap);
  }

  globalThis.DSPictureCapture = {
    // pure
    relBoxOf,
    absBoxFromRel,
    cropRect,
    cropDataUrl,
    // content
    visualElementFrom,
    visualElementAt,
    elementLabel,
    cssPathOf,
    svgLabelsOf,
    placementBlockFor,
    findPictureElement,
    buildPictureAnchor,
    startCapture,
    renderRegions,
    pictureLabel,
    // background
    createPictureService,
    // panel
    installPanel,
    decoratePanelAnchor,
    renderPanelPictures,
    setPanelRerender(fn) { if (panelEnv) panelEnv.rerender = fn; },
  };
})();
