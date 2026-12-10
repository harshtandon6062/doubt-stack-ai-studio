// Shared answer view for inline cards, the panel and saved readers. No host HTML is trusted.
(() => {
  if (globalThis.DSAnswer) return;
  const views = new WeakMap();
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const placeholder = (t) => `<span class="${t.display ? 'ds-display-math' : 'ds-inline-math'}" data-ds-tex="${esc(t.text)}" data-ds-display="${t.display ? '1' : '0'}"></span>`;
  let parser;
  function math(src, display) {
    const open = display ? /^(?:\$\$|\\\[)/.exec(src) : /^(?:\$(?!\$)|\\\()/.exec(src);
    if (!open) return;
    const close = open[0] === '$$' ? '$$' : open[0] === '$' ? '$' : open[0] === '\\[' ? '\\]' : '\\)';
    const body = src.slice(open[0].length);
    if (!display && /^\s/.test(body)) return;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\' && !body.startsWith(close, i)) { i++; continue; }
      if (!body.startsWith(close, i)) continue;
      const text = body.slice(0, i);
      // Currency must not consume a following price; single dollars cannot span lines.
      if (!display && (!text || /\s$/.test(text) || text.includes('\n') || /\d/.test(body[i + close.length] || ''))) return;
      return { type: display ? 'dsDisplayMath' : 'dsInlineMath', raw: open[0] + text + close, text, display };
    }
  }
  function getParser() {
    if (parser) return parser;
    parser = new marked.Marked({ breaks: true, gfm: true });
    // A block start hint could split a paragraph inside an inline code span.
    // Display math embedded in prose is recognized by the inline tokenizer instead.
    parser.use({ extensions: [
      { name: 'dsDisplayMath', level: 'block', tokenizer: (s) => math(s, true), renderer: placeholder },
      { name: 'dsInlineMath', level: 'inline', start: (s) => s.search(/\$|\\[([]/), tokenizer: (s) => math(s, true) || math(s, false), renderer: placeholder },
    ] });
    return parser;
  }
  function fragment(tokens, links) {
    tokens.links = links;
    const frag = DOMPurify.sanitize(getParser().parser(tokens), { RETURN_DOM_FRAGMENT: true });
    for (const a of frag.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    for (const el of frag.querySelectorAll('[data-ds-tex]')) {
      const tex = el.dataset.dsTex, displayMode = el.dataset.dsDisplay === '1';
      el.removeAttribute('data-ds-tex'); el.removeAttribute('data-ds-display');
      try { katex.render(tex, el, { displayMode, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 20 }); }
      catch { el.textContent = (displayMode ? '$$' : '$') + tex + (displayMode ? '$$' : '$'); }
    }
    return frag;
  }
  function render(el, rawText, { final = false } = {}) {
    const text = String(rawText || '').replace(/\r\n?/g, '\n');
    let state = views.get(el);
    if (state?.text === text) { el.dataset.isStreaming = String(!final); return; }
    try {
      if (!globalThis.marked || !globalThis.DOMPurify) throw new Error('Markdown unavailable');
      // Keep all completed top-level tokens and lex only the active tail. A reference
      // definition can change earlier inline tokens, so that rare case gets a full pass.
      const references = /\]:/.test(text);
      const prefix = !references && state && text.startsWith(state.frozenRaw) ? state.frozenRaw : '';
      const tail = getParser().lexer(text.slice(prefix.length));
      const tokens = prefix ? [...state.tokens.slice(0, state.frozenCount), ...tail] : tail;
      tokens.links = tail.links;
      const signatures = tokens.map((t) => JSON.stringify(t));
      let keep = 0;
      if (state) while (keep < signatures.length && signatures[keep] === state.signatures[keep]) keep++;
      if (!state) { el.replaceChildren(); state = { nodes: [], signatures: [] }; }
      for (const nodes of state.nodes.slice(keep)) for (const node of nodes) node.remove();
      state.nodes.length = keep;
      for (let i = keep; i < tokens.length; i++) {
        const frag = fragment([tokens[i]], tokens.links);
        state.nodes.push([...frag.childNodes]); el.append(frag);
      }
      // Stable block numbers are reconstructed from semantic Markdown blocks, never KaTeX internals.
      let block = 0;
      for (const b of el.querySelectorAll('p,li,pre,h1,h2,h3,h4,h5,h6,td,th,blockquote,.ds-display-math')) {
        if (!b.closest('.katex')) b.dataset.dsBlock = String(block++);
      }
      el.dataset.isStreaming = String(!final);
      let frozenCount = tokens.length - 1;
      while (frozenCount > 0 && tokens[frozenCount].type === 'space') frozenCount--;
      const frozenRaw = tokens.slice(0, Math.max(0, frozenCount)).map((t) => t.raw).join('');
      views.set(el, { ...state, text, signatures, tokens, frozenCount, frozenRaw });
    } catch {
      // Includes strict Trusted Types failures. Keep untrusted input as text.
      el.replaceChildren();
      for (const part of text.split(/\n{2,}/)) { const p = document.createElement('p'); p.textContent = part; el.append(p); }
      views.delete(el);
    }
  }
  let sheet, fontSheet;
  function styleSheet() {
    if (!sheet && globalThis.DSKatexCSS) {
      sheet = new CSSStyleSheet();
      const css = DSKatexCSS.replace(/url\(fonts\//g, `url(${globalThis.chrome?.runtime?.getURL?.('vendor/katex/fonts/') || 'vendor/katex/fonts/'}`);
      // Chromium ignores @font-face inside a ShadowRoot. A document-level
      // constructed sheet registers only the extension-owned font faces under strict CSP.
      fontSheet = new CSSStyleSheet();
      fontSheet.replaceSync(css.match(/@font-face\{[^}]+\}/g)?.join('\n') || '');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, fontSheet];
      sheet.replaceSync(css + '\n.ds-display-math{display:block}.katex-display{overflow-x:auto;overflow-y:hidden;max-width:100%;padding:2px 0}.katex{white-space:normal}');
    }
    return sheet;
  }
  globalThis.DSAnswer = { render, styleSheet };
})();
