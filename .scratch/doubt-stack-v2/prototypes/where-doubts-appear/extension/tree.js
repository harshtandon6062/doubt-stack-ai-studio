// PROTOTYPE for ticket 13 (where doubts appear on other sites). Throwaway code.
// Shared by the side panel and the in-page cards: the doubt-tree helpers, the card renderer and
// its CSS. The same cards render in the panel (light DOM) and on the page (inside a Shadow DOM),
// so the variants differ only in *where* the tree goes, not in how a card looks.
// Defines globalThis.DSTree.
(() => {
  if (globalThis.DSTree) return;

  const MODES = [['none', 'No context'], ['path', 'Path'], ['index', 'Path + index'], ['full', 'Full context']];
  const modeName = (m) => (MODES.find((x) => x[0] === m) || MODES[2])[1];
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const clip = (s, n) => { s = norm(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // ---------- the tree ----------
  const byId = (L, id) => L.doubts.find((d) => d.id === id);
  const kidsOf = (L, id) => L.doubts.filter((d) => d.parent === id);
  const rootsOf = (L) => L.doubts.filter((d) => !d.parent);
  function labelOf(L, d) { const p = []; for (let x = d; x; x = x.parent ? byId(L, x.parent) : null) p.unshift(x.seq); return p.join('.'); }
  function levelOf(L, d) { let n = 1; for (let x = d; x && x.parent; x = byId(L, x.parent)) n++; return n; }
  function rootOf(L, d) { let x = d; while (x && x.parent) x = byId(L, x.parent); return x; }
  function chainOf(L, d) { const c = []; for (let x = d; x; x = x.parent ? byId(L, x.parent) : null) c.unshift(x); return c; }
  function countInside(L, d) { let n = 0; for (const k of kidsOf(L, d.id)) n += 1 + countInside(L, k); return n; }
  const isBusy = (d) => d.turns.some((t) => t.st === 'pending' || t.st === 'streaming');
  const lv = (n) => 'L' + Math.min(4, Math.max(1, n));
  const titleOf = (d) => (d.held ? d.heldQ : d.turns[0]?.q) || 'Explain this';
  // Doubts on the same passage share one slot. Root doubts group by (copy, block); nested ones
  // by (parent, turn, block).
  const groupKey = (d) => (d.parent ? `${d.parent}:${d.turn ?? 0}:${d.block ?? 0}` : `u:${d.unit}:${d.block ?? 0}`);

  // ---------- DOM helpers ----------
  function h(doc, tag, attrs, ...kids) {
    const el = doc.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
    return el;
  }

  const BLOCK_SEL = 'p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table';
  // Top-level blocks of an answer, numbered. A nested list's items count; a <p> inside an <li>
  // or a <blockquote> belongs to it.
  function tagBlocks(el) {
    const blocks = [...el.querySelectorAll(BLOCK_SEL)].filter((b) => {
      if (b.closest('.ds-slot') !== el.closest('.ds-slot')) return false;
      const up = b.parentElement && b.parentElement.closest(BLOCK_SEL);
      if (!up || !el.contains(up)) return true;
      return b.tagName === 'LI' && up.tagName === 'LI';
    });
    blocks.forEach((b, i) => { b.dataset.bi = i; });
    return blocks;
  }

  function renderMarkdown(doc, el, text, report) {
    el.textContent = '';
    try {
      const html = marked.parse(text || '', { gfm: true, breaks: false });
      const frag = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
      el.append(frag);
    } catch (e) {
      // Trusted Types or a strict CSP could block the HTML parser. Fall back to plain paragraphs.
      if (report) report('markdown', e);
      el.textContent = '';
      for (const para of String(text || '').split(/\n{2,}/)) el.append(h(doc, 'p', { text: para }));
    }
    el.querySelectorAll('a[href]').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    return tagBlocks(el);
  }

  // A doubt's slot goes right after its block; inside an <li>, before any nested list.
  function placeAfter(block, slot) {
    if (block.tagName === 'LI' || (block.classList && block.classList.contains('li'))) {
      const nested = [...block.children].find((c) => c.tagName === 'UL' || c.tagName === 'OL');
      if (nested) block.insertBefore(slot, nested); else block.append(slot);
    } else block.after(slot);
  }

  // Wrap a quote inside el in <mark>s (one per text node it crosses), skipping our own slots.
  function wrapQuote(doc, el, quote, cls, data) {
    const q = norm(quote);
    if (!q) return false;
    const nodes = [];
    const w = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 1 ? (n.classList.contains('ds-slot') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
    let text = '', sp = true;
    const map = [];
    nodes.forEach((n, ni) => {
      for (let i = 0; i < n.data.length; i++) {
        const c = n.data[i];
        if (/\s/.test(c)) { if (sp) continue; text += ' '; sp = true; } else { text += c; sp = false; }
        map.push([ni, i]);
      }
    });
    let at = text.indexOf(q);
    if (at < 0) at = text.toLowerCase().indexOf(q.toLowerCase());
    if (at < 0) return false;
    const [sn, so] = map[at];
    const [en, eo] = map[Math.min(map.length - 1, at + q.length - 1)];
    for (let ni = sn; ni <= en; ni++) {
      let node = nodes[ni];
      const s = ni === sn ? so : 0;
      const e = ni === en ? eo + 1 : node.data.length;
      if (e <= s) continue;
      if (s > 0) node = node.splitText(s);
      if (e - s < node.data.length) node.splitText(e - s);
      const m = h(doc, 'mark', { class: cls });
      if (data) Object.assign(m.dataset, data);
      node.parentNode.insertBefore(m, node);
      m.append(node);
    }
    return true;
  }

  // The sentence at a caret inside one of our blocks (an answer paragraph, or a block of the
  // saved copy). Returns an anchor like the page's: quote, prefix, paragraph.
  function anchorInBlock(doc, blk, node, offset) {
    const nodes = [];
    const w = doc.createTreeWalker(blk, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 1 ? (n.classList.contains('ds-slot') || n.tagName === 'UL' || n.tagName === 'OL' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
    let text = '', at = -1;
    for (const n of nodes) {
      if (n === node) at = text.length + Math.min(offset, n.data.length);
      text += n.data;
    }
    if (!norm(text)) return null;
    if (at < 0) at = 0;
    let span = [0, text.length];
    if (norm(text).length > 140 && !/^H[1-6]$/.test(blk.tagName) && blk.tagName !== 'PRE') {
      span = globalThis.DSText.sentenceSpans(text).find(([s, e]) => at >= s && at < e) || span;
    } else if (blk.tagName === 'PRE') {
      const s = text.lastIndexOf('\n', Math.max(0, at - 1)) + 1;
      let e = text.indexOf('\n', at); if (e < 0) e = text.length;
      span = [s, e];
    }
    const quote = norm(text.slice(span[0], span[1]));
    if (!quote) return null;
    return { quote, prefix: norm(text.slice(Math.max(0, span[0] - 200), span[0])).slice(-160), paragraph: norm(text).slice(0, 6000), how: 'sentence', tag: blk.tagName.toLowerCase() };
  }

  // ---------- cards ----------
  // ctx: { doc, L, isOpen(id), tabOf(key), draft, values: Map, children: 'inline' | 'doors',
  //        showQuote, act(type, payload), report(what, err), stub: bool }
  function chip(doc, label, n, extra) {
    return h(doc, 'span', { class: `ds-chip ${lv(n)}${extra ? ' ' + extra : ''}`, text: label });
  }
  function dots(doc, n) {
    const box = h(doc, 'span', { class: 'ds-dots', title: `Level ${n}`, 'aria-hidden': 'true' });
    for (let i = 1; i <= n; i++) box.append(h(doc, 'i', { class: lv(i) }));
    return box;
  }
  function modeBadge(doc, mode) {
    return h(doc, 'span', { class: 'ds-mode' + (mode === 'full' ? ' full' : mode === 'none' ? ' none' : ''), text: modeName(mode) });
  }
  function textarea(doc, ctx, key, placeholder, rows = 1) {
    const ta = h(doc, 'textarea', { rows, placeholder, dataset: { key } });
    if (ctx.values && ctx.values.has(key)) ta.value = ctx.values.get(key);
    return ta;
  }

  function renderSlot(ctx, items, key) {
    const { doc, L } = ctx;
    const slot = h(doc, 'div', { class: 'ds-slot', dataset: { key } });
    const doubts = items.filter((x) => x.doubt).map((x) => x.doubt);
    const hasDraft = items.some((x) => x.draft);
    if (doubts.length > 1) {
      const sel = ctx.tabOf(key) && doubts.some((d) => d.id === ctx.tabOf(key)) ? ctx.tabOf(key) : null;
      const bar = h(doc, 'div', { class: 'ds-tabs', role: 'tablist' });
      for (const d of doubts) {
        const n = levelOf(L, d);
        const on = d.id === sel && ctx.isOpen(d.id);
        bar.append(h(doc, 'button', {
          type: 'button', role: 'tab', class: `ds-tab ${lv(n)}${d.held ? ' held' : ''}`, 'aria-selected': String(on),
          title: titleOf(d), onclick: () => ctx.act('tab', { key, id: d.id }),
        }, h(doc, 'b', { text: labelOf(L, d) }), ' ', clip(titleOf(d), 34)));
      }
      bar.append(h(doc, 'button', { type: 'button', class: 'ds-tab add', title: 'Ask another doubt on this passage', onclick: () => ctx.act('another', { id: doubts[0].id }) }, '+ Another'));
      slot.append(bar);
      const cur = doubts.find((d) => d.id === sel);
      if (cur && ctx.isOpen(cur.id)) slot.append(renderCard(ctx, cur));
    } else if (doubts.length === 1) {
      const d = doubts[0];
      slot.append(ctx.isOpen(d.id) ? renderCard(ctx, d) : renderFolded(ctx, d));
    }
    if (hasDraft) slot.append(renderDraft(ctx));
    return slot;
  }

  function renderFolded(ctx, d) {
    const { doc, L } = ctx;
    const n = levelOf(L, d), inside = countInside(L, d);
    return h(doc, 'button', { type: 'button', class: `ds-fold ${lv(n)}${d.held ? ' held' : ''}`, onclick: () => ctx.act('open', { id: d.id }), title: 'Open this doubt' },
      chip(doc, labelOf(L, d), n),
      h(doc, 'span', { class: 'ds-ftitle', text: (d.held ? 'Held: ' : '') + clip(titleOf(d), 90) }),
      inside ? h(doc, 'span', { class: 'ds-count', text: `${inside} inside` }) : null,
      h(doc, 'span', { class: 'ds-caret', text: '▸' }));
  }

  function renderHeld(ctx, d) {
    const { doc, L } = ctx;
    const n = levelOf(L, d);
    const ta = textarea(doc, ctx, 'held:' + d.id, 'Your question', 2);
    if (!(ctx.values && ctx.values.has('held:' + d.id))) ta.value = d.heldQ || '';
    return h(doc, 'section', { class: `ds-card ds-held ${lv(n)}`, dataset: { id: d.id } },
      h(doc, 'div', { class: 'ds-head' },
        chip(doc, labelOf(L, d), n), dots(doc, n),
        h(doc, 'span', { class: 'ds-title', text: 'Held, not sent yet' }),
        modeBadge(doc, d.mode),
        h(doc, 'span', { class: 'ds-btns' }, h(doc, 'button', { type: 'button', class: 'ds-ghost', onclick: () => ctx.act('fold', { id: d.id }), text: 'Fold' }))),
      h(doc, 'div', { class: 'ds-body' },
        ctx.showQuote ? h(doc, 'blockquote', { class: 'ds-quote', text: d.anchor.quote }) : null,
        ta,
        h(doc, 'div', { class: 'ds-row' },
          h(doc, 'button', { type: 'button', class: 'ds-primary', onclick: () => ctx.act('send', { id: d.id, q: ta.value }), text: 'Send now' }),
          h(doc, 'button', { type: 'button', onclick: () => ctx.act('drop', { id: d.id }), text: 'Drop' }))));
  }

  function renderCard(ctx, d) {
    const { doc, L } = ctx;
    if (d.held) return renderHeld(ctx, d);
    const n = levelOf(L, d), label = labelOf(L, d);
    const busy = isBusy(d);
    const card = h(doc, 'section', { class: `ds-card ${lv(n)}`, dataset: { id: d.id } });
    card.append(h(doc, 'div', { class: 'ds-head' },
      chip(doc, label, n), dots(doc, n),
      h(doc, 'span', { class: 'ds-title', text: titleOf(d) }),
      modeBadge(doc, d.turns[0]?.mode || d.mode),
      h(doc, 'span', { class: 'ds-btns' },
        h(doc, 'button', { type: 'button', class: 'ds-ghost', title: 'Start a deep dive from here (a new thread carrying the Path)', onclick: () => ctx.act('deepdive', { id: d.id }), text: 'Deep dive' }),
        h(doc, 'button', { type: 'button', class: 'ds-ghost strong', title: 'Fold this doubt', onclick: () => ctx.act('fold', { id: d.id }), text: 'Got it' }))));
    const body = h(doc, 'div', { class: 'ds-body' });
    if (ctx.showQuote) body.append(h(doc, 'blockquote', { class: 'ds-quote', text: d.anchor.quote }));
    d.turns.forEach((t, ti) => {
      const turn = h(doc, 'div', { class: 'ds-turn' });
      if (ti > 0) turn.append(h(doc, 'div', { class: 'ds-q' }, h(doc, 'span', { text: t.q }), t.mode !== d.turns[0].mode ? modeBadge(doc, t.mode) : null));
      const a = h(doc, 'div', { class: 'ds-a', dataset: { id: d.id, turn: ti } });
      const blocks = renderMarkdown(doc, a, t.a, ctx.report);
      if (!t.a && (t.st === 'pending' || t.st === 'streaming')) a.append(h(doc, 'p', { class: 'ds-thinking', text: 'Thinking…' }));
      // Nested doubts open under the paragraph of this answer they were asked about.
      const groups = new Map();
      const add = (bi, item) => { const k = Math.max(0, Math.min(bi ?? 0, Math.max(0, blocks.length - 1))); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(item); };
      for (const k of kidsOf(L, d.id)) if ((k.turn ?? 0) === ti) add(k.block, { doubt: k });
      if (ctx.draft && ctx.draft.parent === d.id && (ctx.draft.turn ?? 0) === ti) add(ctx.draft.block, { draft: true });
      for (const [bi, items] of groups) {
        const blk = blocks[bi];
        for (const it of items) {
          const ad = it.doubt;
          if (ad && blk) wrapQuote(doc, blk, ad.anchor.quote, `ds-m ${lv(n + 1)}${ad.held ? ' held' : ''}`, { id: ad.id });
          if (it.draft && blk) wrapQuote(doc, blk, ctx.draft.anchor.quote, 'ds-m pending');
        }
        const key = `${d.id}:${ti}:${bi}`;
        let slot;
        if (ctx.children === 'doors') {
          slot = h(doc, 'div', { class: 'ds-slot ds-doors', dataset: { key } });
          for (const it of items) {
            if (!it.doubt) continue;
            const k = it.doubt, kn = levelOf(L, k), inside = countInside(L, k);
            slot.append(h(doc, 'button', { type: 'button', class: `ds-door ${lv(kn)}${k.held ? ' held' : ''}`, onclick: () => ctx.act('focus', { id: k.id }) },
              chip(doc, labelOf(L, k), kn), h(doc, 'span', { class: 'ds-ftitle', text: (k.held ? 'Held: ' : '') + clip(titleOf(k), 80) }),
              inside ? h(doc, 'span', { class: 'ds-count', text: `${inside} inside` }) : null, h(doc, 'span', { class: 'ds-caret', text: '›' })));
          }
          if (items.some((x) => x.draft)) slot.append(renderDraft(ctx));
        } else slot = renderSlot(ctx, items, key);
        if (blk) placeAfter(blk, slot); else a.append(slot);
      }
      a.addEventListener('click', (e) => {
        if (e.altKey) return;
        const m = e.target.closest && e.target.closest('mark.ds-m[data-id]');
        if (m) { e.preventDefault(); ctx.act('toggle', { id: m.dataset.id }); }
      });
      turn.append(a);
      const meta = h(doc, 'div', { class: 'ds-meta' });
      const st = { pending: 'Starting…', streaming: 'Writing…', stopped: 'Stopped', error: 'Error' }[t.st];
      if (st) meta.append(h(doc, 'span', { text: st }));
      if (ti === 0 || t.mode !== d.turns[0].mode) meta.append(h(doc, 'span', { text: `Sent with ${modeName(t.mode)}` }));
      if (t.canned) meta.append(h(doc, 'span', { class: 'ds-canned', text: 'canned answer, not from Claude' }));
      turn.append(meta);
      body.append(turn);
    });
    const ta = textarea(doc, ctx, 'fu:' + d.id, 'Follow-up… (Enter to ask)');
    const send = () => { const q = ta.value.trim(); if (!q) return; ta.value = ''; ctx.act('followup', { id: d.id, q }); };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    body.append(h(doc, 'div', { class: 'ds-fu' }, ta,
      busy ? h(doc, 'button', { type: 'button', class: 'ds-stop', onclick: () => ctx.act('stop', { id: d.id }), text: 'Stop' })
        : h(doc, 'button', { type: 'button', class: 'ds-primary', onclick: send, text: 'Ask' })));
    card.append(body);
    return card;
  }

  function renderDraft(ctx) {
    const { doc, L } = ctx;
    const dr = ctx.draft;
    const parent = dr.parent ? byId(L, dr.parent) : null;
    const sibs = parent ? kidsOf(L, parent.id) : rootsOf(L);
    const label = (parent ? labelOf(L, parent) + '.' : '') + (sibs.length + 1);
    const n = parent ? levelOf(L, parent) + 1 : 1;
    const ta = textarea(doc, ctx, 'draft', "What's confusing here? (Enter to ask)", 2);
    const mode = dr.mode || 'index';
    const seg = h(doc, 'div', { class: 'ds-seg', role: 'group', 'aria-label': 'Context mode' });
    for (const [k, name] of MODES) {
      seg.append(h(doc, 'button', { type: 'button', class: k === 'full' ? 'full' : '', 'aria-pressed': String(k === mode), onclick: () => ctx.act('mode', { mode: k, q: ta.value }), text: name }));
    }
    const ask = (q) => ctx.act('ask', { q: (q ?? ta.value).trim() || 'Explain this.', mode });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
      if (e.key === 'Escape') ctx.act('cancel', {});
    });
    const quick = (txt, q) => h(doc, 'button', { type: 'button', class: 'ds-quick', onclick: () => ask(q), text: txt });
    return h(doc, 'form', { class: `ds-draft ${lv(n)}`, onsubmit: (e) => { e.preventDefault(); ask(); } },
      h(doc, 'div', { class: 'ds-dhead' }, chip(doc, label, n, 'new'), dots(doc, n),
        h(doc, 'span', { class: 'ds-title', text: parent ? `New doubt in ${labelOf(L, parent)}` : 'New doubt' }),
        h(doc, 'button', { type: 'button', class: 'ds-ghost', onclick: () => ctx.act('cancel', {}), text: 'Cancel' })),
      ctx.showQuote ? h(doc, 'blockquote', { class: 'ds-quote', text: dr.anchor.quote }) : null,
      seg,
      mode === 'full' ? h(doc, 'div', { class: 'ds-warn', text: 'Full context sends the whole Lesson. It uses more of your plan.' }) : null,
      ta,
      h(doc, 'div', { class: 'ds-row' },
        quick('Simpler', 'Explain this in simpler words.'), quick('Example', 'Give me a small concrete example.'), quick('Why?', 'Why is this true?'),
        h(doc, 'span', { class: 'ds-grow' }),
        h(doc, 'button', { type: 'button', title: 'Keep it here and send it later', onclick: () => ctx.act('hold', { q: ta.value.trim(), mode }), text: 'Hold' }),
        h(doc, 'button', { type: 'submit', class: 'ds-primary', text: 'Ask' })));
  }

  // Keep what the reader typed, and their focus, across a re-render.
  function saveInputs(root) {
    const values = new Map();
    root.querySelectorAll('textarea[data-key]').forEach((t) => { if (t.value) values.set(t.dataset.key, t.value); });
    const act = root.activeElement !== undefined ? root.activeElement : root.ownerDocument?.activeElement;
    const focus = act && act.dataset && act.dataset.key ? { key: act.dataset.key, s: act.selectionStart, e: act.selectionEnd } : null;
    return { values, focus };
  }
  function restoreInputs(root, keep) {
    if (!keep.focus) return;
    const t = root.querySelector(`textarea[data-key="${keep.focus.key}"]`);
    if (t) { t.focus({ preventScroll: true }); try { t.setSelectionRange(keep.focus.s, keep.focus.e); } catch {} }
  }

  // ---------- CSS (panel and Shadow DOM) ----------
  const CSS = `
.ds { --bg:#f6f5f1; --card:#ffffff; --ink:#1c2230; --ink2:#5b6270; --rule:#e1ded6; --soft:#efede7;
  --pen:#2949ae; --pen-ink:#fff; --pen-soft:rgba(41,73,174,.12);
  --warn:#9a3412; --warn-bg:#fff4e6; --warn-rule:#fdba74;
  --hold:#854d0e; --hold-bg:#fefce8; --hold-rule:#d4a20b;
  --l1:#9a7200; --l1-bg:#fff7d1; --l1-m:rgba(255,212,0,.40); --l1-ink:#5c4400;
  --l2:#1e7e45; --l2-bg:#e3f5ea; --l2-m:rgba(52,199,105,.28); --l2-ink:#14532d;
  --l3:#b63372; --l3-bg:#fde8f2; --l3-m:rgba(244,114,182,.30); --l3-ink:#831843;
  --l4:#3b5bdb; --l4-bg:#e7ecff; --l4-m:rgba(99,132,255,.28); --l4-ink:#1e3a8a;
  --shadow:0 1px 2px rgba(20,24,32,.06), 0 4px 14px rgba(20,24,32,.06);
  color:var(--ink); font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; text-align:left; }
.ds.dark { --bg:#14161a; --card:#1b1e24; --ink:#e7e9ee; --ink2:#a0a7b4; --rule:#2c323c; --soft:#22262d;
  --pen:#93aeff; --pen-ink:#0c1222; --pen-soft:rgba(147,174,255,.16);
  --warn:#fdba74; --warn-bg:#2a1a0e; --warn-rule:#9a3412;
  --hold:#fde047; --hold-bg:#221d0b; --hold-rule:#a16207;
  --l1:#e4bd45; --l1-bg:#29230f; --l1-m:rgba(255,212,0,.24); --l1-ink:#f3d675;
  --l2:#5fcb89; --l2-bg:#132219; --l2-m:rgba(52,199,105,.22); --l2-ink:#8fe0ad;
  --l3:#ee84b5; --l3-bg:#2a1520; --l3-m:rgba(244,114,182,.22); --l3-ink:#f5a9cb;
  --l4:#8ea4ff; --l4-bg:#171d33; --l4-m:rgba(99,132,255,.24); --l4-ink:#b7c4ff;
  --shadow:0 1px 2px rgba(0,0,0,.4), 0 6px 18px rgba(0,0,0,.35); }
.ds *, .ds *::before, .ds *::after { box-sizing:border-box; }
.ds .L1 { --lc:var(--l1); --lbg:var(--l1-bg); --lm:var(--l1-m); --lk:var(--l1-ink); }
.ds .L2 { --lc:var(--l2); --lbg:var(--l2-bg); --lm:var(--l2-m); --lk:var(--l2-ink); }
.ds .L3 { --lc:var(--l3); --lbg:var(--l3-bg); --lm:var(--l3-m); --lk:var(--l3-ink); }
.ds .L4 { --lc:var(--l4); --lbg:var(--l4-bg); --lm:var(--l4-m); --lk:var(--l4-ink); }
.ds button, .ds textarea { font:inherit; color:inherit; }
.ds button { cursor:pointer; border:1px solid var(--rule); background:var(--card); border-radius:7px; padding:3px 10px; font-size:12.5px; line-height:1.4; }
.ds button:hover { background:var(--soft); }
.ds .ds-primary { background:var(--ink); color:var(--card); border-color:var(--ink); }
.ds .ds-primary:hover { background:var(--ink); opacity:.9; }
.ds .ds-ghost { border-color:transparent; background:transparent; color:var(--ink2); padding:2px 6px; font-size:12px; }
.ds .ds-ghost:hover { background:var(--card); color:var(--ink); border-color:var(--rule); }
.ds .ds-ghost.strong { color:var(--lk); font-weight:600; }
.ds .ds-stop { color:#b91c1c; }
.ds textarea { width:100%; display:block; resize:vertical; min-height:32px; border:1px solid var(--rule); border-radius:8px; padding:6px 8px; background:var(--card); color:var(--ink); font-size:13.5px; line-height:1.4; }
.ds textarea:focus { outline:2px solid var(--pen); outline-offset:-1px; }

.ds-slot { margin:6px 0 12px; }
.ds-slot .ds-slot { margin:6px 0 10px; }
.ds-card { background:var(--card); border:1px solid var(--rule); border-left:4px solid var(--lc); border-radius:10px; box-shadow:var(--shadow); overflow:hidden; }
.ds-card .ds-card { box-shadow:none; }
.ds-head, .ds-dhead { display:flex; flex-wrap:wrap; align-items:center; gap:4px 7px; padding:6px 8px 6px 9px; background:var(--lbg); border-bottom:1px solid var(--rule); }
.ds-dhead { background:none; border:0; padding:0 0 6px; }
.ds-chip { display:inline-block; font-weight:700; font-size:12px; line-height:1; font-variant-numeric:tabular-nums; padding:4px 7px; border-radius:999px; background:var(--lc); color:var(--card); white-space:nowrap; }
.ds-chip.new { background:var(--card); color:var(--lk); border:1.5px dashed var(--lc); padding:3px 6px; }
.ds-dots { display:inline-flex; gap:3px; align-items:center; }
.ds-dots i { width:7px; height:7px; border-radius:50%; background:var(--lc); display:block; }
.ds-title { flex:1 1 120px; min-width:0; font-weight:650; color:var(--lk); overflow-wrap:anywhere; font-size:13.5px; }
.ds-mode { font-size:11px; padding:1px 6px; border-radius:4px; border:1px solid var(--rule); color:var(--ink2); background:var(--card); white-space:nowrap; }
.ds-mode.full { color:var(--warn); background:var(--warn-bg); border-color:var(--warn-rule); font-weight:650; }
.ds-mode.none { border-style:dashed; }
.ds-btns { display:flex; gap:2px; margin-left:auto; }
.ds-body { padding:6px 10px 10px; }
.ds-quote { margin:2px 0 8px; padding:2px 0 2px 8px; border-left:3px solid var(--lc); color:var(--ink2); font-size:12.5px; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
.ds-turn + .ds-turn { margin-top:10px; padding-top:8px; border-top:1px dashed var(--rule); }
.ds-q { font-weight:650; margin:0 0 4px; display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; overflow-wrap:anywhere; }
.ds-q::before { content:"You:"; color:var(--ink2); font-weight:500; font-size:12px; }
.ds-a { font-size:14px; line-height:1.6; overflow-wrap:anywhere; }
.ds-a p, .ds-a ul, .ds-a ol, .ds-a pre, .ds-a blockquote, .ds-a table { margin:0 0 .6em; }
.ds-a > :last-child { margin-bottom:0; }
.ds-a ul, .ds-a ol { padding-left:1.3em; }
.ds-a li { margin:.15em 0; }
.ds-a code { background:var(--soft); padding:0 3px; border-radius:4px; font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace; }
.ds-a pre { background:var(--soft); padding:8px; border-radius:6px; overflow-x:auto; }
.ds-a pre code { background:none; padding:0; }
.ds-a a { color:var(--pen); }
.ds-a h1, .ds-a h2, .ds-a h3, .ds-a h4 { font-size:14px; margin:.6em 0 .3em; }
.ds-thinking { color:var(--ink2); font-style:italic; }
.ds-meta { font-size:11.5px; color:var(--ink2); display:flex; flex-wrap:wrap; gap:2px 10px; margin-top:4px; }
.ds-canned { font-style:italic; }
.ds-fu { display:flex; gap:6px; margin-top:8px; align-items:flex-end; }
.ds-fu textarea { flex:1 1 auto; width:auto; min-width:0; }
.ds-fu button { flex:none; white-space:nowrap; }
.ds-row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-top:6px; }
.ds-grow { flex:1; }
.ds-quick { border-radius:999px !important; color:var(--ink2); font-size:12px !important; padding:2px 8px !important; }

mark.ds-m { background:var(--lm); color:inherit; border-radius:2px; box-shadow:inset 0 -2px 0 var(--lc); cursor:pointer; padding:0 1px; }
mark.ds-m.pending { background:var(--pen-soft); box-shadow:inset 0 -2px 0 var(--pen); }
mark.ds-m.held { background:var(--hold-bg); box-shadow:inset 0 -2px 0 var(--hold-rule); }

.ds-tabs { display:flex; flex-wrap:wrap; gap:4px; margin:0 0 6px; }
.ds-tab { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; border-radius:8px !important; border-bottom:3px solid var(--lc) !important; font-size:12px !important; padding:3px 8px !important; }
.ds-tab[aria-selected="true"] { background:var(--lbg); color:var(--lk); font-weight:600; }
.ds-tab.held { border-style:dashed !important; }
.ds-tab.add { border-bottom:1px dashed var(--rule) !important; border-style:dashed !important; color:var(--ink2); }

.ds-fold, .ds-door { display:flex; align-items:center; gap:8px; width:100%; text-align:left; border:1px solid var(--rule) !important; border-left:4px solid var(--lc) !important; background:var(--lbg) !important; border-radius:8px !important; padding:4px 8px !important; font-size:12.5px !important; color:var(--lk); }
.ds-fold:hover, .ds-door:hover { filter:brightness(.98); }
.ds-door { margin:4px 0; }
.ds-fold.held, .ds-door.held { border-style:dashed !important; border-color:var(--hold-rule) !important; background:var(--hold-bg) !important; color:var(--hold); }
.ds-ftitle { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ds-count { font-size:11px; color:var(--ink2); white-space:nowrap; }
.ds-caret { color:var(--ink2); }

.ds-held { border-style:dashed; border-color:var(--hold-rule); background:var(--hold-bg); }
.ds-held .ds-head { background:transparent; }

.ds-draft { display:block; background:var(--card); border:1.5px solid var(--pen); box-shadow:0 0 0 3px var(--pen-soft); border-radius:10px; padding:8px 10px 10px; margin:6px 0 10px; }
.ds-seg { display:flex; flex-wrap:wrap; border:1px solid var(--rule); border-radius:8px; overflow:hidden; margin:0 0 6px; }
.ds-seg button { flex:1 1 auto; border:0 !important; border-right:1px solid var(--rule) !important; border-radius:0 !important; font-size:11.5px !important; padding:4px 6px !important; color:var(--ink2); white-space:nowrap; }
.ds-seg button:last-child { border-right:0 !important; }
.ds-seg button[aria-pressed="true"] { background:var(--pen); color:var(--pen-ink); }
.ds-seg button.full[aria-pressed="true"] { background:var(--warn); color:var(--card); }
.ds-warn { font-size:12px; color:var(--warn); background:var(--warn-bg); border:1px solid var(--warn-rule); border-radius:6px; padding:3px 8px; margin:0 0 6px; }
`;

  globalThis.DSTree = {
    MODES, modeName, norm, clip, byId, kidsOf, rootsOf, labelOf, levelOf, rootOf, chainOf, countInside, isBusy, lv, titleOf, groupKey,
    h, tagBlocks, renderMarkdown, placeAfter, wrapQuote, anchorInBlock, chip, dots, modeBadge,
    renderSlot, renderCard, renderFolded, renderDraft, saveInputs, restoreInputs, CSS,
  };
})();
