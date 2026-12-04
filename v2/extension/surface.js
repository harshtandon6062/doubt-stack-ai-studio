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
    let block = startEl?.closest?.('pre') || T.blockOf(range.startContainer);
    if (!block) return { block: null, unsupportedReason: 'missing-block' };
    const blockUnsupported = detectUnsupportedSurface(block);
    if (blockUnsupported) return { block: null, unsupportedReason: blockUnsupported };
    if (block.closest?.('td, th')) {
      const cell = block.closest('td, th');
      const table = cell?.closest('table');
      if (table && table.querySelector('thead, th')) block = table;
      else if (cell) block = block;
    }
    return { block, unsupportedReason: null };
  }

  // Place inline Shadow DOM host directly beneath its anchored block.
  // Inside an <li>, insert immediately before any nested <ul> or <ol>.
  function placeHost(block, host) {
    if (!block || !block.isConnected || !host) return false;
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
    detectUnsupportedSurface,
    resolvePlacementBlock,
    placeHost,
    spillsOut,
    pageIsDark,
  };
})();
