// PROTOTYPE for ticket 13. Throwaway code.
// Runs on every page. Alt+click and marks work as in the first test version. For variants B and D
// it also puts doubt cards into the page itself, in a Shadow DOM host right after the paragraph,
// and counts what the page does to them (removes them, moves them, overflows), so the panel can
// show it and take a card back when the page won't keep it.
(() => {
  if (globalThis.__dsProtoContent) return;
  globalThis.__dsProtoContent = true;
  const T = globalThis.DSText, R = globalThis.DSTree, U = globalThis.DSUnit;
  const HOST_TAG = 'doubt-stack-slot';
  const HOST_CSS = `:host { all: initial !important; display: block !important; margin: 6px 0 14px !important; max-width: 100%; position: relative; z-index: 1; clear: both; }
.ds.flash .ds-slot > * { animation: dsflash 1.4s ease-out; }
@keyframes dsflash { from { box-shadow: 0 0 0 5px rgba(41,73,174,.35); } to { box-shadow: 0 0 0 0 transparent; } }
`;

  const marks = new Map(); // root doubt id -> { quote, prefix, held, range }
  let activeId = null;
  let pendingRange = null, pendingQuote = null;
  let marksUrl = location.href;
  let lastMissing = null;
  const hl = { all: new Highlight(), active: new Highlight(), pending: new Highlight(), held: new Highlight(), flash: new Highlight() };
  hl.active.priority = 2; hl.held.priority = 1; hl.pending.priority = 3; hl.flash.priority = 4;
  CSS.highlights.set('dsp', hl.all);
  CSS.highlights.set('dsp-active', hl.active);
  CSS.highlights.set('dsp-pending', hl.pending);
  CSS.highlights.set('dsp-held', hl.held);
  CSS.highlights.set('dsp-flash', hl.flash);

  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch {} };
  const isHost = (n) => n && n.nodeType === 1 && n.tagName === 'DOUBT-STACK-SLOT';
  const hostInPath = (e) => e.composedPath().find(isHost) || null;

  function pageText() {
    const t = (document.body && document.body.innerText) || '';
    return t.length > 2_000_000 ? t.slice(0, 2_000_000) : t;
  }

  function capture(found) {
    if (!found) return;
    if (marksUrl !== location.href) { marks.clear(); marksUrl = location.href; }
    pendingRange = found.range;
    pendingQuote = found.anchor.quote;
    repaint();
    const blk = T.blockOf(found.range.startContainer);
    let unit;
    try { unit = U.collectUnit(blk, found.anchor); } catch (e) {
      unit = { kind: 'section', site: U.siteInfo(), label: document.title, blocks: [{ tag: 'p', text: found.anchor.paragraph || found.anchor.quote }], at: 0, capturedAt: Date.now(), error: String(e) };
    }
    send({ type: 'cs.capture', anchor: found.anchor, unit, source: { url: location.href, title: document.title }, at: Date.now() });
    document.getSelection()?.removeAllRanges();
  }

  // Alt+click a sentence on the page, or inside an answer in an in-page card (a nested doubt).
  function onPointer(e) {
    if (!e.altKey || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== 'click') return;
    const host = hostInPath(e);
    if (host) return nestedFromHost(e, host);
    const fromSel = T.anchorFromSelection();
    capture(fromSel || T.anchorAtPoint(e.clientX, e.clientY));
  }
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('mousedown', onPointer, true);
  window.addEventListener('click', onPointer, true);

  function nestedFromHost(e, host) {
    const path = e.composedPath();
    const blk = path.find((n) => n.nodeType === 1 && n.dataset && n.dataset.bi !== undefined && n.closest('.ds-a'));
    const a = blk && blk.closest('.ds-a');
    if (!blk || !a) return;
    let cp = null;
    try { cp = document.caretPositionFromPoint(e.clientX, e.clientY, { shadowRoots: [host.shadowRoot] }); } catch {}
    const anchor = R.anchorInBlock(document, blk, cp && cp.offsetNode, cp ? cp.offset : 0);
    if (!anchor) return;
    send({ type: 'cs.action', url: location.href, action: 'nested', parent: a.dataset.id, turn: +a.dataset.turn, block: +blk.dataset.bi, anchor });
  }

  // A plain click on a mark tells the panel. It doesn't block the click.
  window.addEventListener('click', (e) => {
    if (e.altKey || e.button !== 0 || hostInPath(e)) return;
    if (!document.getSelection()?.isCollapsed) return;
    for (const [id, m] of marks) {
      if (m.range && T.pointInRange(m.range, e.clientX, e.clientY)) {
        activeId = id;
        repaint();
        send({ type: 'cs.markClicked', doubtId: id, url: location.href });
        return;
      }
    }
  }, true);

  function repaint() {
    hl.all.clear(); hl.active.clear(); hl.pending.clear(); hl.held.clear();
    for (const [id, m] of marks) {
      if (!T.rangeAlive(m.range)) continue;
      (m.held ? hl.held : id === activeId ? hl.active : hl.all).add(m.range);
    }
    if (pendingRange && T.rangeAlive(pendingRange)) hl.pending.add(pendingRange);
  }

  // Find saved quotes again after the page re-rendered or a virtualized row came back.
  function reanchor() {
    let changed = false;
    const lost = [...marks.values()].filter((m) => !T.rangeAlive(m.range));
    const pendLost = !!pendingQuote && !T.rangeAlive(pendingRange);
    if (lost.length || pendLost) {
      const idx = T.pageIndex(document.body);
      for (const m of lost) { m.range = T.findQuote(idx, m.quote, m.prefix); if (m.range) changed = true; }
      if (pendLost) { pendingRange = T.findQuote(idx, pendingQuote, ''); if (pendingRange) changed = true; }
    }
    const missing = [...marks.entries()].filter(([, m]) => !T.rangeAlive(m.range)).map(([id]) => id);
    if (missing.join() !== lastMissing) {
      lastMissing = missing.join();
      send({ type: 'cs.marksStatus', url: location.href, missing });
    }
    repaint();
    return changed;
  }

  // ---------- in-page cards (variants B and D) ----------
  let view = null; // what the panel wants on this page, or null
  const hosts = new Map(); // group key -> { host, root, wrap, blk, key }
  const stats = new Map(); // group key -> what the page did to that card
  const intentional = new WeakSet();
  let styleHow = null;

  function statsOf(key) {
    let s = stats.get(key);
    if (!s) stats.set(key, s = { inserted: 0, removedByPage: 0, putBack: 0, moved: 0, removals: [], moves: [], gaveUp: false, virtualized: false, overflow: false, markdownErrors: 0, lastError: null });
    return s;
  }

  function makeHost(key) {
    const host = document.createElement(HOST_TAG);
    host.dataset.dsUi = '';
    host.dataset.key = key;
    const root = host.attachShadow({ mode: 'open' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(HOST_CSS + R.CSS);
      root.adoptedStyleSheets = [sheet];
      styleHow = 'constructed stylesheet';
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = HOST_CSS + R.CSS;
      root.append(st);
      styleHow = `<style> element (constructed stylesheet failed: ${e.message})`;
    }
    const wrap = document.createElement('div');
    wrap.className = 'ds';
    root.append(wrap);
    const hh = { host, root, wrap, blk: null, key, focusKey: null };
    // Remember which box had focus, so a card the page removed and we put back gets it again.
    root.addEventListener('focusin', (e) => { hh.focusKey = e.target.dataset && e.target.dataset.key || null; });
    root.addEventListener('focusout', () => setTimeout(() => { if (host.isConnected && !root.activeElement) hh.focusKey = null; }, 0));
    // Keep the page's own handlers away from typing and clicks inside the card. ChatGPT, for
    // one, sends any keystroke outside a text box to its composer.
    for (const t of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'paste', 'copy', 'cut', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'focusin', 'focusout', 'contextmenu']) {
      root.addEventListener(t, (e) => e.stopPropagation());
    }
    return hh;
  }

  function hostBlock(range) {
    let b = T.blockOf(range.startContainer);
    const pre = range.startContainer.parentElement && range.startContainer.parentElement.closest('pre');
    if (pre) b = pre;
    const cell = b.closest('td, th');
    if (cell) b = cell.closest('table') || b;
    return b;
  }
  function placedRight(hh, blk) {
    if (blk.tagName === 'LI') return hh.host.parentElement === blk;
    return blk.nextElementSibling === hh.host;
  }
  function place(hh, blk) {
    if (blk.tagName === 'LI') {
      const nested = [...blk.children].find((c) => c.tagName === 'UL' || c.tagName === 'OL');
      if (nested) blk.insertBefore(hh.host, nested); else blk.append(hh.host);
    } else blk.after(hh.host);
    hh.blk = blk;
    statsOf(hh.key).virtualized = U.virtualized(blk);
  }
  // Measure after the card is painted: does it stick out of the box around it?
  function measure(hh) {
    if (hh.measuring) return;
    hh.measuring = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      hh.measuring = false;
      if (!hh.host.isConnected) return;
      const s = statsOf(hh.key);
      const out = U.spillsOut(hh.host);
      const was = s.overflow;
      s.overflow = !!out;
      if (out) s.overflowIn = `${out.tag}${out.cls ? '.' + out.cls.split(' ')[0] : ''}${out.clipped ? ' (clipped)' : ''}`;
      if (was !== s.overflow) report();
    }));
  }

  function renderHosts() {
    const want = new Map();
    if (view) {
      const L = view.lesson;
      for (const id of view.onPage) {
        const d = R.byId(L, id), m = marks.get(id);
        if (!d || !m || !T.rangeAlive(m.range)) continue;
        const key = R.groupKey(d);
        if (!want.has(key)) want.set(key, { key, range: m.range, items: [] });
        want.get(key).items.push({ doubt: d });
      }
      if (view.draftOnPage && view.draftKey && pendingRange && T.rangeAlive(pendingRange)) {
        const key = view.draftKey;
        if (!want.has(key)) want.set(key, { key, range: pendingRange, items: [] });
        want.get(key).items.push({ draft: true });
      }
    }
    for (const [key, hh] of hosts) {
      if (want.has(key)) continue;
      intentional.add(hh.host);
      hh.host.remove();
      hosts.delete(key);
    }
    const now = Date.now();
    for (const [key, g] of want) {
      let hh = hosts.get(key);
      const blk = hostBlock(g.range);
      const s = statsOf(key);
      if (!hh) { hh = makeHost(key); hosts.set(key, hh); s.inserted++; place(hh, blk); }
      else if (!hh.host.isConnected) { s.putBack++; hh.counted = false; place(hh, blk); hh.refocus = hh.focusKey; }
      else if (hh.blk !== blk || !placedRight(hh, blk)) {
        s.moved++;
        s.moves = s.moves.filter((t) => now - t < 10000);
        s.moves.push(now);
        if (s.moves.length > 8) s.gaveUp = true;
        place(hh, blk);
      }
      paintHost(hh, g);
      if (hh.refocus) {
        const t = hh.root.querySelector(`textarea[data-key="${hh.refocus}"]`);
        const act = document.activeElement;
        if (t && (!act || act === document.body || act === hh.host)) { t.focus({ preventScroll: true }); s.focusRestored = (s.focusRestored || 0) + 1; }
        hh.refocus = null;
      }
    }
    report();
  }

  function paintHost(hh, g) {
    const keep = R.saveInputs(hh.root);
    const s = statsOf(hh.key);
    const ctx = {
      doc: document, L: view.lesson, draft: view.draft, values: keep.values, children: 'inline', showQuote: false,
      isOpen: (id) => view.open.includes(id), tabOf: (k) => view.tabs[k],
      act: (type, p) => send({ type: 'cs.action', url: location.href, action: type, ...p }),
      report: (what, e) => { s.markdownErrors++; s.lastError = `${what}: ${(e && e.message) || e}`; },
    };
    hh.wrap.className = 'ds' + (U.pageIsDark(hh.blk || document.body) ? ' dark' : '');
    hh.wrap.textContent = '';
    try {
      hh.wrap.append(R.renderSlot(ctx, g.items, g.key));
    } catch (e) {
      s.lastError = `render: ${e.message}`;
      hh.wrap.textContent = `Doubt Stack couldn't draw this card here: ${e.message}`;
    }
    R.restoreInputs(hh.root, keep);
    measure(hh);
  }

  function updateText(id, turn, text) {
    if (!view) return;
    const d = R.byId(view.lesson, id);
    if (d && d.turns[turn]) d.turns[turn].a = text;
    for (const hh of hosts.values()) {
      const a = hh.root.querySelector(`.ds-a[data-id="${id}"][data-turn="${turn}"]`);
      if (a) { R.renderMarkdown(document, a, text, (w, e) => { const s = statsOf(hh.key); s.markdownErrors++; s.lastError = `${w}: ${e.message}`; }); measure(hh); }
    }
  }

  function focusDraftInPage() {
    for (const hh of hosts.values()) {
      const t = hh.root.querySelector('textarea[data-key="draft"]');
      if (t) {
        const r = hh.host.getBoundingClientRect();
        if (r.bottom > innerHeight || r.top < 0) hh.host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        t.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  }

  let reportTimer = null;
  function report() {
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => {
      const status = {};
      for (const [k, s] of stats) {
        const { removals, moves, ...rest } = s;
        status[k] = { ...rest, onPage: !!(hosts.get(k) && hosts.get(k).host.isConnected) };
      }
      send({ type: 'cs.hostStatus', url: location.href, status, styleHow, site: U.siteInfo() });
    }, 150);
  }

  // Watch for the page removing or moving a card, and for marks losing their text.
  let moTimer = null;
  const mo = new MutationObserver(() => {
    if (!marks.size && !hosts.size && !pendingQuote) return;
    clearTimeout(moTimer);
    // A card the page just removed goes back at once, before the next keystroke can land on
    // the page instead of the card. Everything else waits for the page to settle.
    for (const hh of hosts.values()) if (!hh.host.isConnected && !intentional.has(hh.host) && !hh.counted) return check();
    moTimer = setTimeout(check, 200);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  function check() {
    let need = false;
    const now = Date.now();
    for (const [key, hh] of hosts) {
      if (!hh.host.isConnected) {
        if (intentional.has(hh.host) || hh.counted) continue;
        hh.counted = true; // don't count this same removal twice
        const s = statsOf(key);
        s.removedByPage++;
        s.removals = s.removals.filter((t) => now - t < 30000);
        s.removals.push(now);
        if (s.removals.length >= 5) s.gaveUp = true;
        need = true;
      } else if (hh.blk && (!hh.blk.isConnected || !placedRight(hh, hh.blk))) need = true;
    }
    const changed = reanchor();
    if (need || changed) renderHosts();
  }

  // Single-page apps change the URL without reloading the content script.
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (marksUrl !== location.href) {
      marks.clear(); pendingRange = null; pendingQuote = null; activeId = null; lastMissing = null; view = null;
      renderHosts();
      repaint();
    }
    send({ type: 'cs.navigated', url: location.href, title: document.title });
  }, 700);

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    switch (msg.type) {
      case 'capture-selection': {
        const found = T.anchorFromSelection();
        if (found) capture(found);
        reply({ ok: !!found });
        return;
      }
      case 'sync': {
        if (msg.url && msg.url !== location.href) return;
        marksUrl = location.href;
        const keep = new Map();
        for (const a of msg.anchors || []) {
          const old = marks.get(a.id);
          keep.set(a.id, old && old.quote === a.quote ? { ...old, held: a.held } : { quote: a.quote, prefix: a.prefix, held: a.held, range: null });
        }
        marks.clear();
        for (const [k, v] of keep) marks.set(k, v);
        if (msg.pending) {
          if (pendingQuote !== msg.pending.quote) { pendingQuote = msg.pending.quote; pendingRange = null; }
        } else { pendingQuote = null; pendingRange = null; }
        if (msg.active !== undefined) activeId = msg.active;
        view = msg.view || null;
        lastMissing = null;
        reanchor();
        renderHosts();
        if (msg.focusDraft) focusDraftInPage();
        reply({ ok: true, missing: [...marks.entries()].filter(([, m]) => !T.rangeAlive(m.range)).map(([id]) => id) });
        return;
      }
      case 'text':
        if (!msg.url || msg.url === location.href) updateText(msg.id, msg.turn, msg.text);
        return;
      case 'scrollTo': {
        const m = marks.get(msg.doubtId);
        if (m && T.rangeAlive(m.range)) {
          m.range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          activeId = msg.doubtId;
          repaint();
          reply({ ok: true });
        } else reply({ ok: false });
        return;
      }
      case 'scrollToHost': {
        const hh = hosts.get(msg.key);
        if (hh && hh.host.isConnected) {
          const target = (msg.id && hh.root.querySelector(`.ds-card[data-id="${msg.id}"]`)) || hh.host;
          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          hh.wrap.classList.remove('flash'); void hh.wrap.offsetWidth; hh.wrap.classList.add('flash');
          reply({ ok: true });
        } else reply({ ok: false });
        return;
      }
      case 'scrollToText': {
        const r = T.findQuote(T.pageIndex(document.body), msg.quote, '');
        if (r) {
          r.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          hl.flash.clear(); hl.flash.add(r);
          setTimeout(() => hl.flash.clear(), 1600);
          reply({ ok: true });
        } else reply({ ok: false });
        return;
      }
      case 'demoPick': {
        let picks = [];
        try {
          picks = U.pickOnScreen(3).map(({ found, blk }) => ({ anchor: found.anchor, unit: U.collectUnit(blk, found.anchor) }));
        } catch (e) { reply({ picks: [], error: e.message }); return; }
        reply({ picks, site: U.siteInfo() });
        return;
      }
      case 'clearSelection': {
        const s = document.getSelection();
        const n = s && s.anchorNode;
        const el = n && (n.nodeType === 1 ? n : n.parentElement);
        const had = !!(s && !s.isCollapsed && s.rangeCount && !(el && el.closest(HOST_TAG)));
        if (had) s.removeAllRanges();
        reply({ cleared: had });
        return;
      }
      case 'ping':
        reply({ ok: true, url: location.href, title: document.title, marks: marks.size, hosts: hosts.size, site: U.siteInfo() });
        return;
    }
  });

  send({ type: 'cs.ready', url: location.href, title: document.title });
})();
