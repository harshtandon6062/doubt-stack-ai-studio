// PROTOTYPE for ticket 13. Throwaway code.
// Page-side helpers: the saved copy ("unit") around a passage, which kind of site this is, and
// the layout risks of putting a card into the page. Defines globalThis.DSUnit.
(() => {
  if (globalThis.DSUnit) return;
  const T = globalThis.DSText;
  const norm = T.norm;
  const BLOCKS = 'p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table, dd, dt, figcaption';
  // Known message containers on chat sites. Some are guesses; the generic section rule catches the rest.
  const CHAT = [
    ['[data-message-author-role]', (el) => el.getAttribute('data-message-author-role')], // ChatGPT
    ['[data-message-role]', (el) => el.getAttribute('data-message-role')], // T3 Code
    ['.font-claude-response, .font-claude-message, [data-is-streaming]', () => 'assistant'], // claude.ai (guess)
    ['[data-testid="user-message"]', () => 'user'], // claude.ai (guess)
    ['model-response, message-content', () => 'assistant'], // Gemini (guess)
  ];
  const CHAT_HOSTS = /(^|\.)(chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|aistudio\.google\.com|perplexity\.ai|copilot\.microsoft\.com)$/;

  function siteInfo() {
    const host = location.hostname;
    const t3 = location.port === '3773' || !!document.querySelector('[data-timeline-row-id]');
    const google = /(^|\.)google\.[a-z.]+$/.test(host) && location.pathname.startsWith('/search');
    const chat = CHAT_HOSTS.test(host) || t3;
    const name = t3 ? 'T3 Code' : google ? 'Google' : host.replace(/^www\./, '') || 'this page';
    return { host, kind: chat ? 'chat' : google ? 'ai-overview' : 'page', name };
  }

  const isShown = (el) => el.getClientRects().length > 0;
  function ownText(el) {
    if (el.tagName === 'PRE') return el.innerText.replace(/\s+$/, '');
    if (el.tagName === 'TABLE') return [...el.rows].slice(0, 30).map((r) => [...r.cells].map((c) => norm(c.innerText)).join(' | ')).join('\n');
    if (el.tagName === 'LI') {
      // The item's own text, without its nested list. innerText skips <style>; a detached clone wouldn't.
      let out = '';
      for (const c of el.childNodes) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeType === 1 && !/^(UL|OL|STYLE|SCRIPT|DOUBT-STACK-SLOT)$/.test(c.tagName)) out += ' ' + c.innerText + ' ';
      }
      return norm(out);
    }
    return norm(el.innerText);
  }
  function listDepth(el, container) {
    let n = 0;
    for (let x = el.parentElement; x && x !== container; x = x.parentElement) if (x.tagName === 'UL' || x.tagName === 'OL') n++;
    return Math.max(0, n - 1);
  }
  function blockList(container) {
    return [...container.querySelectorAll(BLOCKS)].filter((b) => {
      const up = b.parentElement && b.parentElement.closest(BLOCKS);
      if (up && container.contains(up) && !(b.tagName === 'LI' && up.tagName === 'LI')) return false;
      if (b.closest('nav, footer, [role="navigation"], [contenteditable="true"], form')) return false;
      return isShown(b) && ownText(b).length > 0;
    });
  }

  // The saved copy of the answer or section a passage sits in.
  function collectUnit(blk, anchor) {
    const site = siteInfo();
    let kind = 'section', role = null, container = null;
    for (const [sel, roleOf] of CHAT) {
      const c = blk.closest(sel);
      if (c) { container = c; role = roleOf(c); kind = 'chat'; break; }
    }
    if (!container) container = blk.closest('#mw-content-text, article, main, [role="main"], #content') || document.body;
    const blocks = blockList(container);
    let i = blocks.indexOf(blk);
    if (i < 0) i = blocks.findIndex((b) => b.contains(blk) || blk.contains(b));
    let label;
    if (kind === 'chat') label = role === 'user' ? `Your message on ${site.name}` : `${site.name}'s answer`;
    if (i < 0) {
      return { kind, role, site, label: label || document.title, blocks: [{ tag: anchor.tag === 'pre' ? 'pre' : 'p', text: anchor.paragraph || anchor.quote }], at: 0, capturedAt: Date.now() };
    }
    let from = 0, to = blocks.length;
    if (kind !== 'chat' || blocks.length > 80) {
      // A section: back to the nearest heading, on to the next heading at the same level or above.
      let hl = 7;
      from = i;
      for (let k = i; k >= Math.max(0, i - 30); k--) {
        from = k;
        const m = /^H([1-6])$/.exec(blocks[k].tagName);
        if (m) { hl = +m[1]; break; }
      }
      to = i + 1;
      for (let k = i + 1; k < Math.min(blocks.length, i + 40); k++) {
        const m = /^H([1-6])$/.exec(blocks[k].tagName);
        if (m && +m[1] <= hl) break;
        to = k + 1;
      }
      if (!label) {
        const head = /^H[1-6]$/.test(blocks[from].tagName) ? ownText(blocks[from]) : '';
        label = head ? `Section “${head.slice(0, 70)}”` : `Part of “${document.title.slice(0, 70)}”`;
      }
    }
    const list = blocks.slice(from, to).map((b) => {
      const tag = b.tagName.toLowerCase();
      return { tag, text: ownText(b).slice(0, 5000), depth: tag === 'li' ? listDepth(b, container) : 0 };
    });
    return { kind, role, site, label, blocks: list, at: i - from, capturedAt: Date.now() };
  }

  // Virtualized lists (T3 Code's LegendList, react-virtuoso...) draw rows in absolutely
  // positioned boxes. A card inside one changes a height the list measured itself.
  function virtualized(el) {
    for (let x = el, n = 0; x && x !== document.body && n < 16; x = x.parentElement, n++) {
      if (x.matches('[data-timeline-row-id], [data-item-index], [data-known-size], [data-virtuoso-scroller] *, [data-index][style*="absolute"]')) return true;
      const cs = getComputedStyle(x);
      if (cs.position === 'absolute' && (cs.transform !== 'none' || x.style.top) && x.parentElement && /px$/.test(x.parentElement.style.height || '')) return true;
    }
    return false;
  }

  // Does the card stick out of a box around it? A box with auto height always grows to hold the
  // card; one with a fixed height (a measured row in a virtualized list, say) doesn't, so the
  // card spills over the content below it, or gets clipped.
  function spillsOut(host) {
    const hb = host.getBoundingClientRect().bottom;
    for (let x = host.parentElement, n = 0; x && x !== document.body && n < 10; x = x.parentElement, n++) {
      const cs = getComputedStyle(x);
      if (cs.display === 'contents' || cs.display.startsWith('inline')) continue;
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return null; // a scroll box holds it
      const r = x.getBoundingClientRect();
      if (r.height === 0) continue;
      if (hb > r.bottom + 4) return { tag: x.tagName.toLowerCase(), cls: String(x.className).slice(0, 40), clipped: cs.overflowY === 'hidden' || cs.overflowY === 'clip' };
    }
    return null;
  }

  function pageIsDark(el) {
    for (let x = el; x; x = x.parentElement) {
      const c = getComputedStyle(x).backgroundColor;
      const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c);
      if (m && (m[4] === undefined || +m[4] > 0.5)) {
        const lum = (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
        return lum < 0.45;
      }
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // For the demo: up to three paragraphs that are on screen now.
  function pickOnScreen(max = 3) {
    const prefer = document.querySelector('[data-message-author-role="assistant"], [data-message-role="assistant"], .font-claude-response, model-response');
    const scope = prefer ? [...document.querySelectorAll('[data-message-author-role="assistant"], [data-message-role="assistant"], .font-claude-response, model-response')] : [document.body];
    const cands = [];
    for (const s of scope) for (const b of s.querySelectorAll('p, li')) {
      if (b.closest('nav, header, footer, aside, [role="navigation"], form, [contenteditable="true"], doubt-stack-slot')) continue;
      if (ownText(b).length < 90) continue;
      const r = b.getClientRects()[0];
      if (!r || r.top < 40 || r.top > innerHeight - 60 || r.width < 120) continue;
      cands.push({ b, top: r.top });
    }
    cands.sort((x, y) => x.top - y.top);
    const uniq = cands.filter((c, i) => !cands.slice(0, i).some((o) => o.b.contains(c.b) || c.b.contains(o.b)));
    const picked = uniq.length <= max ? uniq : [uniq[0], uniq[Math.floor(uniq.length / 2)], uniq[uniq.length - 1]];
    const out = [];
    for (const { b } of picked) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (norm(t.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
      const t = w.nextNode();
      if (!t) continue;
      const r = document.createRange();
      const k = t.data.search(/\S/);
      r.setStart(t, Math.max(0, k)); r.setEnd(t, Math.max(0, k) + 1);
      const rect = r.getClientRects()[0];
      if (!rect) continue;
      const found = T.anchorAtPoint(rect.left + 1, rect.top + rect.height / 2);
      if (found) out.push({ found, blk: T.blockOf(found.range.startContainer) });
    }
    return out;
  }

  globalThis.DSUnit = { siteInfo, collectUnit, virtualized, spillsOut, pageIsDark, pickOnScreen, ownText };
})();
