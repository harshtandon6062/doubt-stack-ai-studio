// Shared by content scripts (any page & nested frame), Shadow DOM cards, and the side panel.
// Finds the sentence under a click, the paragraph it sits in, and re-finds saved quotes later.
// Enhancements in v2:
//   - Protects abbreviations (e.g., i.e., Fig. 3, Eq. 2, Dr., decimals)
//   - Anchors <pre> code blocks line-by-line regardless of length
//   - Skips hidden DOM copies, <style>/<script>/<noscript>/<template>, and .katex-mathml
//   - Tracks actively mutating blocks so a streaming short paragraph is NEVER taken whole
//   - Supports caretPositionFromPoint across ShadowRoot boundaries for nested Doubts
// Defines globalThis.DSText.
(() => {
  if (globalThis.DSText) return;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON']);
  const BLOCK_TAGS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TD', 'TH', 'DD', 'DT', 'FIGCAPTION', 'SUMMARY', 'ARTICLE', 'SECTION', 'MAIN', 'BODY']);
  const WHOLE_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'TH', 'DT', 'SUMMARY', 'FIGCAPTION']);
  const ABBREV = /(?:\b(?:e\.g|i\.e|etc|vs|cf|fig|figs|eq|eqs|sec|no|nos|dr|mr|mrs|ms|prof|approx|resp|al|st|jr|sr|vol|pp|ch|ref)\.|\b[A-Z]\.)\s*$/i;
  const STREAMING_WINDOW_MS = 2500;

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  // Track blocks that mutated recently so streaming short paragraphs are segmented by sentence
  // rather than captured whole mid-stream.
  const blockMutatedAt = new WeakMap();

  function markMutated(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el || el.closest?.('doubt-stack-slot, [data-ds-ui]')) return;
    const blk = blockOf(el);
    if (blk) blockMutatedAt.set(blk, Date.now());
  }

  if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
    try {
      const streamObs = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'characterData') {
            markMutated(r.target);
          } else if (r.type === 'childList') {
            if (r.addedNodes.length) {
              for (const n of r.addedNodes) {
                if (n.nodeType === 1 && (n.tagName === 'DOUBT-STACK-SLOT' || n.dataset?.dsUi !== undefined)) continue;
                markMutated(n.nodeType === 3 ? r.target : n);
              }
            }
          }
        }
      });
      streamObs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } catch {}
  }

  function isBlockStreaming(block) {
    if (!block) return false;
    if (block.closest?.('[data-is-streaming="true"], [data-streaming="true"]')) return true;
    const t = blockMutatedAt.get(block);
    return !!(t && Date.now() - t < STREAMING_WINDOW_MS);
  }

  function isBlock(el) {
    if (!(el instanceof Element)) return false;
    // PDF.js positions each glyph run absolutely; the page text layer is the prose block.
    if (globalThis.DSReaderRuntime && el.tagName === 'SPAN' && el.closest('.textLayer')) return false;
    if (BLOCK_TAGS.has(el.tagName)) return true;
    const d = getComputedStyle(el).display;
    return !(d.startsWith('inline') || d === 'contents' || d === 'ruby' || d === 'none');
  }

  function blockOf(node) {
    let el = node?.nodeType === 1 ? node : node?.parentElement;
    while (el && el !== document.documentElement && !isBlock(el)) el = el.parentElement;
    return el || document.body;
  }

  function visibleTextNode(n) {
    if (!n.data || !n.data.length) return false;
    for (let el = n.parentElement; el; el = el.parentElement) {
      if (SKIP.has(el.tagName.toUpperCase())) return false;
      if (el.hidden) return false;
      if (el.dataset && el.dataset.dsUi !== undefined) return false;
      if (el.tagName === 'DOUBT-STACK-SLOT') return false;
      if (el.classList && el.classList.contains('katex-mathml')) return false;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true' && el.classList?.contains('sr-only')) return false;
      try {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      } catch {}
    }
    return true;
  }

  function textNodesOf(block, { includeNested = false } = {}) {
    const out = [];
    const doc = block.ownerDocument || document;
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          if (SKIP.has(n.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
          if (n.tagName === 'DOUBT-STACK-SLOT' || (n.dataset && n.dataset.dsUi !== undefined)) return NodeFilter.FILTER_REJECT;
          if (n.hidden) return NodeFilter.FILTER_REJECT;
          if (n.classList && n.classList.contains('katex-mathml')) return NodeFilter.FILTER_REJECT;
          try {
            const d = getComputedStyle(n).display;
            if (d === 'none') return NodeFilter.FILTER_REJECT;
            if (!includeNested && n !== block && isBlock(n) && n.tagName !== 'BR') {
              return NodeFilter.FILTER_REJECT;
            }
          } catch {}
          return NodeFilter.FILTER_SKIP;
        }
        return visibleTextNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
    return out;
  }

  function joined(nodes) {
    let text = '';
    const starts = [];
    for (const n of nodes) { starts.push(text.length); text += n.data; }
    return { text, starts };
  }

  function pointAt(nodes, starts, off, preferEnd) {
    for (let i = 0; i < nodes.length; i++) {
      const s = starts[i], e = s + nodes[i].data.length;
      if (off < e || (preferEnd && off === e) || i === nodes.length - 1) {
        return { node: nodes[i], offset: Math.max(0, Math.min(off - s, nodes[i].data.length)) };
      }
    }
    return null;
  }

  function sentenceSpans(text) {
    const spans = [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
      for (const s of seg.segment(text)) spans.push([s.index, s.index + s.segment.length]);
    } else {
      const re = /[^.!?]+[.!?]*\s*/g;
      let m;
      while ((m = re.exec(text))) spans.push([m.index, m.index + m[0].length]);
    }
    // Join back false splits after abbreviations ("e.g.", "Fig. 3") or decimals.
    const merged = [];
    for (const sp of spans) {
      const prev = merged[merged.length - 1];
      const nextStart = text.slice(sp[0]).trimStart()[0] || '';
      if (prev && (ABBREV.test(text.slice(prev[0], prev[1])) || /[a-z0-9(]/.test(nextStart))) {
        prev[1] = sp[1];
      } else {
        merged.push([...sp]);
      }
    }
    return merged;
  }

  function caretAt(x, y, shadowRoots = []) {
    if (document.caretPositionFromPoint) {
      try {
        const p = shadowRoots.length
          ? document.caretPositionFromPoint(x, y, { shadowRoots })
          : document.caretPositionFromPoint(x, y);
        if (p) return { node: p.offsetNode, offset: p.offset };
      } catch {
        const p = document.caretPositionFromPoint(x, y);
        if (p) return { node: p.offsetNode, offset: p.offset };
      }
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
  }

  function textAfter(range, n = 500) {
    let out = '';
    const rootNode = range.endContainer.getRootNode?.();
    const walkRoot = (rootNode && rootNode instanceof ShadowRoot) ? rootNode : document.body;
    if (!walkRoot) return '';
    const walker = document.createTreeWalker(walkRoot, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    const endNode = range.endContainer;
    if (endNode.nodeType === 3) {
      walker.currentNode = endNode;
      out += endNode.data.slice(range.endOffset);
    } else {
      walker.currentNode = endNode.childNodes[range.endOffset] || endNode;
    }
    for (let t = walker.nextNode(); t && out.length < n * 2; t = walker.nextNode()) out += ' ' + t.data;
    return norm(out).slice(0, n);
  }

  function textBefore(nodes, starts, startNode, startOffset, n = 160) {
    const { text } = joined(nodes);
    const i = nodes.indexOf(startNode);
    const off = i >= 0 ? starts[i] + startOffset : 0;
    return norm(text.slice(Math.max(0, off - n * 2), off)).slice(-n);
  }

  function rangeText(range) {
    const root = range.commonAncestorContainer;
    if (root.nodeType === 3) return visibleTextNode(root) ? root.data.slice(range.startOffset, range.endOffset) : '';
    let out = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!range.intersectsNode(t)) continue;
      const s = t === range.startContainer ? range.startOffset : 0;
      const e = t === range.endContainer ? range.endOffset : t.data.length;
      out += t.data.slice(s, e);
    }
    return out;
  }

  function makeAnchor(range, block, how) {
    const nodes = textNodesOf(block);
    const { text, starts } = joined(nodes);
    const paragraph = norm(text);
    const quote = norm(rangeText(range));
    return {
      kind: how,
      quote,
      prefix: nodes.length ? textBefore(nodes, starts, range.startContainer, range.startOffset) : '',
      after: textAfter(range),
      paragraph: paragraph.slice(0, 6000),
      how,
      tag: block.tagName.toLowerCase(),
    };
  }

  function anchorAtPoint(x, y, opts = {}) {
    const c = caretAt(x, y, opts.shadowRoots || []);
    if (!c || !c.node) return null;
    let node = c.node, offset = c.offset;
    if (node.nodeType !== 3) {
      const child = node.childNodes[Math.min(offset, node.childNodes.length - 1)];
      if (!child) return null;
      const w = document.createTreeWalker(child, NodeFilter.SHOW_TEXT, {
        acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
      });
      const t = child.nodeType === 3 ? child : w.nextNode();
      if (!t) return null;
      node = t; offset = 0;
    }
    if (!visibleTextNode(node)) return null;
    const block = blockOf(node);
    const pre = node.parentElement && node.parentElement.closest('pre');
    const targetBlock = pre || block;
    const nodes = textNodesOf(targetBlock);
    const idx = nodes.indexOf(node);
    if (idx < 0) return null;
    const { text, starts } = joined(nodes);
    const at = starts[idx] + offset;
    const streaming = opts.streaming || isBlockStreaming(targetBlock);

    let span;
    if (pre) {
      // Code blocks ALWAYS anchor line-by-line regardless of block length.
      const s = text.lastIndexOf('\n', Math.max(0, at - 1)) + 1;
      let e = text.indexOf('\n', at);
      if (e < 0) e = text.length;
      span = [s, e];
    } else if (WHOLE_TAGS.has(block.tagName) || (!streaming && !globalThis.DSReaderRuntime && norm(text).length <= 140)) {
      span = [0, text.length];
    } else {
      span = sentenceSpans(text).find(([s, e]) => at >= s && at < e) || [0, text.length];
    }

    while (span[0] < span[1] && /\s/.test(text[span[0]])) span[0]++;
    while (span[1] > span[0] && /\s/.test(text[span[1] - 1])) span[1]--;
    if (span[1] <= span[0]) return null;
    const a = pointAt(nodes, starts, span[0], false);
    const b = pointAt(nodes, starts, span[1], true);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    return { range, block: targetBlock, anchor: makeAnchor(range, targetBlock, pre ? 'line' : 'sentence') };
  }

  function anchorFromSelection(selObj = document.getSelection()) {
    const sel = selObj;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0).cloneRange();
    if (!norm(rangeText(range))) return null;
    const pre = range.startContainer.parentElement?.closest?.('pre');
    const block = pre || blockOf(range.startContainer);
    return { range, block, anchor: makeAnchor(range, block, 'selection') };
  }

  // ---- finding a saved quote again (re-renders, virtualized rows, Shadow DOM answers) ----
  function pageIndex(rootEl) {
    const nodes = [];
    const root = rootEl || document.body;
    if (!root) return { nodes, text: '', mapNode: [], mapOff: [] };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    for (let t = walker.nextNode(); t; t = walker.nextNode()) nodes.push(t);
    let text = '';
    const mapNode = [], mapOff = [];
    let lastSpace = true;
    nodes.forEach((n, ni) => {
      const d = n.data;
      for (let i = 0; i < d.length; i++) {
        const ch = d[i];
        if (/\s/.test(ch)) {
          if (lastSpace) continue;
          text += ' '; lastSpace = true;
        } else { text += ch; lastSpace = false; }
        mapNode.push(ni); mapOff.push(i);
      }
    });
    return { nodes, text, mapNode, mapOff };
  }

  function findQuote(idx, quote, prefix) {
    const q = norm(quote);
    if (!q || !idx.text) return null;
    const hits = [];
    for (let i = idx.text.indexOf(q); i >= 0 && hits.length < 50; i = idx.text.indexOf(q, i + 1)) hits.push(i);
    if (!hits.length) return null;
    const toRange = (h) => {
      const e = h + q.length - 1;
      const r = document.createRange();
      r.setStart(idx.nodes[idx.mapNode[h]], idx.mapOff[h]);
      r.setEnd(idx.nodes[idx.mapNode[e]], idx.mapOff[e] + 1);
      return r;
    };
    const seen = (r) => { const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    if (hits.length === 1) {
      const r = toRange(hits[0]);
      return r;
    }
    const visible = hits.filter((h) => seen(toRange(h)));
    const pool = visible.length ? visible : hits;
    let best = pool[0];
    if (pool.length > 1 && prefix) {
      const p = norm(prefix);
      let bestScore = -1;
      for (const h of pool) {
        const before = idx.text.slice(Math.max(0, h - p.length - 1), h).trim();
        let k = 0;
        while (k < before.length && k < p.length && before[before.length - 1 - k] === p[p.length - 1 - k]) k++;
        if (k > bestScore) { bestScore = k; best = h; }
      }
    }
    return toRange(best);
  }

  function rangeAlive(r) {
    return !!(r && r.startContainer.isConnected && r.endContainer.isConnected && !r.collapsed);
  }

  function pointInRange(r, x, y) {
    const c = caretAt(x, y);
    if (!c || !rangeAlive(r)) return false;
    try { return r.isPointInRange(c.node, c.offset); } catch { return false; }
  }

  globalThis.DSText = {
    norm, rangeText, anchorAtPoint, anchorFromSelection, pageIndex, findQuote,
    rangeAlive, pointInRange, sentenceSpans, blockOf, isBlockStreaming, markMutated,
  };
})();
