// Shared reading behavior. The answer renderer remains the sole owner of answer DOM.
(() => {
  if (globalThis.DSReading) return;
  const colors = ['#a86b0c', '#22805e', '#bc507e', '#447dca'];
  const css = `
    [data-reading-card] { --level: #a86b0c; border-left:3px solid var(--level) !important; overflow-anchor:none }
    [data-reading-card] > :is(.ds-head,.ds-nested-head,.card-head) :is(.ds-label,.card-label) { color:var(--level); background:color-mix(in srgb,var(--level) 14%,transparent); border-radius:4px; padding:2px 5px }
    .ds-depth { display:inline-flex; gap:3px; margin-inline-end:6px }
    .ds-depth i { width:5px; height:5px; border-radius:50%; background:var(--dot); display:inline-block }
    [data-endmark] { height:1px; clear:both }
    ::highlight(doubtstack-reading-focus) { background-color:#e9c76566 }
    [data-reading-focus] { outline:2px solid var(--level,#a86b0c); outline-offset:2px }
  `;
  const rootOf = (el) => {
    for (let p = el?.parentElement || el?.getRootNode()?.host; p; p = p.parentElement || p.getRootNode()?.host) {
      if (p === document.body || p === document.documentElement) break;
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement;
  };
  const isPage = (root) => root === document.scrollingElement;
  const bounds = (root) => isPage(root) ? { top:0, bottom:innerHeight, height:innerHeight } : root.getBoundingClientRect();
  const move = (root, delta) => {
    if (Math.abs(delta) < 0.5) return;
    // 'auto' still obeys the host's scroll-behavior:smooth.
    (isPage(root) ? window : root).scrollBy({ top:delta, behavior:'instant' });
  };
  function atLine(root) {
    const box = bounds(root), y = box.top + box.height / 2;
    const rect = isPage(root) ? { left:0, width:innerWidth } : box;
    let el = document.elementFromPoint(rect.left + rect.width / 2, y);
    while (el?.shadowRoot) {
      const deep = el.shadowRoot.elementFromPoint(rect.left + rect.width / 2, y);
      if (!deep || deep === el) break;
      el = deep;
    }
    // Prefer a leaf text block to a large container whose top does not move.
    return el?.closest('p,li,pre,h1,h2,h3,h4,h5,h6,[data-reading-card]') || el;
  }
  function headerBottom(root) {
    let top = bounds(root).top;
    if (!isPage(root)) return top;
    for (const header of document.querySelectorAll('header,[role="banner"],.topbar')) {
      const rect = header.getBoundingClientRect(), style = getComputedStyle(header);
      if (['fixed','sticky'].includes(style.position) && rect.top <= 1 && rect.bottom < innerHeight * .4) top = Math.max(top,rect.bottom);
    }
    return top;
  }
  function reference(root) {
    const ref = atLine(root);
    const scope = ref?.getRootNode();
    let selector = null;
    const answer = ref?.closest('[data-ds-answer]');
    if (answer) {
      selector = `[data-ds-answer][data-doubt-id="${CSS.escape(answer.dataset.doubtId || '')}"][data-turn-id="${CSS.escape(answer.dataset.turnId || '')}"]`;
      const block = ref.closest('[data-ds-block]');
      if (block) selector += ` [data-ds-block="${CSS.escape(block.dataset.dsBlock)}"]`;
    } else if (ref?.closest('[data-reading-card]')) {
      const card = ref.closest('[data-reading-card]');
      selector = `[data-reading-card][data-doubt-id="${CSS.escape(card.dataset.doubtId)}"]`;
      // Card headers are recreated; use the card itself as the stable reference.
      return { ref:card, scope:card.getRootNode(), selector, top:card.getBoundingClientRect().top };
    } else if (ref?.id) selector = `#${CSS.escape(ref.id)}`;
    return { ref, scope, selector, top:ref?.getBoundingClientRect().top };
  }
  function stable(fn, { growing = null, roots = [] } = {}) {
    const scopes = new Set([document.scrollingElement, ...roots, ...(growing ? [rootOf(growing)] : [])].filter(Boolean));
    const before = [...scopes].map((root) => {
      return { root, ...reference(root), bottom:growing?.getBoundingClientRect().bottom, height:growing?.getBoundingClientRect().height, middle:bounds(root).top + bounds(root).height / 2 };
    });
    const result = fn();
    for (const rec of before) {
      if (growing && rootOf(growing) === rec.root) {
        const rect = growing.getBoundingClientRect();
        const growth = rect.height - rec.height;
        if (growth < 0) move(rec.root, rec.bottom <= rec.middle ? growth : Math.min(0, rect.bottom - rec.middle));
        else if (growth > 0 && rec.bottom <= rec.middle) move(rec.root, Math.max(0, rect.bottom - rec.middle));
        else if (growth > 0 && growing.getBoundingClientRect().top < rec.middle) move(rec.root, growth);
      } else if (!growing) {
        const ref = rec.ref?.isConnected ? rec.ref : rec.selector ? rec.scope?.querySelector(rec.selector) : null;
        if (ref) move(rec.root, ref.getBoundingClientRect().top - rec.top);
      }
    }
    return result;
  }
  function place(el, fraction = .2) {
    if (!el?.isConnected) return;
    const root = rootOf(el), box = bounds(root);
    move(root, el.getBoundingClientRect().top - box.top - box.height * fraction);
  }
  function end(el) {
    if (!el?.isConnected) return;
    const root = rootOf(el);
    move(root, el.getBoundingClientRect().bottom - bounds(root).bottom + 24);
    pulse(el);
  }
  function pulse(el) {
    if (!el) return;
    if (el.paragraphNodes) {
      if (!CSS.highlights) return;
      const range = document.createRange(); range.setStartBefore(el.first); range.setEndAfter(el.last);
      const highlight = new Highlight(range); CSS.highlights.set('doubtstack-reading-focus', highlight);
      setTimeout(() => { if (CSS.highlights.get('doubtstack-reading-focus') === highlight) CSS.highlights.delete('doubtstack-reading-focus'); }, 1200);
      return;
    }
    el.dataset.readingFocus = '1';
    setTimeout(() => { if (el.isConnected) delete el.dataset.readingFocus; }, 1200);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate?.([{ backgroundColor:'#e9c76566' }, { backgroundColor:'transparent' }], 1200);
  }
  function depth(lesson, d) {
    let level = 0, cur = d; const seen = new Set();
    while (cur?.parent && !seen.has(cur.id)) { seen.add(cur.id); level++; cur = lesson.doubts.find((x) => x.id === cur.parent); }
    return level;
  }
  function decorate(card, lesson, d, { open = true, fold } = {}) {
    const level = depth(lesson, d);
    card.dataset.readingCard = '1'; card.dataset.doubtId = d.id;
    card.dataset.depth = level; card.dataset.readingOpen = String(open);
    card.style.setProperty('--level', colors[level % colors.length]);
    const head = card.querySelector(':scope > .ds-head, :scope > .ds-nested-head, :scope > .card-head');
    const label = head?.querySelector('.ds-label,.card-label');
    if (label && !label.querySelector('.ds-depth')) {
      const dots = document.createElement('span'); dots.className = 'ds-depth'; dots.setAttribute('aria-label', `Depth ${level + 1}`);
      for (let i = 0; i <= level; i++) { const dot = document.createElement('i'); dot.style.setProperty('--dot', colors[i % colors.length]); dots.append(dot); }
      label.prepend(dots);
    }
    const body = card.querySelector(':scope > .ds-body,:scope > .ds-nested-body,:scope > .card-body');
    if (body) body.hidden = !open;
    if (fold && d.kind !== 'btw' && head && !head.querySelector('[data-action="toggle-fold"]')) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.action = 'toggle-fold'; btn.className = 'btn-tiny'; btn.textContent = open ? 'Got it' : 'Open';
      btn.addEventListener('click', () => fold(d.id, !open, true)); head.append(btn);
    }
    if (open && !card.querySelector(':scope > [data-endmark]')) {
      const end = document.createElement('div'); end.dataset.endmark = '1'; end.setAttribute('aria-hidden', 'true'); card.append(end);
    }
  }
  function install({ records, getPayload, fold, cancel, onReading, jump, getDraftHost }) {
    const seen = new Set(); let timer, ticking = false, current = null;
    function subtree(r) {
      const doubts = getPayload()?.lesson?.doubts || [], children = new Map();
      for (const d of doubts) {
        if (!children.has(d.parent)) children.set(d.parent, []);
        children.get(d.parent).push(d);
      }
      const result = [], visited = new Set(), queue = [r.d];
      for (let i = 0; i < queue.length; i++) {
        const d = queue[i];
        if (visited.has(d.id)) continue;
        visited.add(d.id); result.push(d); queue.push(...(children.get(d.id) || []));
      }
      return result;
    }
    const key = (r) => `${getPayload()?.lesson?.id}:${subtree(r).map((d) => `${d.id}/${d.turns?.at(-1)?.id || ''}/${d.turns?.at(-1)?.attempt || 0}`).join(',')}`;
    const busy = (r) => {
      const payload = getPayload(), doubts = subtree(r);
      return doubts.some((d) => d.turns?.some((t) => ['pending','streaming'].includes(t.st)))
        || doubts.some((d) => d.id === payload?.draft?.parentId) || [...r.el.querySelectorAll('textarea')].some((el) => el.value.trim());
    };
    function track() {
      const all = records();
      for (const r of all) {
        const end = r.el.querySelector(':scope > [data-endmark]'), box = bounds(rootOf(r.el));
        const rect = end?.getBoundingClientRect();
        if (rect && r.open && !busy(r) && rect.top < Math.min(innerHeight, box.bottom) && rect.bottom >= Math.max(0, box.top)) seen.add(key(r));
      }
      const visible = all.filter((r) => r.el.getClientRects().length).sort((a,b) => Math.abs(a.el.getBoundingClientRect().top - innerHeight * .35) - Math.abs(b.el.getBoundingClientRect().top - innerHeight * .35))[0];
      if (visible && current !== visible.d.id) { current = visible.d.id; onReading?.(current); }
    }
    function settle() {
      if (getPayload()?.settings?.autoFold === false) return;
      for (const r of records()) {
        const root = rootOf(r.el), header = headerBottom(root);
        if (r.open && r.d.kind !== 'btw' && seen.has(key(r)) && !busy(r) && r.el.getClientRects().length && r.el.getBoundingClientRect().bottom <= header) fold(r.d.id, false, false);
      }
    }
    document.addEventListener('scroll', () => {
      if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; track(); }); }
      clearTimeout(timer); timer = setTimeout(settle, 350);
    }, { passive:true, capture:true });
    const keyboard = (e) => {
      if (!e.isTrusted || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      const target = e.composedPath()[0];
      if (e.key === 'Escape') {
        const draft = getPayload()?.draft;
        const path = e.composedPath();
        if (draft && (path.includes(getDraftHost?.()) || path.some(el => el?.dataset?.draftId === draft.id))) { e.preventDefault(); e.stopImmediatePropagation(); cancel?.(); return; }
        if (target?.matches?.('input,textarea,select,[contenteditable="true"]')) return;
        const candidate = records().filter((r) => r.open && r.d.kind !== 'btw').sort((a,b) => depth(getPayload().lesson,b.d) - depth(getPayload().lesson,a.d))[0];
        if (candidate) { e.preventDefault(); e.stopImmediatePropagation(); fold(candidate.d.id, false, true); }
        return;
      }
      if (target?.closest?.('input,textarea,select,[contenteditable="true"],button,a') || !['j','k'].includes(e.key)) return;
      const all = records(); if (!all.length) return;
      const i = all.findIndex((r) => r.d.id === current);
      const next = all[Math.max(0, Math.min(all.length - 1, i < 0 ? (e.key === 'j' ? 0 : all.length - 1) : i + (e.key === 'j' ? 1 : -1)))];
      current = next.d.id; e.preventDefault(); e.stopImmediatePropagation(); jump?.(current);
      if (next.el.getClientRects().length) { place(next.el); pulse(next.el); }
    };
    document.addEventListener('keydown', keyboard, true);
    return { track, keyboard };
  }
  try {
    const sheet = new CSSStyleSheet(); sheet.replaceSync(css);
    const anchoring = new CSSStyleSheet(); anchoring.replaceSync('html,body { overflow-anchor:none }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const updateAnchoring = () => {
      const mounted = !!document.querySelector('doubt-stack-slot');
      const adopted = document.adoptedStyleSheets.includes(anchoring);
      if (mounted && !adopted) document.adoptedStyleSheets = [...document.adoptedStyleSheets, anchoring];
      if (!mounted && adopted) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== anchoring);
    };
    new MutationObserver(records => {
      if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === 1 && (n.matches('doubt-stack-slot') || n.querySelector('doubt-stack-slot'))))) updateAnchoring();
    }).observe(document.documentElement, { childList: true, subtree: true });
    updateAnchoring();
  } catch {}
  globalThis.DSReading = { stable, rootOf, bounds, place, end, pulse, decorate, install, css, colors };
})();
