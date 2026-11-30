// Runs on every page. Alt+click a sentence (or select text and press the shortcut) to capture it.
// Marks are drawn with CSS.highlights, so the page's own DOM is never changed.
(() => {
  if (globalThis.__doubtStackContent) return;
  globalThis.__doubtStackContent = true;
  const T = globalThis.DSText;

  const marks = new Map(); // doubtId -> { quote, prefix, range }
  let activeId = null;
  let pendingRange = null; // the capture not yet asked about
  const hlAll = new Highlight();
  const hlActive = new Highlight();
  const hlPending = new Highlight();
  hlActive.priority = 2;
  hlPending.priority = 1;
  CSS.highlights.set('doubtstack', hlAll);
  CSS.highlights.set('doubtstack-active', hlActive);
  CSS.highlights.set('doubtstack-pending', hlPending);

  const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch {} };

  function pageText() {
    const t = (document.body && document.body.innerText) || '';
    return t.length > 2_000_000 ? t.slice(0, 2_000_000) : t;
  }

  function capture(found) {
    if (!found) return;
    const curSource = normUrl(location.href);
    if (marksSource !== curSource) { marks.clear(); marksSource = curSource; }
    pendingRange = found.range;
    repaint();
    send({
      type: 'cs.capture',
      anchor: found.anchor,
      source: { url: location.href, title: document.title },
      pageText: pageText(),
      at: Date.now(),
    });
    document.getSelection()?.removeAllRanges();
  }

  // Alt+click. Capture phase, so the page's own handlers (and links) don't see the click.
  function onPointer(e) {
    if (!e.altKey || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== 'click') return;
    const fromSel = T.anchorFromSelection();
    capture(fromSel || T.anchorAtPoint(e.clientX, e.clientY));
  }
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('mousedown', onPointer, true);
  window.addEventListener('click', onPointer, true);

  // A plain click on marked text shows that doubt in the panel. It doesn't block the click.
  window.addEventListener('click', (e) => {
    if (e.altKey || e.button !== 0) return;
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
    hlAll.clear(); hlActive.clear(); hlPending.clear();
    for (const [id, m] of marks) {
      if (!T.rangeAlive(m.range)) continue;
      (id === activeId ? hlActive : hlAll).add(m.range);
    }
    if (pendingRange && T.rangeAlive(pendingRange)) hlPending.add(pendingRange);
  }

  // Find every saved quote that lost its range (React replaced the text, or a virtualized row
  // was unmounted and came back).
  let lostCount = 0;
  function reanchor() {
    const lost = [...marks.values()].filter((m) => !T.rangeAlive(m.range));
    if (!lost.length && lostCount === 0) return;
    const idx = T.pageIndex(document.body);
    for (const m of lost) m.range = T.findQuote(idx, m.quote, m.prefix);
    const nowLost = [...marks.entries()].filter(([, m]) => !T.rangeAlive(m.range)).map(([id]) => id);
    if (nowLost.length !== lostCount) send({ type: 'cs.marksStatus', url: location.href, missing: nowLost, total: marks.size });
    lostCount = nowLost.length;
    repaint();
  }

  let moTimer = null;
  const mo = new MutationObserver(() => {
    if (!marks.size) return;
    clearTimeout(moTimer);
    moTimer = setTimeout(reanchor, 250);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  const S = globalThis.DSSourceUrl;
  const normUrl = (u) => (S ? S.normalizeSourceUrl(u) : String(u || ''));

  // Single-page apps change the URL without reloading the content script.
  // The panel often hears about the new URL first (chrome.tabs.onUpdated) and sends the new
  // page's marks before this check runs, so only drop marks that belong to another Source.
  let lastUrl = location.href;
  let marksSource = normUrl(location.href);
  function checkNavigation() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    const curSource = normUrl(location.href);
    if (marksSource !== curSource) {
      marks.clear(); pendingRange = null; activeId = null; lostCount = 0;
      repaint();
    }
    send({ type: 'cs.navigated', url: location.href, title: document.title });
  }
  window.addEventListener('hashchange', checkNavigation);
  setInterval(checkNavigation, 700);

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'capture-selection') {
      const found = T.anchorFromSelection();
      if (found) capture(found);
      reply({ ok: !!found });
      return;
    }
    if (msg.type === 'marks') {
      const curSource = normUrl(location.href);
      if (msg.url && normUrl(msg.url) !== curSource) return;
      if (marksSource !== curSource) { pendingRange = null; activeId = null; }
      marksSource = curSource;
      const keep = new Map();
      for (const a of msg.anchors || []) {
        const old = marks.get(a.id);
        keep.set(a.id, old && old.quote === a.quote ? old : { quote: a.quote, prefix: a.prefix, range: null });
      }
      marks.clear();
      for (const [k, v] of keep) marks.set(k, v);
      if (msg.clearPending) pendingRange = null;
      activeId = msg.active ?? activeId;
      lostCount = -1; // force a status report
      reanchor();
      reply({ ok: true, missing: [...marks.entries()].filter(([, m]) => !T.rangeAlive(m.range)).map(([id]) => id) });
      return;
    }
    if (msg.type === 'scrollTo') {
      const m = marks.get(msg.doubtId);
      if (m && T.rangeAlive(m.range)) {
        const el = m.range.startContainer.parentElement;
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        activeId = msg.doubtId;
        repaint();
        reply({ ok: true });
      } else reply({ ok: false });
      return;
    }
    if (msg.type === 'ping') { reply({ ok: true, url: location.href, title: document.title, marks: marks.size }); return; }
    if (msg.type === 'pageText') { reply({ text: pageText() }); return; }
  });

  send({ type: 'cs.ready', url: location.href, title: document.title });
})();
