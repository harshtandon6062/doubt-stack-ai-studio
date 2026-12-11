// Page surface & placement utilities for Doubt Stack v2 inline Shadow DOM cards.
// Handles:
//   - Host background luminance theme matching (light/dark)
//   - Code editor (Monaco, CodeMirror, Ace) and canvas detection -> automatic panel fallback
//   - Container overflow / clipping detection (spillsOut) -> automatic panel fallback
//   - Block placement (immediately after block; inside <li> immediately before nested <ul>/<ol>)
// Defines globalThis.DSSurface.
(() => {
  if (globalThis.DSSurface) return;

  const EDITOR_SELECTOR = '.monaco-editor, .cm-editor, .CodeMirror, .ace_editor';
  const AI_ANSWER_SELECTOR = '[data-message-author-role="assistant"], [data-ds-ai-answer], .assistant-message, article[data-turn="assistant"]';
  const CITATIONS = '[data-testid="citation"], [data-testid="citation-chip"], [data-testid="web-search-citation"], button[data-testid*="citation"], .inline-citation, [data-citation], .citation-chip, .citation-marker, button[data-state][aria-label*="citation" i]';

  function dataTable(table) {
    return table && table.getAttribute('role') !== 'presentation' && table.getAttribute('role') !== 'none'
      && (table.matches('.diff-table, .js-diff-table, [role="grid"], [data-diff-table]') || !!table.querySelector('thead, th, [data-line-number], .blob-num, .diff-line-num, .line-number'));
  }

  // A BR paragraph is a view over existing nodes, never a wrapper in host DOM.
  const paragraphs = new WeakMap();
  function paragraphAt(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (el?.closest('[contenteditable="true"], textarea, pre, doubt-stack-slot')) return null;
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      if (!p.querySelector(':scope > br + br')) continue;
      if ([...p.children].some(x => /^(P|DIV|TABLE|UL|OL|SECTION|ARTICLE)$/.test(x.tagName))) continue;
      const groups = []; let group = [], pending = [];
      for (const child of p.childNodes) {
        if (child.nodeType === 1 && child.matches('doubt-stack-slot,[data-ds-ui]')) continue;
        if (child.nodeName === 'BR' || (pending.length && child.nodeType === 3 && !child.textContent.trim())) { pending.push(child); continue; }
        if (pending.filter(n => n.nodeName === 'BR').length >= 2) { if (group.length) groups.push(group); group = []; }
        else if (group.length) group.push(...pending);
        group.push(child); pending = [];
      }
      if (group.length) groups.push(group);
      const nodes = groups.find(g => g.some(n => n === node || n.contains?.(node)));
      if (!nodes) continue;
      const first = nodes[0], last = nodes.at(-1);
      const cached = paragraphs.get(first);
      if (cached?.last === last) { cached.paragraphNodes = nodes; return cached; }
      const range = () => { const r = document.createRange(); r.setStartBefore(first); r.setEndAfter(last); return r; };
      const paragraph = {
        paragraphNodes: nodes, container: p, first, last, tagName: 'SPAN', dataset: {}, parentElement: p,
        get isConnected() { return first.isConnected && last.isConnected; },
        getBoundingClientRect: () => range().getBoundingClientRect(),
        getClientRects: () => range().getClientRects(),
        getRootNode: () => p.getRootNode(), closest: selector => p.closest(selector),
        compareDocumentPosition: other => first.compareDocumentPosition(other.first || other),
      };
      paragraphs.set(first, paragraph);
      return paragraph;
    }
    return null;
  }

  function detectUnsupportedSurface(el) {
    if (!el) return null;
    const target = el.nodeType === 1 ? el : el.parentElement;
    if (!target) return null;
    if (target.closest?.(EDITOR_SELECTOR)) return 'code-editor';
    if (target.tagName === 'CANVAS' || target.closest?.('canvas')) return 'canvas';
    return null;
  }

  function resolvePlacementBlock(range) {
    if (!range) return { block: null, unsupportedReason: null };
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const unsupportedReason = detectUnsupportedSurface(startEl);
    if (unsupportedReason) return { block: null, unsupportedReason };
    const T = globalThis.DSText;
    const endpoints = [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
    let block = startEl?.closest?.('pre') || paragraphAt(range.startContainer) || T.blockOf(range.startContainer);
    if (endpoints[0].isConnected && endpoints[2].isConnected) {
      range.setStart(endpoints[0], endpoints[1]); range.setEnd(endpoints[2], endpoints[3]);
    }
    if (!block) return { block: null, unsupportedReason: 'missing-block' };
    const blockUnsupported = detectUnsupportedSurface(block);
    if (blockUnsupported) return { block: null, unsupportedReason: blockUnsupported };
    if (block.closest?.('td, th')) {
      const cell = block.closest('td, th');
      const table = cell?.closest('table');
      if (dataTable(table)) block = cell.closest('tr');
      else if (block === cell) block = cell;
    }
    return { block, unsupportedReason: null };
  }

  function findAiAnswerElements(root = document) {
    if (!root?.querySelectorAll) return [];
    const all = [...root.querySelectorAll(AI_ANSWER_SELECTOR)];
    return all.filter((el) => {
      if (el.closest('doubt-stack-slot, doubt-stack-toast')) return false;
      // Exclude nested elements inside another matched AI answer container.
      let p = el.parentElement;
      while (p) {
        if (p.matches?.(AI_ANSWER_SELECTOR)) return false;
        p = p.parentElement;
      }
      return true;
    });
  }

  function extractCleanElementText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    for (const bad of clone.querySelectorAll('doubt-stack-slot, doubt-stack-toast, [data-ds-ui], [data-ds-card-row], script, style, noscript, template, ' + CITATIONS)) {
      bad.remove();
    }
    globalThis.DSLogical.replaceMath(clone);
    // Detached innerText loses paragraph and cell boundaries. Read flowing text,
    // including newsletter layout tables, without introducing Markdown pipes.
    if (!clone.querySelector('br, table, [data-ds-paragraph]')) return String(clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    const flowing = (node) => {
      if (node.nodeType === 3) return node.data;
      if (node.nodeName === 'BR') return '\n';
      const text = [...node.childNodes].map(flowing).join('');
      return /^(P|DIV|ARTICLE|SECTION|MAIN|LI|TR|TD|TH|PRE|H[1-6])$/.test(node.nodeName) ? text + '\n\n' : text;
    };
    return flowing(clone).replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function describeAiAnswer(el, index) {
    const answerId = el.getAttribute('data-message-id')
      || el.getAttribute('data-ds-ai-answer-id')
      || el.id
      || `ai-answer-${index}`;
    const fullText = extractCleanElementText(el);
    const excerpt = fullText.replace(/\s+/g, ' ').trim().slice(0, 140) || `AI answer #${index + 1}`;
    return {
      answerId,
      answerIndex: index,
      label: `Whole answer #${index + 1}`,
      excerpt,
      fullText,
    };
  }

  function resolveAiAnswerBlock(anchor, root = document) {
    if (!anchor) return null;
    const els = findAiAnswerElements(root);
    if (!els.length) return null;
    if (anchor.answerId != null) {
      const byId = els.find((el, i) => describeAiAnswer(el, i).answerId === String(anchor.answerId));
      if (byId) return byId;
    }
    if (anchor.answerIndex != null && els[Number(anchor.answerIndex)]) {
      return els[Number(anchor.answerIndex)];
    }
    const q = String(anchor.quote || '').replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase();
    if (q) {
      const byText = els.find((el) => extractCleanElementText(el).replace(/\s+/g, ' ').toLowerCase().includes(q));
      if (byText) return byText;
    }
    return els[0] || null;
  }

  function resolveWholeSourceContainer(root = document) {
    return root.querySelector?.('article') || root.querySelector?.('main') || root.body || null;
  }

  // Place inline Shadow DOM host directly beneath its anchored block.
  // Inside an <li>, insert immediately before any nested <ul> or <ol>.
  function placeHost(block, host, opts = {}) {
    if (!block || !block.isConnected || !host) return false;
    if (block.paragraphNodes) {
      if (host.previousSibling !== block.last) block.last.after(host);
      return true;
    }
    if (opts.wholeSource || block === document.body || block === document.documentElement) {
      const container = block === document.documentElement ? document.body : block;
      if (!container) return false;
      const heading = container.querySelector(':scope > h1, :scope > header');
      if (heading) {
        if (host.previousElementSibling !== heading) heading.after(host);
      } else if (container.firstElementChild !== host) {
        container.prepend(host);
      }
      return true;
    }
    if (block.tagName === 'TR') {
      let row = host.closest('[data-ds-card-row]');
      if (!row) {
        row = document.createElement('tr'); row.dataset.dsCardRow = '1';
        const cell = document.createElement('td');
        cell.colSpan = [...block.closest('table').rows].filter((r) => !r.hasAttribute('data-ds-card-row')).reduce((max, r) => Math.max(max, [...r.cells].reduce((n, c) => n + c.colSpan, 0)), 1);
        row.append(cell); cell.append(host);
      }
      if (row.previousElementSibling !== block) block.after(row);
      return true;
    }
    if (block.tagName === 'TD' || block.tagName === 'TH') {
      if (host.parentElement !== block) block.append(host);
      return true;
    }
    if (block.tagName === 'LI') {
      const nestedList = [...block.children].find((el) => el.tagName === 'UL' || el.tagName === 'OL');
      if (nestedList) {
        if (host.parentNode !== block || host.nextElementSibling !== nestedList) {
          block.insertBefore(host, nestedList);
        }
      } else if (host.parentNode !== block) {
        block.appendChild(host);
      }
      return true;
    }
    if (host.previousElementSibling !== block) {
      block.after(host);
    }
    return true;
  }

  // Detect if a mounted card overflows or is clipped by a fixed-height or overflow:hidden ancestor
  // (such as a virtualized row).
  function spillsOut(host) {
    if (!host || !host.isConnected) return null;
    const hr = host.getBoundingClientRect();
    if (hr.height <= 0) return null;
    for (let x = host.parentElement, n = 0; x && x !== document.body && x !== document.documentElement && n < 12; x = x.parentElement, n++) {
      const cs = getComputedStyle(x);
      if (cs.display === 'contents' || cs.display.startsWith('inline')) continue;
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return null; // scrollable container holds it
      const r = x.getBoundingClientRect();
      if (r.height === 0) continue;
      const clipped = cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.overflow === 'hidden' || cs.overflow === 'clip';
      if (hr.bottom > r.bottom + 4 || (clipped && x.scrollHeight > x.clientHeight + 4)) {
        return { tag: x.tagName.toLowerCase(), clipped, overflowPx: Math.round(Math.max(hr.bottom - r.bottom, x.scrollHeight - x.clientHeight)) };
      }
    }
    return null;
  }

  // Match host page's actual light or dark background color luminance rather than only OS theme.
  function pageIsDark(el) {
    for (let x = el; x; x = x.parentElement) {
      try {
        const c = getComputedStyle(x).backgroundColor;
        const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c);
        if (m && (m[4] === undefined || +m[4] > 0.5)) {
          const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
          return lum < 0.45;
        }
      } catch {}
    }
    try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
  }

  globalThis.DSSurface = {
    EDITOR_SELECTOR,
    AI_ANSWER_SELECTOR,
    detectUnsupportedSurface,
    resolvePlacementBlock,
    findAiAnswerElements,
    describeAiAnswer,
    extractCleanElementText,
    resolveAiAnswerBlock,
    resolveWholeSourceContainer,
    placeHost,
    spillsOut,
    pageIsDark,
    paragraphAt,
    dataTable,
  };
})();
