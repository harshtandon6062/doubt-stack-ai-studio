// Shared by the content script (any page) and the side panel (the tutor's answers).
// Finds the sentence under a click, the paragraph it sits in, and finds a saved quote again later.
// Defines globalThis.DSText.
(() => {
  if (globalThis.DSText) return;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON']);
  const BLOCK_TAGS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TD', 'TH', 'DD', 'DT', 'FIGCAPTION', 'SUMMARY', 'ARTICLE', 'SECTION', 'MAIN', 'BODY']);
  const WHOLE_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'TH', 'DT', 'SUMMARY', 'FIGCAPTION']);
  const ABBREV = /(?:\b(?:e\.g|i\.e|etc|vs|cf|fig|figs|eq|no|dr|mr|mrs|ms|prof|approx|resp|al|st|jr|sr)\.|\b[A-Z]\.)\s*$/i;

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function isBlock(el) {
    if (!(el instanceof Element)) return false;
    if (BLOCK_TAGS.has(el.tagName)) return true;
    const d = getComputedStyle(el).display;
    return !(d.startsWith('inline') || d === 'contents' || d === 'ruby' || d === 'none');
  }

  function blockOf(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.documentElement && !isBlock(el)) el = el.parentElement;
    return el || document.body;
  }

  function visibleTextNode(n) {
    if (!n.data || !n.data.length) return false;
    for (let el = n.parentElement; el; el = el.parentElement) {
      if (SKIP.has(el.tagName.toUpperCase())) return false;
      if (el.hidden) return false;
      // KaTeX draws math twice; keep the HTML copy, drop the MathML copy (its TeX is in an annotation).
      if (el.classList && el.classList.contains('katex-mathml')) return false;
    }
    return true;
  }

  // Text nodes that belong to this block, skipping nested blocks (a nested list inside an li,
  // say), so "the paragraph" is what a reader sees as one paragraph.
  function textNodesOf(block, { includeNested = false } = {}) {
    const out = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          if (SKIP.has(n.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
          if (n.dataset && n.dataset.dsUi !== undefined) return NodeFilter.FILTER_REJECT;
          if (!includeNested && n !== block && isBlock(n) && n.tagName !== 'BR') {
            const d = getComputedStyle(n).display;
            if (d !== 'none') return NodeFilter.FILTER_REJECT;
          }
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
      if (off < e || (preferEnd && off === e) || i === nodes.length - 1) return { node: nodes[i], offset: Math.max(0, Math.min(off - s, nodes[i].data.length)) };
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
    // Intl.Segmenter splits after "e.g." and "Fig. 3"; join those back.
    const merged = [];
    for (const sp of spans) {
      const prev = merged[merged.length - 1];
      const nextStart = text.slice(sp[0]).trimStart()[0] || '';
      if (prev && (ABBREV.test(text.slice(prev[0], prev[1])) || /[a-z0-9(]/.test(nextStart))) prev[1] = sp[1];
      else merged.push([...sp]);
    }
    return merged;
  }

  function caretAt(x, y) {
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) return { node: p.offsetNode, offset: p.offset };
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
  }

  // The text that follows a range in reading order, up to n characters.
  function textAfter(range, n = 500) {
    let out = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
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

  // The text a reader sees in a range. range.toString() also returns the text of <style> and
  // <script> tags inside it (Wikipedia puts <style> mid-sentence), which pageIndex() skips, so
  // the quote would never be found again.
  function rangeText(range) {
    const root = range.commonAncestorContainer;
    if (root.nodeType === 3) return visibleTextNode(root) ? root.data.slice(range.startOffset, range.endOffset) : '';
    let out = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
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
    const { starts } = joined(nodes);
    const paragraph = norm(joined(nodes).text);
    return {
      quote: norm(rangeText(range)),
      prefix: nodes.length ? textBefore(nodes, starts, range.startContainer, range.startOffset) : '',
      after: textAfter(range),
      paragraph: paragraph.slice(0, 6000),
      how,
      tag: block.tagName.toLowerCase(),
    };
  }

  // Alt+click: the sentence under the point. Headings, table cells and short blocks are taken
  // whole; inside <pre>, one line.
  function anchorAtPoint(x, y) {
    const c = caretAt(x, y);
    if (!c || !c.node) return null;
    let node = c.node, offset = c.offset;
    if (node.nodeType !== 3) {
      const child = node.childNodes[Math.min(offset, node.childNodes.length - 1)];
      if (!child) return null;
      const w = document.createTreeWalker(child, NodeFilter.SHOW_TEXT);
      const t = child.nodeType === 3 ? child : w.nextNode();
      if (!t) return null;
      node = t; offset = 0;
    }
    const block = blockOf(node);
    const pre = node.parentElement && node.parentElement.closest('pre');
    const nodes = textNodesOf(pre || block);
    const idx = nodes.indexOf(node);
    if (idx < 0) return null;
    const { text, starts } = joined(nodes);
    const at = starts[idx] + offset;
    let span;
    if (pre) {
      const s = text.lastIndexOf('\n', Math.max(0, at - 1)) + 1;
      let e = text.indexOf('\n', at);
      if (e < 0) e = text.length;
      span = [s, e];
    } else if (WHOLE_TAGS.has(block.tagName) || norm(text).length <= 140) {
      span = [0, text.length];
    } else {
      span = sentenceSpans(text).find(([s, e]) => at >= s && at < e) || [0, text.length];
    }
    // Trim whitespace off both ends.
    while (span[0] < span[1] && /\s/.test(text[span[0]])) span[0]++;
    while (span[1] > span[0] && /\s/.test(text[span[1] - 1])) span[1]--;
    if (span[1] <= span[0]) return null;
    const a = pointAt(nodes, starts, span[0], false), b = pointAt(nodes, starts, span[1], true);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    return { range, anchor: makeAnchor(range, pre || block, pre ? 'line' : 'sentence') };
  }

  function anchorFromSelection() {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0).cloneRange();
    if (!norm(rangeText(range))) return null;
    const block = blockOf(range.startContainer);
    return { range, anchor: makeAnchor(range, block, 'selection') };
  }

  // ---- finding a saved quote again (the page re-rendered, or a virtualized row came back) ----
  function pageIndex(rootEl) {
    const nodes = [];
    const walker = document.createTreeWalker(rootEl || document.body, NodeFilter.SHOW_TEXT, { acceptNode: (t) => visibleTextNode(t) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    for (let t = walker.nextNode(); t; t = walker.nextNode()) nodes.push(t);
    // Whitespace-collapsed text with a map from each collapsed char back to (node, offset).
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
    if (!q) return null;
    const hits = [];
    for (let i = idx.text.indexOf(q); i >= 0 && hits.length < 50; i = idx.text.indexOf(q, i + 1)) hits.push(i);
    if (!hits.length) return null;
    // A page can hold hidden copies of the same text (a collapsed or measuring copy of a chat
    // message). Prefer a copy the reader can see, then the best prefix match among those.
    const toRange = (h) => {
      const e = h + q.length - 1;
      const r = document.createRange();
      r.setStart(idx.nodes[idx.mapNode[h]], idx.mapOff[h]);
      r.setEnd(idx.nodes[idx.mapNode[e]], idx.mapOff[e] + 1);
      return r;
    };
    if (hits.length === 1) return toRange(hits[0]);
    const seen = (r) => { const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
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
    return r && r.startContainer.isConnected && r.endContainer.isConnected && !r.collapsed;
  }

  function pointInRange(r, x, y) {
    const c = caretAt(x, y);
    if (!c || !rangeAlive(r)) return false;
    try { return r.isPointInRange(c.node, c.offset); } catch { return false; }
  }

  globalThis.DSText = { norm, rangeText, anchorAtPoint, anchorFromSelection, pageIndex, findQuote, rangeAlive, pointInRange, sentenceSpans, blockOf };
})();
