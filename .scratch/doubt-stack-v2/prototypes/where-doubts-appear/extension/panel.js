// PROTOTYPE for ticket 13 (where doubts appear on other sites). Throwaway code: no helper, no
// claude, nothing saved to disk. Answers are canned and stream in like the real tutor's.
//
// Four placements of the same doubt tree, switched from the bar at the bottom (or ← →):
//   A  Copy in the panel   the panel holds a saved copy of the answer or section; doubts open
//                          under their paragraph in that copy (the v1 Lesson page, in the panel)
//   B  Cards in the page   doubts open on the page itself, in a Shadow DOM card under the
//                          paragraph; the panel lists them and keeps any the page won't
//   C  One chain at a time the panel shows one doubt and the chain above it, no nesting;
//                          nested doubts are doors you step through
//   D  Mixed               B on articles and docs, A on chat apps and AI Overviews, and A for
//                          any card the page fights (removes, overflows, virtualizes)
(() => {
  const T = globalThis.DSText, R = globalThis.DSTree;
  const $ = (s) => document.querySelector(s);
  const h = (tag, attrs, ...kids) => R.h(document, tag, attrs, ...kids);

  const style = document.createElement('style');
  style.textContent = R.CSS;
  document.head.append(style);
  const darkMq = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => document.body.classList.toggle('dark', darkMq.matches);
  applyTheme();
  darkMq.addEventListener('change', applyTheme);

  const VARIANTS = [
    { key: 'A', name: 'Copy in the panel', blurb: '<b>A · Copy in the panel.</b> The panel keeps a saved copy of the answer or section. Each doubt opens under its paragraph in that copy, as on v1\'s Lesson page. Click a paragraph in the copy to scroll the page to it.' },
    { key: 'B', name: 'Cards in the page', blurb: '<b>B · Cards in the page.</b> Doubts open on the page itself, right under the paragraph. The panel lists them, says what the page did to each card, and keeps any the page won\'t.' },
    { key: 'C', name: 'One chain at a time', blurb: '<b>C · One chain at a time.</b> The panel shows one doubt with the chain above it as a trail. Nested doubts are doors: step in, step back out. No nesting to follow by eye.' },
    { key: 'D', name: 'Mixed', blurb: '<b>D · Mixed.</b> Cards in the page on articles and docs. On chat apps and AI Overviews, and for any card the page fights, the copy in the panel instead.' },
  ];

  const S = {
    variant: 'A', windowId: null, tab: null,
    lessons: new Map(), // page URL -> Lesson (prototype only: kept in session storage, not on disk)
    L: null, draft: null, focus: null, active: null,
    hostStatus: {}, styleHow: null, site: null, missing: new Set(),
    settings: { clearSel: true }, cleared: 0, values: new Map(),
  };

  // ---------- lessons ----------
  function lessonFor(url, title) {
    let L = S.lessons.get(url);
    if (!L) { L = { url, title, units: [], doubts: [], counter: 0, unitCounter: 0, open: [], tabs: {}, showAll: {} }; S.lessons.set(url, L); }
    return L;
  }
  const isOpen = (id) => !!S.L && S.L.open.includes(id);
  function setOpen(id, on) { const L = S.L; L.open = L.open.filter((x) => x !== id); if (on) L.open.push(id); }
  function openChain(d) { for (const x of R.chainOf(S.L, d)) { setOpen(x.id, true); S.L.tabs[R.groupKey(x)] = x.id; } }

  // A capture reuses a saved copy that already holds its paragraph.
  function addUnit(L, unit) {
    const target = R.norm(unit.blocks[unit.at] && unit.blocks[unit.at].text);
    for (const u of L.units) {
      const i = u.blocks.findIndex((b) => R.norm(b.text) === target);
      if (i >= 0) return { unit: u.id, block: i };
    }
    const u = { id: 'u' + (++L.unitCounter), ...unit };
    L.units.push(u);
    return { unit: u.id, block: unit.at };
  }

  let persistTimer = null;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => chrome.storage.session.set({ protoLessons: [...S.lessons] }).catch(() => {}), 400);
  }

  // ---------- placement ----------
  // Where a root doubt's card lives: 'page' or 'panel'. Its nested doubts go with it.
  function placementOf(unitId, key) {
    const u = S.L && S.L.units.find((x) => x.id === unitId);
    const st = S.hostStatus[key];
    if (S.variant === 'A' || S.variant === 'C') return 'panel';
    if (st && st.gaveUp) return 'panel';
    if (S.variant === 'B') return 'page';
    const chatty = u && (u.kind === 'chat' || (u.site && u.site.kind !== 'page'));
    if (chatty || (st && (st.virtualized || st.overflow))) return 'panel';
    return 'page';
  }
  const placement = (d) => { const r = R.rootOf(S.L, d); return placementOf(r.unit, R.groupKey(r)); };
  // Shown in the panel: placed there, or its passage isn't on the page right now.
  const inPanel = (d) => { const r = R.rootOf(S.L, d); return placement(r) === 'panel' || S.missing.has(r.id); };
  const draftKey = () => (S.draft && !S.draft.parent ? `u:${S.draft.unit}:${S.draft.block}` : null);
  function draftPlacement() {
    const dr = S.draft;
    if (!dr) return null;
    if (dr.parent) return inPanel(R.byId(S.L, dr.parent)) ? 'panel' : 'page';
    return placementOf(dr.unit, draftKey());
  }

  // ---------- page sync ----------
  function sync(extra = {}) {
    if (!S.tab) return;
    const L = S.L;
    const roots = L ? R.rootsOf(L) : [];
    const anchors = roots.map((d) => ({ id: d.id, quote: d.anchor.quote, prefix: d.anchor.prefix, held: !!d.held }));
    const dr = S.draft;
    const pending = dr && !dr.parent ? { quote: dr.anchor.quote, prefix: dr.anchor.prefix } : null;
    let view = null;
    if (L && (S.variant === 'B' || S.variant === 'D')) {
      const onPage = roots.filter((d) => placement(d) === 'page').map((d) => d.id);
      const dp = draftPlacement();
      view = {
        variant: S.variant, lesson: { doubts: L.doubts }, onPage, open: L.open, tabs: L.tabs,
        draft: dr && dp === 'page' ? dr : null, draftOnPage: !!(dr && !dr.parent && dp === 'page'), draftKey: draftKey(),
      };
    }
    chrome.tabs.sendMessage(S.tab.id, { type: 'sync', url: S.tab.url, anchors, pending, active: S.active, view, ...extra })
      .then((r) => { if (r && r.missing) { const m = new Set(r.missing); if ([...m].join() !== [...S.missing].join()) { S.missing = m; render(); } } })
      .catch(() => {});
  }

  // ---------- canned tutor ----------
  const BANK = [
    'In short, the line {Q} is the claim the rest of the paragraph leans on.\n\nRead it in two parts. The first half names the idea. The second half says when it applies, and that condition is the part people skip.\n\nA quick check: say it back in one sentence without the passage\'s own words. If you can, you have it.',
    'Think of it as a trade-off. {Q} You get something cheaper or simpler, and you pay for it somewhere else.\n\n- **What you gain:** the common case gets easier.\n- **What you give up:** an edge case gets harder, or slower.\n\nThe passage only mentions the first half out loud. The second half is implied by the sentence after it.',
    'It\'s easier with a tiny example.\n\nSay you have three items and you apply the rule in {Q} to each one. The first two behave as expected. The third is the special case the passage is warning about, and it\'s why the rule is worded so carefully.\n\nOnce you have seen it go wrong once, the wording makes sense.',
    'Not quite what it looks like at first. {Q} sounds absolute, but it is a rule of thumb.\n\nIt holds in the situation the passage set up a few lines earlier. Change that setup and the conclusion can flip, which is why the next paragraph adds a caveat.',
    'Here is the same idea in code:\n\n```js\nfunction rule(x) {\n  if (special(x)) return fallback(x); // the case the passage hedges about\n  return usual(x);                    // what {Q} describes\n}\n```\n\nThe passage describes `usual`. The hedge in its wording is the `special` branch.',
  ];
  function cannedAnswer(d, q) {
    let hsh = 0;
    for (const c of q + d.id) hsh = (hsh * 31 + c.charCodeAt(0)) >>> 0;
    const quote = `“${R.clip(d.anchor.quote, 80)}”`;
    return BANK[hsh % BANK.length].replace(/\{Q\}/g, quote);
  }

  function stream(d) {
    const L = S.L;
    const t = d.turns[d.turns.length - 1];
    const parts = cannedAnswer(d, t.q).match(/\S+\s*/g) || [];
    setTimeout(() => {
      if (t.st !== 'pending') return;
      t.st = 'streaming';
      if (S.L === L) { render(); sync(); }
      let i = 0;
      const tick = () => {
        if (t.st !== 'streaming') { if (S.L === L) { render(); sync(); } persist(); return; }
        t.a += parts.slice(i, i + 3).join('');
        i += 3;
        textUpdate(L, d, t);
        if (i < parts.length) setTimeout(tick, 45);
        else { t.st = 'done'; if (S.L === L) { render(); sync(); } persist(); }
      };
      tick();
    }, 900 + Math.random() * 900);
  }
  function textUpdate(L, d, t) {
    if (S.L !== L) return;
    const ti = d.turns.indexOf(t);
    const el = document.querySelector(`.ds-a[data-id="${d.id}"][data-turn="${ti}"]`);
    if (el) R.renderMarkdown(document, el, t.a);
    if ((S.variant === 'B' || S.variant === 'D') && placement(d) === 'page' && S.tab) {
      chrome.tabs.sendMessage(S.tab.id, { type: 'text', url: S.tab.url, id: d.id, turn: ti, text: t.a }).catch(() => {});
    }
  }

  // ---------- actions (from the panel's cards and from in-page cards) ----------
  const inheritMode = (parentId) => { const p = parentId && R.byId(S.L, parentId); return (p && (p.turns[0]?.mode || p.mode)) || 'index'; };

  function ask(dr, q, mode, held) {
    const L = S.L;
    const parent = dr.parent ? R.byId(L, dr.parent) : null;
    const sibs = parent ? R.kidsOf(L, parent.id) : R.rootsOf(L);
    const d = { id: 'd' + (++L.counter), parent: parent ? parent.id : null, seq: sibs.length + 1, anchor: dr.anchor, mode, created: Date.now(), turns: [] };
    if (parent) { d.turn = dr.turn ?? 0; d.block = dr.block ?? 0; } else { d.unit = dr.unit; d.block = dr.block ?? 0; }
    if (held) { d.held = true; d.heldQ = q || ''; } else d.turns.push({ q: q || 'Explain this.', a: '', st: 'pending', mode, canned: true });
    L.doubts.push(d);
    S.draft = null;
    S.values.delete('draft');
    L.tabs[R.groupKey(d)] = d.id;
    if (!held) { setOpen(d.id, true); if (S.variant === 'C') S.focus = d.id; }
    render(); sync();
    if (!held) stream(d);
    persist();
    if (held) toast(`Held ${R.labelOf(L, d)}. It waits in the tray at the bottom until you send it.`);
  }

  function act(type, p = {}) {
    const L = S.L;
    if (!L) return;
    const d = p.id ? R.byId(L, p.id) : null;
    let focusDraft = false;
    switch (type) {
      case 'ask': case 'hold':
        if (S.draft) ask(S.draft, p.q, p.mode || S.draft.mode || 'index', type === 'hold');
        return;
      case 'cancel': S.draft = null; break;
      case 'mode': if (S.draft) S.draft.mode = p.mode; break;
      case 'followup':
        if (!d) return;
        d.turns.push({ q: p.q, a: '', st: 'pending', mode: d.turns[0]?.mode || d.mode || 'index', canned: true });
        render(); sync(); stream(d);
        return;
      case 'stop': if (d) { const t = d.turns[d.turns.length - 1]; if (t && (t.st === 'streaming' || t.st === 'pending')) t.st = 'stopped'; } break;
      case 'fold':
        if (!d) return;
        setOpen(d.id, false);
        if (S.variant === 'C') S.focus = d.parent || null;
        break;
      case 'open': if (d) { setOpen(d.id, true); L.tabs[R.groupKey(d)] = d.id; } break;
      case 'toggle': {
        if (!d) return;
        if (S.variant === 'C') { S.focus = d.id; setOpen(d.id, true); break; }
        const k = R.groupKey(d);
        const group = L.doubts.filter((x) => R.groupKey(x) === k);
        const showing = isOpen(d.id) && (group.length === 1 || L.tabs[k] === d.id);
        if (showing) setOpen(d.id, false); else { setOpen(d.id, true); L.tabs[k] = d.id; }
        break;
      }
      case 'tab':
        if (L.tabs[p.key] === p.id && isOpen(p.id)) setOpen(p.id, false);
        else { L.tabs[p.key] = p.id; setOpen(p.id, true); }
        break;
      case 'another':
        if (!d) return;
        S.draft = { parent: d.parent, unit: d.unit, turn: d.turn, block: d.block, anchor: d.anchor, mode: inheritMode(d.parent) };
        focusDraft = true;
        break;
      case 'nested': {
        const par = R.byId(L, p.parent);
        if (!par || !p.anchor) return;
        S.draft = { parent: par.id, turn: p.turn, block: p.block, anchor: p.anchor, mode: inheritMode(par.id) };
        setOpen(par.id, true);
        focusDraft = true;
        break;
      }
      case 'send':
        if (!d || !d.held) return;
        d.held = false;
        d.turns.push({ q: (p.q || d.heldQ || 'Explain this.').trim(), a: '', st: 'pending', mode: d.mode || 'index', canned: true });
        delete d.heldQ;
        setOpen(d.id, true);
        L.tabs[R.groupKey(d)] = d.id;
        render(); sync(); stream(d);
        return;
      case 'drop': if (d) { L.doubts = L.doubts.filter((x) => x.id !== d.id); } break;
      case 'deepdive':
        toast(`A deep dive from ${d ? R.labelOf(L, d) : 'here'} would start its own thread, carrying the Path to this point. Not built in this prototype.`);
        return;
      case 'focus': if (d) { S.focus = d.id; setOpen(d.id, true); } break;
      default: return;
    }
    render();
    const onPage = focusDraft && draftPlacement() === 'page';
    sync(onPage ? { focusDraft: true } : {});
    if (focusDraft && !onPage) focusPanelDraft();
    persist();
  }

  function focusPanelDraft() {
    const t = document.querySelector('textarea[data-key="draft"]');
    if (!t) return;
    t.focus({ preventScroll: true });
    t.closest('.ds-draft').scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // ---------- rendering ----------
  function ctxFor(opts = {}) {
    return {
      doc: document, L: S.L, draft: S.draft, values: S.values,
      children: opts.children || 'inline', showQuote: !!opts.showQuote,
      isOpen: opts.isOpen || isOpen, tabOf: (k) => S.L.tabs[k], act, report: (w, e) => console.warn(w, e),
    };
  }
  const sec = (title, text) => h('div', { class: 'sec' }, h('h3', { text: title }), text ? h('p', { text }) : null);
  const time = (ms) => new Date(ms || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  function render() {
    const keep = R.saveInputs(document);
    S.values = keep.values;
    const y = document.scrollingElement.scrollTop;
    renderHeader();
    const main = $('#main');
    main.textContent = '';
    if (!S.L || (!S.L.doubts.length && !S.draft)) main.append(emptyState());
    else ({ A: renderA, B: renderB, C: renderC, D: renderD })[S.variant](main);
    renderTray();
    renderDiag();
    R.restoreInputs(document, keep);
    document.scrollingElement.scrollTop = y;
  }
  let renderQueued = false;
  function renderSoon() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }

  function renderHeader() {
    const v = VARIANTS.find((x) => x.key === S.variant);
    $('#pageTitle').textContent = S.tab ? (S.tab.title || S.tab.url) : '';
    $('#pageTitle').title = S.tab ? S.tab.url : '';
    $('#blurb').innerHTML = v.blurb;
    $('#vlabel').innerHTML = `<b>${v.key}</b>${v.name}`;
    document.documentElement.style.setProperty('--top-h', $('.top').offsetHeight + 'px');
  }

  function emptyState() {
    return h('div', { class: 'empty' },
      h('p', null, h('b', { text: 'Alt+click' }), ' any sentence on the page to ask about it, or select text and right-click → ', h('i', { text: 'Ask a doubt (prototype)' }), '.'),
      h('div', { class: 'tip' },
        h('b', { text: 'Fastest way to judge a variant: ' }),
        'scroll the page so a few paragraphs are on screen and press ', h('b', { text: 'Load demo doubts' }),
        '. It adds a three-level chain (2 → 2.1 → 2.1.1), two doubts on one line, and a held doubt, with canned answers.'),
      h('p', null, 'Inside any answer, Alt+click a sentence for a nested doubt. Flip variants with the bar at the bottom or the ← → keys. Nothing here is sent to Claude or saved to disk.'));
  }

  function blockEl(b, uid, bi) {
    const heading = /^h[1-6]$/.test(b.tag);
    const tag = heading || b.tag === 'li' ? 'div' : b.tag === 'pre' || b.tag === 'table' ? 'pre' : b.tag === 'blockquote' ? 'blockquote' : 'p';
    const cls = heading ? `cb hd ${b.tag}` : b.tag === 'li' ? 'cb li' : `cb ${b.tag}`;
    const el = h(tag, { class: cls, dataset: { unit: uid, ubi: bi } });
    if (b.tag === 'li' && b.depth) el.style.marginLeft = b.depth * 14 + 'px';
    el.textContent = b.text;
    return el;
  }

  // A and D: the saved copy, with doubts open under their paragraphs.
  function renderCopies(main) {
    const L = S.L, ctx = ctxFor();
    const roots = R.rootsOf(L);
    const dr = S.draft && !S.draft.parent && draftPlacement() === 'panel' ? S.draft : null;
    let any = false;
    for (const u of L.units) {
      const mine = roots.filter((d) => d.unit === u.id);
      const shown = mine.filter(inPanel);
      const draftHere = dr && dr.unit === u.id;
      if (!shown.length && !draftHere) continue;
      any = true;
      const box = h('section', { class: 'unit' + (u.kind === 'chat' ? ' chat' : ''), dataset: { unit: u.id } },
        h('div', { class: 'unit-head' },
          h('span', { class: 'unit-kind', text: u.kind === 'chat' ? 'Answer' : 'Section' }),
          h('span', { class: 'unit-label', text: u.label || u.site?.name || 'Saved copy' }),
          h('span', { class: 'unit-meta', text: `Saved copy from ${u.site?.name || 'the page'}, ${time(u.capturedAt)} · ${u.blocks.length} block${u.blocks.length === 1 ? '' : 's'}` })));
      const copy = h('div', { class: 'copy' });
      const markedIdx = new Set([...shown.map((d) => d.block), ...(draftHere ? [dr.block] : [])]);
      const showAll = !!L.showAll[u.id] || u.blocks.length <= 6;
      let run = 0;
      const flush = () => {
        if (!run) return;
        const n = run;
        copy.append(h('button', { type: 'button', class: 'gap', onclick: () => { L.showAll[u.id] = true; render(); } }, `⋯ ${n} more block${n === 1 ? '' : 's'} of the copy`));
        run = 0;
      };
      u.blocks.forEach((b, bi) => {
        const near = [...markedIdx].some((m) => Math.abs(m - bi) <= 1);
        if (!showAll && !near) { run++; return; }
        flush();
        const el = blockEl(b, u.id, bi);
        copy.append(el);
        const items = shown.filter((d) => d.block === bi).map((d) => ({ doubt: d }));
        if (draftHere && dr.block === bi) items.push({ draft: true });
        for (const it of items) {
          if (it.doubt) R.wrapQuote(document, el, it.doubt.anchor.quote, `ds-m L1${it.doubt.held ? ' held' : ''}`, { id: it.doubt.id });
          else R.wrapQuote(document, el, dr.anchor.quote, 'ds-m pending');
        }
        const elsewhere = mine.filter((d) => d.block === bi && !inPanel(d));
        if (items.length) R.placeAfter(el, R.renderSlot(ctx, items, `u:${u.id}:${bi}`));
        if (elsewhere.length) {
          el.after(h('div', { class: 'elsewhere' }, elsewhere.map((d) => h('button', { type: 'button', onclick: () => goTo(d) }, `${R.labelOf(L, d)} is on the page ↗`))));
        }
      });
      flush();
      if (L.showAll[u.id] && u.blocks.length > 6) copy.append(h('button', { type: 'button', class: 'gap', onclick: () => { L.showAll[u.id] = false; render(); } }, 'Show only the marked part'));
      box.append(copy);
      main.append(box);
    }
    return any;
  }

  function renderA(main) { renderCopies(main); }

  function statusText(r) {
    const st = S.hostStatus[R.groupKey(r)];
    if (S.missing.has(r.id)) return ['off', 'Its passage isn\'t on the page right now, so it\'s shown here'];
    if (placement(r) === 'panel') return ['panel', st && st.gaveUp ? 'The page kept removing it, so it\'s kept here' : (st && st.overflow) ? 'It spilled over the page\'s content, so it\'s here' : (st && st.virtualized) ? 'The page is a virtualized list, so it\'s here' : 'Chat app or AI Overview, so it\'s here'];
    if (!st) return ['wait', 'Placing on the page…'];
    if (st.overflow) return ['warn', `On the page, but it spills out of the page's ${st.overflowIn || 'box'} over the content below`];
    if (st.virtualized) return ['warn', 'On the page, inside a virtualized list'];
    if (st.removedByPage) return ['warn', `On the page. The page removed it ${st.removedByPage}× and it was put back`];
    if (st.markdownErrors) return ['warn', `On the page, as plain text (${st.lastError})`];
    return ['ok', 'On the page'];
  }

  function outline(roots) {
    const box = h('div', { class: 'outline' });
    const row = (d, depth) => {
      const n = R.levelOf(S.L, d);
      const st = depth === 0 ? statusText(d) : null;
      box.append(h('button', { type: 'button', class: `orow ${R.lv(n)}`, style: `--depth:${depth}`, onclick: () => goTo(d), title: 'Show it' },
        R.chip(document, R.labelOf(S.L, d), n),
        h('span', { class: 'otitle', text: (d.held ? 'Held: ' : '') + R.clip(R.titleOf(d), 90) }),
        st ? h('span', { class: 'ostatus ' + st[0], text: st[1] }) : null));
      for (const k of R.kidsOf(S.L, d.id)) row(k, depth + 1);
    };
    for (const d of roots) row(d, 0);
    return box;
  }

  async function goTo(d) {
    openChain(d);
    if (S.variant === 'C') S.focus = d.id;
    render();
    if (inPanel(d)) { sync(); flashCard(d.id); return; }
    sync();
    const r = R.rootOf(S.L, d);
    setTimeout(async () => {
      const ok = await chrome.tabs.sendMessage(S.tab.id, { type: 'scrollToHost', key: R.groupKey(r), id: d.id }).then((x) => x && x.ok, () => false);
      if (!ok) toast('That card isn\'t on the page right now.');
    }, 120);
  }
  function flashCard(id) {
    const el = document.querySelector(`.ds-card[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  // B: an outline of the cards on the page, plus the ones the page won't keep.
  function renderB(main) {
    const L = S.L, roots = R.rootsOf(L);
    main.append(sec('On the page', 'Each doubt opens on the page, under its paragraph. Click one to scroll to it.'));
    main.append(outline(roots));
    const kept = roots.filter(inPanel);
    const dr = S.draft && draftPlacement() === 'panel' ? S.draft : null;
    if (kept.length || (dr && !dr.parent)) {
      main.append(sec('Kept in the panel', 'The page removed these cards too often, or their passage isn\'t on the page right now.'));
      const ctx = ctxFor({ showQuote: true });
      for (const d of kept) main.append(R.renderSlot(ctx, [{ doubt: d }], 'kept:' + d.id));
      if (dr && !dr.parent) main.append(R.renderSlot(ctx, [{ draft: true }], 'kept:draft'));
    }
  }

  // C: one doubt and the chain above it.
  function renderC(main) {
    const L = S.L;
    if (S.draft && !S.draft.parent) {
      main.append(sec('New doubt', null));
      main.append(R.renderSlot(ctxFor({ showQuote: true }), [{ draft: true }], 'c:draft'));
    }
    const f = S.focus && R.byId(L, S.focus);
    if (!f) {
      const roots = R.rootsOf(L);
      if (!roots.length) return;
      main.append(sec('Doubts on this page', 'Tap one to open it. Nested doubts open one at a time.'));
      for (const d of roots) {
        const inside = R.countInside(L, d);
        main.append(h('button', { type: 'button', class: `stackrow L1${d.held ? ' held' : ''}`, onclick: () => act('focus', { id: d.id }) },
          R.chip(document, R.labelOf(L, d), 1),
          h('span', { class: 'q', text: (d.held ? 'Held: ' : '') + R.titleOf(d) }),
          h('span', { class: 'n', text: inside ? `${inside} inside ›` : '›' }),
          h('span', { class: 'quote', text: d.anchor.quote })));
      }
      return;
    }
    const chain = R.chainOf(L, f);
    const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Where you are' },
      h('button', { type: 'button', onclick: () => { S.focus = null; render(); }, text: 'All doubts' }));
    chain.forEach((x, i) => {
      crumbs.append(h('span', { class: 'sep', text: '›' }));
      const c = R.chip(document, R.labelOf(L, x), i + 1);
      c.title = R.titleOf(x);
      c.addEventListener('click', () => act('focus', { id: x.id }));
      crumbs.append(c);
    });
    main.append(crumbs);
    const parent = chain.length > 1 ? chain[chain.length - 2] : null;
    const n = chain.length;
    const strip = h('div', { class: `ctxstrip ${R.lv(n)}` });
    const lbl = h('div', { class: 'lbl' }, h('span', { text: parent ? `Asked about ${R.labelOf(L, parent)}'s answer` : `Asked about the page` }));
    if (!parent) lbl.append(h('button', { type: 'button', onclick: () => showOnPage(f), text: 'Show on page' }));
    else lbl.append(h('button', { type: 'button', onclick: () => act('focus', { id: parent.id }), text: `↑ Back to ${R.labelOf(L, parent)}` }));
    strip.append(lbl);
    const para = h('div', { class: 'para' });
    para.textContent = f.anchor.paragraph || f.anchor.quote;
    R.wrapQuote(document, para, f.anchor.quote, '');
    strip.append(para);
    main.append(strip);
    const sibs = parent ? R.kidsOf(L, parent.id) : R.rootsOf(L);
    if (sibs.length > 1) {
      const i = sibs.indexOf(f);
      main.append(h('div', { class: 'sibs' },
        h('button', { type: 'button', disabled: i <= 0, onclick: () => act('focus', { id: sibs[i - 1].id }), text: '‹' }),
        h('span', { text: `${i + 1} of ${sibs.length} ${parent ? `in ${R.labelOf(L, parent)}` : 'on this page'}` }),
        h('button', { type: 'button', disabled: i >= sibs.length - 1, onclick: () => act('focus', { id: sibs[i + 1].id }), text: '›' })));
    }
    main.append(R.renderCard(ctxFor({ children: 'doors', isOpen: () => true }), f));
  }

  // D: the copy for whatever lives in the panel, an outline for what's on the page.
  function renderD(main) {
    const L = S.L, roots = R.rootsOf(L);
    const site = S.site || (L.units[0] && L.units[0].site);
    const onPage = roots.filter((d) => !inPanel(d));
    if (site) main.append(h('p', { class: 'blurb', text: site.kind === 'page' ? `${site.name} looks like an article or doc, so doubts open on the page, unless the page fights the card (removes it, or the card spills out of its box).` : `${site.name} is a chat app or AI Overview, so doubts open in the copy here.` }));
    renderCopies(main);
    if (onPage.length) { main.append(sec('On the page', 'Click one to scroll to it.')); main.append(outline(onPage)); }
  }

  function renderTray() {
    const tray = $('#tray');
    const held = S.L ? S.L.doubts.filter((d) => d.held) : [];
    tray.hidden = !held.length;
    tray.textContent = '';
    if (!held.length) return;
    tray.append(h('div', { class: 'tray-head' }, h('b', { text: `Held (${held.length})` }), h('span', { class: 'grow' }),
      h('button', { type: 'button', onclick: () => { for (const d of held) act('send', { id: d.id, q: (document.querySelector(`textarea[data-key="tray:${d.id}"]`) || {}).value }); }, text: 'Send all' })));
    for (const d of held) {
      const n = R.levelOf(S.L, d);
      const ta = h('textarea', { rows: 1, dataset: { key: 'tray:' + d.id }, placeholder: 'Your question' });
      ta.value = S.values.has('tray:' + d.id) ? S.values.get('tray:' + d.id) : d.heldQ || '';
      tray.append(h('div', { class: 'tray-item' },
        h('div', { class: 'meta' }, R.chip(document, R.labelOf(S.L, d), n), h('span', { text: R.clip(d.anchor.quote, 90) })),
        ta,
        h('div', { class: 'ds-row' },
          h('button', { type: 'button', class: 'ds-primary', onclick: () => act('send', { id: d.id, q: ta.value }), text: 'Send' }),
          h('button', { type: 'button', onclick: () => { goTo(d); }, text: 'Show' }),
          h('button', { type: 'button', onclick: () => act('drop', { id: d.id }), text: 'Drop' }))));
    }
  }

  function renderDiag() {
    const lines = [];
    const site = S.site;
    lines.push(`Variant: ${S.variant}`);
    if (site) lines.push(`Site: ${site.name} (${site.kind === 'page' ? 'article or doc' : site.kind === 'chat' ? 'chat app' : 'AI Overview'})`);
    if (S.styleHow) lines.push(`Card styles: ${S.styleHow}`);
    lines.push(`Leftover page selections cleared: ${S.cleared}`);
    if (S.missing.size) lines.push(`Marks not on the page now: ${[...S.missing].map((id) => R.labelOf(S.L, R.byId(S.L, id) || { seq: '?' })).join(', ')}`);
    const keys = Object.keys(S.hostStatus);
    if (keys.length) {
      lines.push('', 'In-page cards (per passage):');
      for (const k of keys) {
        const s = S.hostStatus[k];
        const ids = S.L ? S.L.doubts.filter((d) => !d.parent && R.groupKey(d) === k).map((d) => R.labelOf(S.L, d)) : [];
        lines.push(`  ${ids.join(', ') || k}: ${s.onPage ? 'on page' : 'not on page'} · inserted ${s.inserted} · removed by page ${s.removedByPage} · put back ${s.putBack} · moved ${s.moved}${s.focusRestored ? ` · focus put back ${s.focusRestored}×` : ''}${s.gaveUp ? ' · GAVE UP' : ''}${s.virtualized ? ' · virtualized' : ''}${s.overflow ? ` · SPILLS OUT of ${s.overflowIn}` : ''}${s.markdownErrors ? ` · markdown failed ${s.markdownErrors}× (${s.lastError})` : ''}`);
      }
    } else if (S.variant === 'B' || S.variant === 'D') lines.push('', 'No in-page cards yet.');
    $('#diag').textContent = lines.join('\n');
  }

  let toastTimer = null;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
  }

  async function showOnPage(d) {
    const r = R.rootOf(S.L, d);
    const ok = await chrome.tabs.sendMessage(S.tab.id, { type: 'scrollTo', doubtId: r.id }).then((x) => x && x.ok, () => false);
    if (!ok) toast('That passage isn\'t on the page right now. The saved copy keeps the doubt.');
  }

  // ---------- demo ----------
  const DEMO = {
    a1: 'This sentence sets up the idea the rest of the paragraph depends on. It names the thing being discussed and says what job it does.\n\nIf you skip it, the next few lines read like a list of facts with no reason behind them. Read it as the paragraph\'s thesis, and every later line becomes evidence for it.',
    a1b: 'Because the next paragraph builds on it. The writer assumes you now know this term, so it comes back without being explained again.',
    a2: 'Put simply, the passage makes one claim and then quietly limits it.\n\nThe claim holds in the usual case, but only under a condition the passage mentions in passing. That condition is easy to miss on a first read, and it\'s the part exam questions like to test.\n\n- **The claim:** what normally happens.\n- **The condition:** when it stops being true.\n- **Why it matters:** the rest of the section assumes the condition holds.\n\nIf you can name the condition without looking back, you have the main point.',
    q21: 'The claim holds in the usual case, but only under a condition the passage mentions in passing.',
    a21: 'Because the claim was stated for the common case, not for every case. Most explanations start with the version that\'s true most of the time, then add the exceptions once you have the basic picture.\n\nSo the condition isn\'t a weakness in the argument. It marks the edge of where the claim applies.',
    q211: 'Because the claim was stated for the common case, not for every case.',
    a211: 'Not always. Looking across the whole Lesson, doubt 1 and this chain rest on the same assumption, and the page itself drops it further down.\n\nTreat the claim as a rule of thumb: true in the common case, worth checking whenever the setup changes.',
    a22: 'A small example: code that is fast on typical input and slow on one shape of input.\n\n```python\ndef find(xs, target):\n    for i, x in enumerate(xs):   # usually finds it early\n        if x == target:\n            return i\n    return -1                     # worst case: walks the whole list\n```\n\nOn typical input it returns quickly. The "condition" is that the target is near the front. Take that away and the same code walks every item.',
    a3: 'Mostly, yes. The idea hasn\'t changed, but the numbers around it have. For exact figures, check a recent source; the reasoning in this passage still holds.',
  };
  async function loadDemo() {
    if (!S.tab) return;
    let r;
    try { r = await chrome.tabs.sendMessage(S.tab.id, { type: 'demoPick' }); } catch { return toast('The prototype can\'t read this page. Try a normal web page, then reload it once after installing.'); }
    const picks = (r && r.picks) || [];
    if (!picks.length) return toast('Scroll so a few paragraphs of text are on screen, then try again.');
    S.site = r.site || S.site;
    const L = S.L = lessonFor(S.tab.url, S.tab.title);
    const at = picks.map((p) => ({ ...addUnit(L, p.unit), anchor: p.anchor }));
    const P = (i) => at[Math.min(i, at.length - 1)];
    const mk = (f) => { const d = { id: 'd' + (++L.counter), created: Date.now(), turns: [], mode: 'index', ...f }; L.doubts.push(d); return d; };
    const done = (q, a, mode = 'index') => ({ q, a, st: 'done', mode, canned: true });
    const nextRoot = () => R.rootsOf(L).length + 1;
    const d1 = mk({ parent: null, seq: nextRoot(), unit: P(0).unit, block: P(0).block, anchor: P(0).anchor, turns: [done('explain', DEMO.a1), done('y does that matter here?', DEMO.a1b)] });
    const d2 = mk({ parent: null, seq: nextRoot(), unit: P(1).unit, block: P(1).block, anchor: P(1).anchor, turns: [done('what does this mean in simple words?', DEMO.a2)] });
    const d21 = mk({ parent: d2.id, seq: 1, turn: 0, block: 1, anchor: { quote: DEMO.q21, prefix: '', paragraph: 'The claim holds in the usual case, but only under a condition the passage mentions in passing. That condition is easy to miss on a first read, and it\'s the part exam questions like to test.' }, turns: [done('why?', DEMO.a21)] });
    const d211 = mk({ parent: d21.id, seq: 1, turn: 0, block: 0, mode: 'full', anchor: { quote: DEMO.q211, prefix: '', paragraph: 'Because the claim was stated for the common case, not for every case. Most explanations start with the version that\'s true most of the time, then add the exceptions once you have the basic picture.' }, turns: [done('is that always true?', DEMO.a211, 'full')] });
    mk({ parent: d2.id, seq: 2, turn: 0, block: 1, anchor: { quote: DEMO.q21, prefix: '', paragraph: '' }, turns: [done('give me an example', DEMO.a22)] });
    mk({ parent: null, seq: nextRoot(), unit: P(1).unit, block: P(1).block, anchor: P(1).anchor, mode: 'path', turns: [done('is this still true today?', DEMO.a3, 'path')] });
    mk({ parent: null, seq: nextRoot(), unit: P(2).unit, block: P(2).block, anchor: P(2).anchor, held: true, heldQ: 'how does this connect to the part above?' });
    for (const x of [d2, d21, d211]) { setOpen(x.id, true); L.tabs[R.groupKey(x)] = x.id; }
    S.focus = d211.id;
    S.draft = null;
    render(); sync(); persist();
    toast(`Demo loaded on ${picks.length} paragraph${picks.length === 1 ? '' : 's'}: ${R.labelOf(L, d211)} is three levels deep, ${R.labelOf(L, d2)} shares its line with another doubt, and one doubt is held.`);
    void d1;
  }

  // ---------- tab tracking ----------
  async function syncActiveTab() {
    const [t] = await chrome.tabs.query({ active: true, windowId: S.windowId });
    if (t) await setTab(t);
  }
  async function setTab(t) {
    const changed = !S.tab || S.tab.id !== t.id || S.tab.url !== t.url;
    S.tab = { id: t.id, url: t.url || '', title: t.title || '' };
    if (!changed) { renderHeader(); return; }
    S.L = S.lessons.get(S.tab.url) || null;
    S.draft = null; S.focus = null; S.active = null;
    S.missing = new Set(); S.hostStatus = {}; S.site = null;
    render();
    sync();
    chrome.tabs.sendMessage(S.tab.id, { type: 'ping' }).then((r) => { if (r && r.site) { S.site = r.site; render(); } }).catch(() => {});
  }
  chrome.tabs.onActivated.addListener((info) => { if (info.windowId === S.windowId) chrome.tabs.get(info.tabId).then(setTab).catch(() => {}); });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (!S.tab || tabId !== S.tab.id) return;
    if (info.url) setTab(tab);
    else if (info.title) { S.tab.title = info.title; renderHeader(); }
    if (info.status === 'complete') sync();
  });

  // ---------- messages from pages and the worker ----------
  let lastCaptureId = null;
  async function onCapture(c) {
    if (!c || c.id === lastCaptureId || c.windowId !== S.windowId) return;
    lastCaptureId = c.id;
    chrome.storage.session.remove('pendingCapture').catch(() => {});
    if (!S.tab || S.tab.id !== c.tabId || S.tab.url !== c.source.url) await setTab({ id: c.tabId, url: c.source.url, title: c.source.title });
    const L = S.L = lessonFor(c.source.url, c.source.title);
    S.site = c.unit.site || S.site;
    const ref = addUnit(L, c.unit);
    S.draft = { parent: null, unit: ref.unit, block: ref.block, anchor: c.anchor, mode: 'index' };
    if (S.variant === 'C') S.focus = null;
    render();
    const onPage = draftPlacement() === 'page';
    sync({ focusDraft: onPage });
    if (!onPage) focusPanelDraft();
  }

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg.type === 'capture') return void onCapture(msg.capture);
    const tabId = sender.tab && sender.tab.id;
    if (!tabId || !S.tab || tabId !== S.tab.id) return;
    if (msg.url && msg.url !== S.tab.url && msg.type !== 'cs.navigated') return;
    switch (msg.type) {
      case 'cs.ready': sync(); break;
      case 'cs.navigated': if (S.tab.url === msg.url) sync(); else setTab({ id: tabId, url: msg.url, title: msg.title }); break;
      case 'cs.markClicked': markClicked(msg.doubtId); break;
      case 'cs.marksStatus': {
        const m = new Set(msg.missing || []);
        if ([...m].join() !== [...S.missing].join()) { S.missing = m; render(); }
        break;
      }
      case 'cs.hostStatus': {
        const before = S.L ? R.rootsOf(S.L).map(placement).join() : '';
        S.hostStatus = msg.status || {};
        S.styleHow = msg.styleHow || S.styleHow;
        S.site = msg.site || S.site;
        const after = S.L ? R.rootsOf(S.L).map(placement).join() : '';
        if (before !== after) { render(); sync(); toastPlacementChange(); }
        else if (S.variant === 'B' || S.variant === 'D') renderSoon();
        else renderDiag();
        break;
      }
      case 'cs.action': act(msg.action, msg); break;
    }
  });
  function toastPlacementChange() {
    const gave = Object.values(S.hostStatus).some((s) => s.gaveUp);
    if (gave) toast('The page kept removing a card, so that doubt moved into the panel.');
  }

  function markClicked(id) {
    const L = S.L;
    const d = L && R.byId(L, id);
    if (!d) return;
    S.active = id;
    if (S.variant === 'C') { S.focus = id; render(); return; }
    if (inPanel(d)) {
      setOpen(id, true);
      L.tabs[R.groupKey(d)] = id;
      render();
      flashCard(id);
      return;
    }
    act('toggle', { id });
  }

  // ---------- clicks inside the panel ----------
  // Alt+click a sentence: in an answer, a nested doubt; in the copy, a doubt on the page's text.
  document.addEventListener('click', (e) => {
    if (!e.altKey) return;
    const cp = document.caretPositionFromPoint(e.clientX, e.clientY);
    const node = cp && cp.offsetNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el) return;
    const bi = el.closest('[data-bi]');
    const a = bi && bi.closest('.ds-a');
    const cb = el.closest('.cb');
    if (bi && a && (!cb || cb.contains(a))) {
      e.preventDefault();
      const anchor = R.anchorInBlock(document, bi, node, cp.offset);
      if (anchor) act('nested', { parent: a.dataset.id, turn: +a.dataset.turn, block: +bi.dataset.bi, anchor });
      return;
    }
    if (cb) {
      e.preventDefault();
      const anchor = R.anchorInBlock(document, cb, node, cp.offset);
      if (anchor) startCopyDraft(cb.dataset.unit, +cb.dataset.ubi, anchor);
    }
  }, true);

  function startCopyDraft(unit, block, anchor) {
    S.draft = { parent: null, unit, block, anchor, mode: 'index' };
    render(); sync();
    focusPanelDraft();
  }

  // A plain click on a copy paragraph scrolls the page to it; on a mark, opens its doubt.
  document.addEventListener('click', (e) => {
    if (e.altKey) return;
    const cb = e.target.closest && e.target.closest('.cb');
    if (!cb || e.target.closest('.ds-slot')) return;
    const m = e.target.closest('mark.ds-m[data-id]');
    if (m) { act('toggle', { id: m.dataset.id }); return; }
    if (!document.getSelection().isCollapsed) return;
    const u = S.L.units.find((x) => x.id === cb.dataset.unit);
    const text = u ? u.blocks[+cb.dataset.ubi].text : cb.textContent;
    const first = (T.sentenceSpans(text)[0] || [0, text.length]);
    const quote = R.clip(text.slice(first[0], first[1]), 400).replace(/…$/, '');
    chrome.tabs.sendMessage(S.tab.id, { type: 'scrollToText', quote }).then((r) => {
      if (!r || !r.ok) toast('That passage isn\'t on the page right now. The copy here keeps it.');
    }).catch(() => toast('The page isn\'t reachable.'));
  });

  // Select text in an answer or the copy, then "Ask about this".
  const selAsk = $('#selAsk');
  const selTarget = (n) => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && (el.closest('.ds-a [data-bi]') || el.closest('.cb')); };
  document.addEventListener('selectionchange', () => {
    const s = document.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) { selAsk.hidden = true; return; }
    const r = s.getRangeAt(0);
    const t = selTarget(r.startContainer);
    if (!t || selTarget(r.endContainer) !== t || !R.norm(r.toString())) { selAsk.hidden = true; return; }
    const rect = r.getBoundingClientRect();
    selAsk.hidden = false;
    selAsk.style.top = Math.min(innerHeight - 90, rect.bottom + 6) + 'px';
    selAsk.style.left = Math.max(8, Math.min(innerWidth - 120, rect.left)) + 'px';
  });
  selAsk.addEventListener('mousedown', (e) => e.preventDefault());
  selAsk.querySelector('button').addEventListener('click', () => {
    const s = document.getSelection();
    if (!s || !s.rangeCount) return;
    const r = s.getRangeAt(0);
    const t = selTarget(r.startContainer);
    selAsk.hidden = true;
    if (!t) return;
    const quote = R.norm(r.toString());
    const full = R.norm(t.textContent);
    const i = full.indexOf(quote);
    const anchor = { quote, prefix: i > 0 ? full.slice(Math.max(0, i - 160), i) : '', paragraph: full.slice(0, 6000), how: 'selection', tag: t.tagName.toLowerCase() };
    s.removeAllRanges();
    if (t.classList.contains('cb')) startCopyDraft(t.dataset.unit, +t.dataset.ubi, anchor);
    else { const a = t.closest('.ds-a'); act('nested', { parent: a.dataset.id, turn: +a.dataset.turn, block: +t.dataset.bi, anchor }); }
  });

  // Clicking into the panel to type: optionally clear what's still selected on the page.
  document.addEventListener('focusin', (e) => {
    if (!S.settings.clearSel || !S.tab || !(e.target instanceof HTMLTextAreaElement)) return;
    chrome.tabs.sendMessage(S.tab.id, { type: 'clearSelection' }).then((r) => { if (r && r.cleared) { S.cleared++; renderDiag(); } }).catch(() => {});
  });

  // ---------- switcher, header buttons, settings ----------
  function setVariant(k) {
    S.variant = k;
    chrome.storage.local.set({ protoVariant: k }).catch(() => {});
    if (S.variant === 'C' && S.L && !S.focus) S.focus = null;
    render(); sync();
  }
  const cycle = (dir) => { const i = VARIANTS.findIndex((v) => v.key === S.variant); setVariant(VARIANTS[(i + dir + VARIANTS.length) % VARIANTS.length].key); };
  $('#prev').addEventListener('click', () => cycle(-1));
  $('#next').addEventListener('click', () => cycle(1));
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
    if (e.key === 'ArrowLeft') cycle(-1);
    if (e.key === 'ArrowRight') cycle(1);
  });
  $('#demo').addEventListener('click', loadDemo);
  $('#clearPage').addEventListener('click', () => {
    if (!S.tab) return;
    S.lessons.delete(S.tab.url);
    S.L = null; S.draft = null; S.focus = null; S.hostStatus = {};
    render(); sync(); persist();
  });
  $('#clearSel').addEventListener('change', (e) => {
    S.settings.clearSel = e.target.checked;
    chrome.storage.local.set({ protoSettings: S.settings }).catch(() => {});
  });

  // ---------- start ----------
  (async () => {
    const w = await chrome.windows.getCurrent();
    S.windowId = w.id;
    try {
      const { protoVariant, protoSettings } = await chrome.storage.local.get(['protoVariant', 'protoSettings']);
      if (protoVariant && VARIANTS.some((v) => v.key === protoVariant)) S.variant = protoVariant;
      if (protoSettings) Object.assign(S.settings, protoSettings);
      const { protoLessons } = await chrome.storage.session.get('protoLessons');
      if (protoLessons) {
        S.lessons = new Map(protoLessons);
        for (const L of S.lessons.values()) for (const d of L.doubts) for (const t of d.turns) if (t.st === 'pending' || t.st === 'streaming') t.st = 'stopped';
      }
    } catch {}
    $('#clearSel').checked = S.settings.clearSel;
    await syncActiveTab();
    const { pendingCapture } = await chrome.storage.session.get('pendingCapture');
    if (pendingCapture && Date.now() - pendingCapture.at < 20000) onCapture(pendingCapture);
    window.__dsp = S; // for checks
  })();
})();
