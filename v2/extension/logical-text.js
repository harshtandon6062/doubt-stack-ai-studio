// Canonical UTF-16 text: ordinary DOM text plus each atomic formula as $TeX$ / $$TeX$$.
// Decorative KaTeX glyphs and MathML are never part of persisted quotes or offsets.
(() => {
  if (globalThis.DSLogical) return;
  const formula = (n) => n?.nodeType === 1 && n.matches('.katex') && n.querySelector('annotation[encoding="application/x-tex"]');
  function data(n) {
    if (n.nodeType === 3) return n.data;
    const tex = n.querySelector('annotation[encoding="application/x-tex"]')?.textContent || '';
    const d = n.closest('.katex-display') ? '$$' : '$';
    return d + tex + d;
  }
  function units(root, accept = () => true) {
    if (root.nodeType === 3 || formula(root)) return accept(root) ? [root] : [];
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1 && formula(n)) return accept(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        if (formula(n.parentElement?.closest('.katex'))) return NodeFilter.FILTER_REJECT;
        if (!accept(n)) return NodeFilter.FILTER_REJECT;
        return n.nodeType === 3 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n);
    return out;
  }
  function point(node, offset, end = false) {
    if (node.nodeType === 3) return { node, offset: Math.min(offset, node.length) };
    const parent = node.parentNode, i = [...parent.childNodes].indexOf(node);
    return { node: parent, offset: i + (offset >= data(node).length || (end && offset > 0) ? 1 : 0) };
  }
  function range(node) {
    const r = document.createRange();
    if (node.nodeType === 3) r.selectNodeContents(node); else r.selectNode(node);
    return r;
  }
  function offset(nodes, node, off, end = false) {
    let pos = 0;
    const endpoint = document.createRange(); endpoint.setStart(node, off); endpoint.collapse(true);
    for (const n of nodes) {
      const len = data(n).length;
      if (n === node && n.nodeType === 3) return pos + off;
      if (n.nodeType === 1 && n.contains(node)) return pos + (end ? len : 0);
      const unitRange = range(n);
      if (unitRange.compareBoundaryPoints(Range.START_TO_START, endpoint) >= 0) return pos;
      if (unitRange.compareBoundaryPoints(Range.END_TO_END, endpoint) > 0) return pos + (end ? len : 0);
      pos += len;
    }
    return pos;
  }
  function replaceMath(root) {
    for (const el of root.querySelectorAll('.katex')) if (formula(el)) {
      const outer = el.closest('.katex-display') || el;
      outer.replaceWith(document.createTextNode(data(el)));
    }
    return root;
  }
  globalThis.DSLogical = { formula, data, units, point, range, offset, replaceMath };
})();
