// Shadow DOM inline Doubt card for Doubt Stack v2.
// Uses constructed CSSStyleSheets (adoptedStyleSheets) so strict host CSP
// (including style-src 'none') cannot strip card styles, and :host { all: initial !important;
// display: flow-root !important; } so host page CSS cannot break layout.
// Security invariants:
//   - Stops event propagation at the ShadowRoot boundary (zero keystroke leakage to host editors)
//   - Blocks untrusted scripted events (!e.isTrusted) on interactive controls
//   - NEVER renders tool Allow/Deny buttons or receives requestId; only shows a banner
//     directing the student to approve or deny in the extension-owned side panel.
// Defines globalThis.DSShadowCard.
(() => {
  if (globalThis.DSShadowCard) return;

  const CARD_CSS = `
.ds-fact-check { border: 1px solid #c58a21; border-left: 4px solid #c58a21; border-radius: 6px; padding: 10px; margin: 8px 0; overflow-wrap: anywhere; }
.ds-fact-check blockquote { margin: 6px 0; padding-left: 8px; border-left: 2px solid #c58a21; }
.ds-fact-check pre { white-space: pre-wrap; overflow: auto; }
.ds-fact-check button, .ds-fact-check-picker select { font: inherit; }
::highlight(doubtstack-flags) { background-color: rgba(219, 157, 44, .24); text-decoration: underline wavy #bd7500 1.5px; }

    :host {
      all: initial !important;
      display: flow-root !important;
      position: relative !important;
      z-index: 1 !important;
      max-width: 100% !important;
      margin: 10px 0 !important;
      box-sizing: border-box !important;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      font-size: 14px !important;
      line-height: 1.55 !important;
      color-scheme: light dark;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .ds-card {
      --bg: #faf8f4;
      --surface: #ffffff;
      --surface-muted: #f2eee6;
      --border: #e2dbd0;
      --border-strong: #cfc5b5;
      --ink: #1e1b18;
      --ink-muted: #655e54;
      --accent: #b86614;
      --accent-soft: rgba(184, 102, 20, 0.12);
      --accent-ink: #ffffff;
      --danger: #b53a2d;
      --danger-soft: rgba(181, 58, 45, 0.1);
      --warn-bg: #fff5e3;
      --warn-border: #e4b56a;
      --warn-ink: #6a3d08;
      --code-bg: #f1ece3;
      --shadow: 0 2px 10px rgba(24, 19, 12, 0.06);

      background: var(--bg);
      color: var(--ink);
      border: 1px solid var(--border);
      border-left: 3px solid var(--accent);
      border-radius: 10px;
      box-shadow: var(--shadow);
      overflow: hidden;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 14px;
      line-height: 1.55;
      text-align: left;
    }

    .ds-card.ds-dark {
      --bg: #1d1b18;
      --surface: #25221e;
      --surface-muted: #2d2924;
      --border: #3a352e;
      --border-strong: #514a40;
      --ink: #efeae1;
      --ink-muted: #a69d90;
      --accent: #e09341;
      --accent-soft: rgba(224, 147, 65, 0.16);
      --accent-ink: #1a140d;
      --danger: #e36a5c;
      --danger-soft: rgba(227, 106, 92, 0.16);
      --warn-bg: #322716;
      --warn-border: #7a5824;
      --warn-ink: #f4cf91;
      --code-bg: #2a2621;
      --shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    }

    .ds-card.ds-btw {
      --accent: #5e50d6;
      --accent-soft: rgba(94, 80, 214, 0.12);
      border-left-color: var(--accent);
    }

    .ds-card.ds-dark.ds-btw {
      --accent: #9f93ff;
      --accent-soft: rgba(159, 147, 255, 0.18);
      --accent-ink: #141126;
    }

    .ds-tab-strip {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 7px 10px;
      background: var(--surface-muted);
      border-bottom: 1px solid var(--border);
      overflow-x: auto;
      flex-wrap: wrap;
    }

    .ds-tab-count {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: var(--ink-muted);
      padding: 2px 6px;
      border-radius: 5px;
      background: var(--surface);
      border: 1px solid var(--border);
      white-space: nowrap;
      flex-shrink: 0;
    }

    button.ds-tab {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 240px;
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink-muted);
      font-size: 12px;
      text-align: left;
    }

    button.ds-tab[aria-selected="true"] {
      border-color: var(--accent);
      background: var(--accent-soft);
      color: var(--ink);
      font-weight: 600;
    }

    .ds-tab-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--accent);
      text-transform: uppercase;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ds-tab-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    button.ds-tab-new {
      margin-left: auto;
      font-size: 11.5px;
      padding: 4px 8px;
      border-style: dashed;
      border-color: var(--border-strong);
      color: var(--ink);
      background: transparent;
    }

    button.ds-tab-new:hover:not(:disabled) {
      border-color: var(--accent);
      color: var(--accent);
      background: var(--accent-soft);
    }

    .ds-lesson-setup { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px; margin-bottom: 8px; border: 1px solid var(--border); border-radius: 6px; }
    .ds-lesson-setup select { max-width: 180px; color: var(--ink); background: var(--surface); border: 1px solid var(--border); }

    .ds-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 12px;
      background: var(--surface-muted);
      border-bottom: 1px solid var(--border);
    }

    .ds-head-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }

    .ds-label {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--accent);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ds-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    .ds-anchor-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 12px;
      background: var(--bg);
      border-bottom: 1px solid var(--border);
    }

    .ds-anchor-left {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex: 1;
    }

    .ds-anchor-badge {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--border-strong);
      background: var(--surface-muted);
      color: var(--ink);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ds-anchor-badge[data-anchor-kind="whole-source"] {
      border-color: var(--accent);
      background: var(--accent-soft);
      color: var(--accent);
    }

    .ds-anchor-badge[data-anchor-kind="whole-answer"] {
      border-color: #2f6f9f;
      background: rgba(47, 111, 159, 0.12);
      color: #20547c;
    }

    .ds-card.ds-dark .ds-anchor-badge[data-anchor-kind="whole-answer"] {
      border-color: #6ab0e2;
      background: rgba(106, 176, 226, 0.16);
      color: #a8d4f4;
    }

    .ds-quote {
      font-size: 12px;
      color: var(--ink-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-style: italic;
    }

    .ds-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    button {
      font: inherit;
      cursor: pointer;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      padding: 4px 9px;
      font-size: 12px;
      font-weight: 500;
      line-height: 1.3;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 120ms ease, border-color 120ms ease;
    }

    button:hover:not(:disabled) {
      border-color: var(--border-strong);
      background: var(--surface-muted);
    }

    button:disabled {
      opacity: 0.55;
      cursor: default;
    }

    button.ds-primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-ink);
      font-weight: 600;
    }

    button.ds-primary:hover:not(:disabled) {
      filter: brightness(1.06);
      background: var(--accent);
    }

    button.ds-danger {
      border-color: var(--danger);
      color: var(--danger);
      background: var(--danger-soft);
    }

    button.ds-ghost {
      background: transparent;
      border-color: transparent;
      color: var(--ink-muted);
      padding: 4px 7px;
    }

    button.ds-ghost:hover:not(:disabled) {
      color: var(--ink);
      background: var(--surface);
      border-color: var(--border);
    }

    button.ds-danger-ghost {
      background: transparent;
      border-color: transparent;
      color: var(--ink-muted);
      padding: 4px 7px;
    }

    button.ds-danger-ghost:hover:not(:disabled) {
      color: var(--danger);
      background: var(--danger-soft);
      border-color: var(--danger);
    }

    button.ds-tiny {
      font-size: 11.5px;
      padding: 2px 7px;
    }

    .ds-body {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .ds-folded-bar {
      padding: 8px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: var(--bg);
      font-size: 13px;
      color: var(--ink-muted);
    }

    .ds-folded-summary {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
      flex: 1;
      color: var(--ink);
      font-weight: 500;
    }

    .ds-turn {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }

    .ds-turn:last-of-type {
      border-bottom: none;
      padding-bottom: 0;
    }

    .ds-q {
      font-weight: 600;
      font-size: 13.5px;
      color: var(--ink);
    }

    .ds-a {
      font-size: 14px;
      line-height: 1.6;
      color: var(--ink);
      user-select: text;
      cursor: text;
    }

    .ds-a p { margin: 0 0 8px 0; }
    .ds-a p:last-child { margin-bottom: 0; }
    .ds-a ul, .ds-a ol { margin: 4px 0 8px 20px; padding: 0; }
    .ds-a li { margin-bottom: 3px; }
    .ds-a code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      background: var(--code-bg);
      padding: 1px 5px;
      border-radius: 4px;
    }
    .ds-a pre {
      margin: 6px 0;
      padding: 9px 11px;
      background: var(--code-bg);
      border-radius: 6px;
      overflow-x: auto;
    }
    .ds-a pre code {
      background: none;
      padding: 0;
    }
    .ds-a a {
      color: var(--accent);
      text-decoration: underline;
    }

    .ds-meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12px;
      color: var(--ink-muted);
    }

    .ds-tool-note {
      font-size: 11.5px;
      color: var(--ink-muted);
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 2px 7px;
    }

    .ds-approval-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 11px;
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      border-radius: 7px;
      color: var(--warn-ink);
      font-size: 12.5px;
    }

    .ds-error-box {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 10px;
      background: var(--danger-soft);
      border: 1px solid var(--danger);
      border-radius: 7px;
      color: var(--danger);
      font-size: 12.5px;
    }

    .ds-composer {
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 10px;
    }

    .ds-composer:focus-within {
      border-color: var(--accent);
    }

    textarea {
      width: 100%;
      min-height: 46px;
      max-height: 180px;
      resize: vertical;
      border: none;
      outline: none;
      background: transparent;
      color: var(--ink);
      font: inherit;
      font-size: 13.5px;
      line-height: 1.45;
      padding: 0;
      margin: 0;
    }

    textarea::placeholder {
      color: var(--ink-muted);
    }

    .ds-composer-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .ds-hint {
      font-size: 11.5px;
      color: var(--ink-muted);
    }

    .ds-nested {
      margin-top: 6px;
      padding-left: 12px;
      border-left: 2px solid var(--border-strong);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .ds-nested-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
    }

    .ds-nested-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      background: var(--surface-muted);
      border-bottom: 1px solid var(--border);
    }

    .ds-nested-body {
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .ds-q-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }

    .ds-mode-tag {
      font-size: 11px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--border);
      background: var(--surface-muted);
      color: var(--ink-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ds-mode-tag[data-mode-tag="thread"] {
      border-color: var(--accent);
      color: var(--accent);
      background: var(--accent-soft);
    }

    .ds-mode-tag[data-mode-tag="btw"] {
      border-color: #5e50d6;
      color: #5e50d6;
      background: rgba(94, 80, 214, 0.12);
    }

    .ds-card.ds-dark .ds-mode-tag[data-mode-tag="btw"] {
      border-color: #9f93ff;
      color: #c5bcff;
      background: rgba(159, 147, 255, 0.18);
    }

    .ds-composer-mode-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .ds-mode-toggles {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .ds-mode-toggle {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      color: var(--ink-muted);
      cursor: pointer;
      user-select: none;
    }

    .ds-takeaway {
      font-size: 12.5px;
      color: var(--ink-muted);
      background: var(--surface-muted);
      border-left: 2px solid var(--accent);
      padding: 5px 8px;
      border-radius: 0 5px 5px 0;
    }

    .ds-answer-foot {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
    }
  `;

  const TOAST_CSS = `
    :host {
      all: initial !important;
      position: fixed !important;
      bottom: 20px !important;
      right: 20px !important;
      z-index: 2147483647 !important;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      font-size: 13px !important;
    }
    .ds-toast {
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 420px;
      padding: 10px 14px;
      background: #1e1b18;
      color: #f7f3ec;
      border: 1px solid #3c362e;
      border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
      line-height: 1.4;
    }
    .ds-toast-msg {
      flex: 1;
      min-width: 0;
    }
    button {
      font: inherit;
      cursor: pointer;
      border-radius: 6px;
      border: 1px solid #595146;
      background: #2f2a24;
      color: #f7f3ec;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    button.ds-undo {
      background: #e09341;
      border-color: #e09341;
      color: #1a140d;
    }
    button.ds-dismiss {
      background: transparent;
      border-color: transparent;
      color: #b7aea2;
      padding: 3px 6px;
    }
  `;

  let sharedSheet = null;
  let sharedToastSheet = null;
  function getStyleSheet() {
    if (sharedSheet) return sharedSheet;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CARD_CSS + (globalThis.DSReading?.css || ''));
      sharedSheet = sheet;
      return sheet;
    } catch {
      return null;
    }
  }
  function getToastStyleSheet() {
    if (sharedToastSheet) return sharedToastSheet;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(TOAST_CSS);
      sharedToastSheet = sheet;
      return sheet;
    } catch {
      return null;
    }
  }

  const STOP_EVENTS = [
    'keydown', 'keyup', 'keypress',
    'input', 'beforeinput',
    'compositionstart', 'compositionupdate', 'compositionend',
    'paste', 'copy', 'cut',
    'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick',
    'focusin', 'focusout', 'contextmenu',
  ];

  const TRUST_GATED_EVENTS = ['click', 'mousedown', 'pointerdown', 'keydown', 'keyup', 'submit'];

  function renderMarkdownInto(el, rawText, options) {
    globalThis.DSAnswer.render(el, globalThis.DSFactCheck?.cleanText(rawText) ?? rawText, options);
  }

  function labelOf(lesson, d) {
    if (!d) return '';
    if (d.status === 'held') return d.kind === 'btw' ? 'btw (held)' : 'Held';
    const byId = (id) => lesson?.doubts?.find((x) => x.id === id) || null;
    if (d.kind === 'btw') {
      if (!d.parent) return 'btw';
      const parts = [];
      const seen = new Set();
      for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(x.parent) : null) {
        seen.add(x.id);
        parts.unshift(x.kind === 'btw' && !x.parent ? 'btw' : (x.seq != null ? x.seq : 'btw'));
      }
      return parts.join('.');
    }
    const parts = [];
    const seen = new Set();
    for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(x.parent) : null) {
      seen.add(x.id);
      parts.unshift(x.seq != null ? x.seq : '?');
    }
    return parts.join('.');
  }

  function shortTitleOf(d) {
    if (d?.title) return d.title;
    let s = String(d?.turns?.[0]?.q || d?.heldQuestion || '').trim();
    s = s.replace(/^\/btw\b\s*/i, '').replace(/\[[A-Z_]+(?::[^\]]*)?\]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^[\s\-—:]+/, '').replace(/[\s\-—:.,;]+$/, '').trim();
    if (!s) s = String(d?.anchor?.label || d?.anchor?.quote || 'Untitled doubt').replace(/\s+/g, ' ').trim();
    if (s.length <= 46) return s;
    const cut = s.slice(0, 45);
    const sp = cut.lastIndexOf(' ');
    return (sp >= 18 ? cut.slice(0, sp) : cut).replace(/[\s\-—:.,;]+$/, '') + '…';
  }

  function formatToolLabel(t) {
    if (!t) return '';
    if (t.name === 'WebSearch' && t.input?.query) return `Searched: ${t.input.query}`;
    if (t.name === 'WebFetch' && t.input?.url) return `Read: ${t.input.url}`;
    return t.name || 'Tool';
  }

  function normalizeMode(m) {
    return m === 'btw' ? 'btw' : (m === 'thread' ? 'thread' : 'full');
  }

  function formatModeTag(mode) {
    if (mode === 'thread') return 'This thread';
    if (mode === 'btw') return 'btw';
    return 'Full';
  }

  function defaultModeForDoubt(d) {
    if (d?.kind === 'btw') return 'btw';
    const turns = d?.turns || [];
    if (d?.promotedAt) {
      for (let i = turns.length - 1; i >= 0; i--) {
        const t = turns[i];
        if (t?.mode && t.mode !== 'btw' && (!t.at || t.at >= d.promotedAt)) return normalizeMode(t.mode);
      }
      return 'full';
    }
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]?.mode && turns[i].mode !== 'btw') return normalizeMode(turns[i].mode);
    }
    return 'full';
  }

  function buildModeTag(mode) {
    const norm = normalizeMode(mode);
    const tag = document.createElement('span');
    tag.className = 'ds-mode-tag';
    tag.dataset.modeTag = norm;
    tag.textContent = formatModeTag(norm);
    return tag;
  }

  function buildAnchorBar(anchor, extraRightEl = null) {
    const bar = document.createElement('div');
    bar.className = 'ds-anchor-bar';
    const left = document.createElement('div');
    left.className = 'ds-anchor-left';

    if (anchor?.kind === 'whole-source' || anchor?.kind === 'whole-answer') {
      const badge = document.createElement('span');
      badge.className = 'ds-anchor-badge';
      badge.dataset.anchorKind = anchor.kind;
      badge.textContent = anchor.label || (anchor.kind === 'whole-source' ? 'Whole Source' : 'Whole answer');
      left.appendChild(badge);
    }

    const q = document.createElement('span');
    q.className = 'ds-quote';
    const qText = anchor?.quote || '';
    q.textContent = anchor?.kind === 'whole-source'
      ? qText
      : `“${qText}”`;
    q.title = qText;
    left.appendChild(q);

    bar.appendChild(left);
    if (extraRightEl) bar.appendChild(extraRightEl);
    return bar;
  }

  function createCardHost(callbacks) {
    const host = document.createElement('doubt-stack-slot');
    host.dataset.dsUi = '1';
    const root = host.attachShadow({ mode: 'open' });

    const sheet = getStyleSheet();
    if (sheet && Array.isArray(root.adoptedStyleSheets)) {
      root.adoptedStyleSheets = [sheet, globalThis.DSAnswer?.styleSheet()].filter(Boolean);
    } else {
      // Fallback only if adoptedStyleSheets is unavailable.
      const style = document.createElement('style');
      style.textContent = CARD_CSS;
      root.appendChild(style);
    }

    // Security gate: reject untrusted scripted events targeting internal controls.
    for (const evName of TRUST_GATED_EVENTS) {
      root.addEventListener(evName, (e) => {
        if (!e.isTrusted) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      }, true);
    }

    // Event containment: keep typing and mouse interactions inside the card from leaking to host page.
    for (const evName of STOP_EVENTS) {
      root.addEventListener(evName, (e) => {
        e.stopPropagation();
      });
    }

    // Alt+click inside any Tutor answer opens a nested Doubt anchored to that sentence.
    root.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
        const answerEl = e.target instanceof Element ? e.target.closest('[data-ds-answer="1"]') : null;
        if (answerEl) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    }, true);

    root.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      if (!(e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0)) return;
      const answerEl = e.target instanceof Element ? e.target.closest('[data-ds-answer="1"]') : null;
      if (!answerEl) return;
      e.preventDefault();
      e.stopPropagation();
      const parentId = answerEl.dataset.doubtId;
      const lessonId = answerEl.dataset.lessonId;
      const T = globalThis.DSText;
      const hit = T?.anchorAtPoint(e.clientX, e.clientY, { shadowRoots: [root] });
      if (!hit || !parentId || !lessonId) return;
      callbacks.onNestedCapture?.({ lessonId, parentId, anchor: hit.anchor });
    }, true);

    const card = document.createElement('div');
    card.className = 'ds-card';
    root.appendChild(card);

    let lastDark = false;
    let lastRenderKey = '';

    function saveInputs() {
      const saved = { values: new Map(), focusedKey: null, caret: null };
      const active = root.activeElement;
      for (const ta of root.querySelectorAll('textarea[data-input-key]')) {
        const key = ta.dataset.inputKey;
        saved.values.set(key, {
          value: ta.value,
          start: ta.selectionStart,
          end: ta.selectionEnd,
        });
        if (active === ta) {
          saved.focusedKey = key;
          saved.caret = { start: ta.selectionStart, end: ta.selectionEnd };
        }
      }
      return saved;
    }

    function restoreInputs(saved, focusFallbackKey = null) {
      if (!saved) return;
      for (const ta of root.querySelectorAll('textarea[data-input-key]')) {
        const key = ta.dataset.inputKey;
        const rec = saved.values.get(key);
        if (rec && ta.value !== rec.value) {
          ta.value = rec.value;
        }
        if (saved.focusedKey === key) {
          ta.focus({ preventScroll: true });
          if (typeof rec?.start === 'number' && typeof rec?.end === 'number') {
            try { ta.setSelectionRange(rec.start, rec.end); } catch {}
          }
        }
      }
      if (!saved.focusedKey && focusFallbackKey) {
        const ta = root.querySelector(`textarea[data-input-key="${focusFallbackKey}"]`);
        if (ta) {
          ta.focus({ preventScroll: true });
          const len = ta.value.length;
          try { ta.setSelectionRange(len, len); } catch {}
        }
      }
    }

    function captureDraftState() {
      const out = { draftText: undefined, caret: null, followupByDoubt: {} };
      for (const ta of root.querySelectorAll('textarea[data-input-key]')) {
        const key = ta.dataset.inputKey;
        const caret = { start: ta.selectionStart, end: ta.selectionEnd };
        if (key === 'draft') {
          out.draftText = ta.value;
          out.caret = caret;
        } else if (key.startsWith('followup:')) {
          out.followupByDoubt[key.slice('followup:'.length)] = { text: ta.value, caret };
        }
      }
      return out;
    }

    function buildDraftComposer(draft, { nested = false, lockedBtw = false } = {}) {
      const wrap = document.createElement('div');
      wrap.className = 'ds-composer';
      let isBtw = lockedBtw || draft.kind === 'btw' || draft.mode === 'btw' || /^\s*\/btw\b/i.test(draft.text || '');
      let draftMode = isBtw ? 'btw' : normalizeMode(draft.mode);

      const modeBar = document.createElement('div');
      modeBar.className = 'ds-composer-mode-bar';
      const modeTag = buildModeTag(draftMode);
      const toggles = document.createElement('div');
      toggles.className = 'ds-mode-toggles';

      const toggleLbl = document.createElement('label');
      toggleLbl.className = 'ds-mode-toggle';
      const toggleCb = document.createElement('input');
      toggleCb.type = 'checkbox';
      toggleCb.dataset.action = 'toggle-mode';
      toggleCb.checked = draftMode === 'thread';
      toggleCb.disabled = !!draft.submitting || isBtw;
      const toggleTxt = document.createElement('span');
      toggleTxt.textContent = 'Only this thread';
      toggleLbl.append(toggleCb, toggleTxt);
      if (isBtw) toggleLbl.style.display = 'none';

      const btwLbl = document.createElement('label');
      btwLbl.className = 'ds-mode-toggle';
      const btwCb = document.createElement('input');
      btwCb.type = 'checkbox';
      btwCb.dataset.action = 'toggle-btw';
      btwCb.checked = isBtw;
      btwCb.disabled = !!draft.submitting || lockedBtw;
      const btwTxt = document.createElement('span');
      btwTxt.textContent = '/btw (isolated)';
      btwLbl.append(btwCb, btwTxt);

      const syncModeUi = () => {
        modeTag.dataset.modeTag = draftMode;
        modeTag.textContent = formatModeTag(draftMode);
        toggleCb.checked = draftMode === 'thread';
        toggleCb.disabled = !!draft.submitting || isBtw;
        toggleLbl.style.display = isBtw ? 'none' : '';
        btwCb.checked = isBtw;
        ta.placeholder = isBtw
          ? 'Quick /btw — no Source or Doubt log sent (Enter to ask)'
          : (nested
            ? 'Ask a follow-up doubt about this sentence… (Enter to ask)'
            : 'What’s unclear here? (Enter to ask, Shift+Enter for newline)');
      };

      toggleCb.addEventListener('change', () => {
        draftMode = toggleCb.checked ? 'thread' : 'full';
        isBtw = false;
        syncModeUi();
        callbacks.onDraftMode?.(draft.id, draftMode, 'normal');
      });

      btwCb.addEventListener('change', () => {
        isBtw = btwCb.checked;
        draftMode = isBtw ? 'btw' : (toggleCb.checked ? 'thread' : 'full');
        syncModeUi();
        callbacks.onDraftMode?.(draft.id, draftMode, isBtw ? 'btw' : 'normal');
      });

      toggles.append(toggleLbl, btwLbl);
      modeBar.append(modeTag, toggles);

      const ta = document.createElement('textarea');
      ta.dataset.inputKey = 'draft';
      ta.value = draft.text || '';
      ta.disabled = !!draft.submitting;
      syncModeUi();
      ta.addEventListener('input', () => {
        if (!lockedBtw && /^\s*\/btw(?:\s|$)/i.test(ta.value) && !isBtw) {
          isBtw = true;
          draftMode = 'btw';
          syncModeUi();
          callbacks.onDraftMode?.(draft.id, 'btw', 'btw');
        }
        callbacks.onDraftInput?.(draft.id, ta.value, { start: ta.selectionStart, end: ta.selectionEnd });
      });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (!draft.submitting) callbacks.onDraftAsk?.(draft.id, ta.value, draftMode, isBtw ? 'btw' : 'normal');
        } else if (e.key === 'Escape') {
          e.preventDefault();
          callbacks.onDraftCancel?.(draft.id);
        }
      });

      const foot = document.createElement('div');
      foot.className = 'ds-composer-foot';

      const hint = document.createElement('span');
      hint.className = 'ds-hint';
      hint.textContent = draft.submitting ? 'Starting…' : 'Enter to ask · Esc to cancel';

      const btns = document.createElement('div');
      btns.className = 'ds-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ds-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.disabled = !!draft.submitting;
      cancelBtn.addEventListener('click', () => callbacks.onDraftCancel?.(draft.id));

      const holdBtn = document.createElement('button');
      holdBtn.type = 'button';
      holdBtn.dataset.action = 'hold-draft';
      holdBtn.textContent = 'Hold';
      holdBtn.title = 'Save as a Held doubt to send later with fresh context';
      holdBtn.disabled = !!draft.submitting;
      holdBtn.addEventListener('click', () => callbacks.onDraftHold?.(draft.id, ta.value, draftMode, isBtw ? 'btw' : 'normal'));

      const askBtn = document.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'ds-primary';
      askBtn.textContent = draft.submitting ? 'Asking…' : 'Ask';
      askBtn.disabled = !!draft.submitting;
      askBtn.addEventListener('click', () => callbacks.onDraftAsk?.(draft.id, ta.value, draftMode, isBtw ? 'btw' : 'normal'));

      btns.append(cancelBtn, holdBtn, askBtn);
      foot.append(hint, btns);
      wrap.append(modeBar, ta, foot);
      return wrap;
    }

    // The inline surface mirrors the one Lesson setup; it never gates the composer.
    // Additional setup fields (ticket 13) belong in this same container.
    function buildLessonSetup(setup, topics = []) {
      if (!setup || (setup.done && setup.factCheckDone) || setup.visible === false) return null;
      const box = document.createElement('div');
      box.className = 'ds-lesson-setup'; box.dataset.lessonSetup = setup.id;
      const heading = document.createElement('strong'); heading.textContent = 'New Lesson';
      const label = document.createElement('label'); label.textContent = 'Topic ';
      const picker = document.createElement('select'); picker.setAttribute('aria-label', 'New Lesson Topic');
      picker.append(new Option('No Topic', ''));
      for (const topic of topics) picker.append(new Option(topic.name, topic.id));
      picker.value = setup.topicId || '';
      picker.addEventListener('change', () => callbacks.onChooseTopic?.(setup.id, picker.value || null));
      label.append(picker);
      const create = document.createElement('button'); create.type = 'button'; create.textContent = 'Create Topic…';
      create.addEventListener('click', () => callbacks.onOpenPanel?.());
      const skip = document.createElement('button'); skip.type = 'button'; skip.textContent = 'Skip';
      skip.addEventListener('click', () => callbacks.onSkipLessonSetup?.(setup.id));
      const hint = document.createElement('span'); hint.className = 'ds-hint';
      hint.textContent = setup.pending ? 'Matching a Topic… You can ask now.' : 'You can change this later.';
      box.append(heading);
      if (!setup.done) box.append(label, create);
      if (!setup.factCheckDone) box.append(globalThis.DSFactCheck.levelPicker(setup.factCheckLevel, level => callbacks.onChooseSetupFactCheck?.(setup.id, level)));
      box.append(skip, hint);
      return box;
    }

    function renderDraftCard(draft, { dark = false, autoFocus = false, lessonSetup = null, topics = [] } = {}) {
      const saved = saveInputs();
      lastDark = !!dark;
      const isBtw = draft.kind === 'btw' || draft.mode === 'btw';
      card.className = [
        'ds-card',
        dark ? 'ds-dark' : '',
        isBtw ? 'ds-btw' : '',
      ].filter(Boolean).join(' ');
      card.dataset.cardKind = 'draft';
      card.dataset.draftId = draft.id;
      card.textContent = '';

      const head = document.createElement('div');
      head.className = 'ds-head';

      const left = document.createElement('div');
      left.className = 'ds-head-left';

      const lbl = document.createElement('span');
      lbl.className = 'ds-label';
      lbl.textContent = isBtw ? 'New /btw' : 'New doubt';
      left.appendChild(lbl);

      const actions = document.createElement('div');
      actions.className = 'ds-actions';

      const moveBtn = document.createElement('button');
      moveBtn.type = 'button';
      moveBtn.className = 'ds-ghost';
      moveBtn.dataset.action = 'move-to-panel';
      moveBtn.textContent = 'Move to panel';
      moveBtn.addEventListener('click', () => {
        const snap = captureDraftState();
        callbacks.onMoveDraftToPanel?.({
          draftId: draft.id,
          draftText: snap.draftText ?? draft.text ?? '',
          caret: snap.caret,
        });
      });

      actions.appendChild(moveBtn);
      head.append(left, actions);

      const anchorBar = buildAnchorBar(draft.anchor);

      const body = document.createElement('div');
      body.className = 'ds-body';
      const setupCard = buildLessonSetup(lessonSetup, topics);
      if (setupCard) body.append(setupCard);
      body.appendChild(buildDraftComposer(draft));

      card.append(head, anchorBar, body);
      const isNewDraft = lastRenderKey !== `draft:${draft.id}`;
      lastRenderKey = `draft:${draft.id}`;
      restoreInputs(saved, (autoFocus || isNewDraft) ? 'draft' : null);
    }

    function renderTurnsAndFooter(container, lesson, d, ctx) {
      const approvalNotices = ctx.approvalNotices || {};
      const followupDrafts = ctx.followupDrafts || {};
      const nestedDraft = ctx.draft && ctx.draft.parentId === d.id ? ctx.draft : null;
      const busy = (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming');
      const isBtw = d.kind === 'btw';

      for (const turn of d.turns || []) {
        const tEl = document.createElement('div');
        tEl.className = 'ds-turn';
        tEl.dataset.turnId = turn.id;

        const qRow = document.createElement('div');
        qRow.className = 'ds-q-row';
        const qEl = document.createElement('div');
        qEl.className = 'ds-q';
        qEl.textContent = turn.q;
        qRow.append(qEl, buildModeTag(turn.mode));
        tEl.appendChild(qRow);

        const aEl = document.createElement('div');
        aEl.className = 'ds-a';
        aEl.dataset.dsAnswer = '1';
        aEl.dataset.lessonId = lesson.id;
        aEl.dataset.doubtId = d.id;
        aEl.dataset.turnId = turn.id;
        if (turn.a) {
          renderMarkdownInto(aEl, turn.a, { final: !['pending', 'streaming'].includes(turn.st) });
        }
        globalThis.DSFactCheck?.renderClaims(tEl, turn, lesson, (quoteHash) => callbacks.onDismissFlag?.(lesson.id, quoteHash));
        tEl.appendChild(aEl);

        if (turn.takeaway) {
          const tk = document.createElement('div');
          tk.className = 'ds-takeaway';
          tk.dataset.takeaway = '1';
          const strong = document.createElement('strong');
          strong.textContent = 'Takeaway: ';
          tk.append(strong, document.createTextNode(turn.takeaway));
          tEl.appendChild(tk);
        }

        if (Array.isArray(turn.tools) && turn.tools.length) {
          const meta = document.createElement('div');
          meta.className = 'ds-meta-row';
          for (const tool of turn.tools) {
            const chip = document.createElement('span');
            chip.className = 'ds-tool-note';
            chip.textContent = formatToolLabel(tool);
            meta.appendChild(chip);
          }
          tEl.appendChild(meta);
        }

        if (turn.st === 'pending' || turn.st === 'streaming') {
          const row = document.createElement('div');
          row.className = 'ds-meta-row';
          const status = document.createElement('span');
          status.textContent = approvalNotices[d.id]
            ? 'Waiting for approval…'
            : (turn.a ? 'Writing answer…' : (turn.st === 'streaming' ? 'Thinking…' : 'Starting…'));
          const stopBtn = document.createElement('button');
          stopBtn.type = 'button';
          stopBtn.className = 'ds-danger';
          stopBtn.textContent = 'Stop';
          stopBtn.addEventListener('click', () => callbacks.onStopTurn?.(lesson.id, d.id));
          row.append(status, stopBtn);
          tEl.appendChild(row);
        }

        if ((turn.st === 'done' || turn.st === 'stopped') && turn.a) {
          const ansFoot = document.createElement('div');
          ansFoot.className = 'ds-answer-foot';
          const wholeBtn = document.createElement('button');
          wholeBtn.type = 'button';
          wholeBtn.className = 'ds-ghost ds-tiny';
          wholeBtn.dataset.action = 'ask-whole-answer';
          wholeBtn.textContent = 'Ask about this whole answer';
          wholeBtn.addEventListener('click', () => {
            const fullText = String(turn.a || '').trim();
            const excerpt = fullText.replace(/\s+/g, ' ').slice(0, 120) || 'Whole Tutor answer';
            callbacks.onNestedCapture?.({
              lessonId: lesson.id,
              parentId: d.id,
              anchor: {
                kind: 'whole-answer',
                quote: excerpt,
                paragraph: fullText,
                label: `Whole Tutor answer (Doubt ${labelOf(lesson, d)})`,
                answerId: turn.id,
              },
            });
          });
          const checkBtn = document.createElement('button');
          checkBtn.type = 'button'; checkBtn.className = 'ds-ghost ds-tiny';
          checkBtn.dataset.action = 'check-whole-answer'; checkBtn.textContent = 'Check this whole answer';
          checkBtn.addEventListener('click', () => callbacks.onCheckWhole?.({ lessonId: lesson.id, parentId: d.id, anchor: { kind: 'whole-answer', quote: String(turn.a).slice(0, 120), paragraph: turn.a, answerId: turn.id, turnId: turn.id, label: `Whole Tutor answer (Doubt ${labelOf(lesson, d)})` } }));
          ansFoot.appendChild(checkBtn);
          ansFoot.appendChild(wholeBtn);
          tEl.appendChild(ansFoot);
        }

        if (turn.st === 'error' || turn.st === 'interrupted') {
          const errBox = document.createElement('div');
          errBox.className = 'ds-error-box';
          const msg = document.createElement('span');
          msg.textContent = turn.err || (turn.st === 'interrupted' ? 'This turn was interrupted before finishing.' : 'Could not finish this answer.');
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.textContent = 'Retry';
          retryBtn.addEventListener('click', () => callbacks.onRetryTurn?.(lesson.id, d.id, turn.id));
          errBox.append(msg, retryBtn);
          tEl.appendChild(errBox);
        }

        container.appendChild(tEl);
      }

      globalThis.DSHandOff?.renderDoubt(container, lesson, d);
      const origin = globalThis.DSHandOff?.originLink(lesson);
      if (origin) container.append(origin);

      // SECURITY: Inline card NEVER renders Allow/Deny buttons or receives requestId!
      // It only displays a banner directing the student to the extension-owned side panel.
      const notice = approvalNotices[d.id];
      if (notice) {
        const banner = document.createElement('div');
        banner.className = 'ds-approval-banner';
        banner.dataset.approvalBanner = '1';
        const txt = document.createElement('span');
        txt.textContent = notice.url
          ? `Approval needed in the side panel to read ${notice.url}`
          : `Approval needed in the side panel for ${notice.tool || 'a tool'}.`;
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ds-primary';
        openBtn.dataset.action = 'open-panel-for-approval';
        openBtn.textContent = 'Open side panel';
        openBtn.addEventListener('click', () => callbacks.onOpenPanel?.(lesson.id, d.id));
        banner.append(txt, openBtn);
        container.appendChild(banner);
      }

      // Nested Doubts (children of d, excluding deleted and held)
      const kids = (lesson.doubts || []).filter((x) => x.parent === d.id && x.status !== 'deleted' && x.status !== 'held');
      if (kids.length || nestedDraft) {
        const nestedWrap = document.createElement('div');
        nestedWrap.className = 'ds-nested';

        for (const kid of kids) {
          const kidCard = document.createElement('div');
          kidCard.className = 'ds-nested-card';
          kidCard.dataset.doubtId = kid.id;

          const kh = document.createElement('div');
          kh.className = 'ds-nested-head';
          const khLeft = document.createElement('div');
          khLeft.className = 'ds-head-left';
          const klbl = document.createElement('span');
          klbl.className = 'ds-label';
          klbl.textContent = kid.kind === 'btw' ? 'btw' : `Doubt ${labelOf(lesson, kid)}`;
          const kTitle = document.createElement('span');
          kTitle.className = 'ds-title';
          kTitle.dataset.doubtTitle = '1';
          kTitle.textContent = shortTitleOf(kid);
          khLeft.append(klbl, kTitle);

          const khActions = document.createElement('div');
          khActions.className = 'ds-actions';
          const delKidBtn = document.createElement('button');
          delKidBtn.type = 'button';
          delKidBtn.className = 'ds-danger-ghost ds-tiny';
          delKidBtn.dataset.action = 'delete-doubt';
          delKidBtn.dataset.doubtId = kid.id;
          delKidBtn.textContent = 'Delete';
          delKidBtn.addEventListener('click', () => callbacks.onDeleteDoubt?.(lesson.id, kid.id));
          khActions.appendChild(delKidBtn);

          kh.append(khLeft, khActions);

          const kAnchor = buildAnchorBar(kid.anchor);
          const kb = document.createElement('div');
          kb.className = 'ds-nested-body';
          renderTurnsAndFooter(kb, lesson, kid, ctx);
          kidCard.append(kh, kAnchor, kb);
          globalThis.DSReading?.decorate(kidCard, lesson, kid, {
            open: ctx.openMap?.[kid.id] !== false,
            fold: (id, open, manual) => callbacks.onToggleOpen?.(lesson.id, id, open, manual),
          });
          nestedWrap.appendChild(kidCard);
        }

        if (nestedDraft) {
          const draftCard = document.createElement('div');
          draftCard.className = 'ds-nested-card';
          const dh = document.createElement('div');
          dh.className = 'ds-nested-head';
          const dhLeft = document.createElement('div');
          dhLeft.className = 'ds-head-left';
          const dlbl = document.createElement('span');
          dlbl.className = 'ds-label';
          dlbl.textContent = isBtw ? 'Nested /btw' : 'Nested doubt';
          dhLeft.appendChild(dlbl);
          dh.appendChild(dhLeft);
          const dAnchor = buildAnchorBar(nestedDraft.anchor);
          const db = document.createElement('div');
          db.className = 'ds-nested-body';
          db.appendChild(buildDraftComposer(nestedDraft, { nested: true, lockedBtw: isBtw }));
          draftCard.append(dh, dAnchor, db);
          nestedWrap.appendChild(draftCard);
        }

        container.appendChild(nestedWrap);
      }

      // Follow-up composer
      if (!busy) {
        const fWrap = document.createElement('div');
        fWrap.className = 'ds-composer';
        let fMode = isBtw ? 'btw' : normalizeMode(followupDrafts[d.id]?.mode || defaultModeForDoubt(d));

        const fModeBar = document.createElement('div');
        fModeBar.className = 'ds-composer-mode-bar';
        const fModeTag = buildModeTag(fMode);
        fModeBar.appendChild(fModeTag);

        if (isBtw) {
          const btwNote = document.createElement('span');
          btwNote.className = 'ds-hint';
          btwNote.textContent = 'Isolated /btw — click Keep to switch Follow-ups to Full context';
          fModeBar.appendChild(btwNote);
        } else {
          const fToggleLbl = document.createElement('label');
          fToggleLbl.className = 'ds-mode-toggle';
          const fToggleCb = document.createElement('input');
          fToggleCb.type = 'checkbox';
          fToggleCb.dataset.action = 'toggle-mode';
          fToggleCb.checked = fMode === 'thread';
          fToggleCb.addEventListener('change', () => {
            fMode = fToggleCb.checked ? 'thread' : 'full';
            fModeTag.dataset.modeTag = fMode;
            fModeTag.textContent = formatModeTag(fMode);
            callbacks.onFollowupMode?.(lesson.id, d.id, fMode);
          });
          const fToggleTxt = document.createElement('span');
          fToggleTxt.textContent = 'Only this thread';
          fToggleLbl.append(fToggleCb, fToggleTxt);
          fModeBar.appendChild(fToggleLbl);
        }

        const fTa = document.createElement('textarea');
        fTa.dataset.inputKey = `followup:${d.id}`;
        fTa.placeholder = isBtw
          ? 'Ask a follow-up in /btw…'
          : 'Ask a follow-up… (or Alt+click any sentence in the answer)';
        fTa.value = followupDrafts[d.id]?.text || '';
        fTa.addEventListener('input', () => {
          callbacks.onFollowupInput?.(lesson.id, d.id, fTa.value, { start: fTa.selectionStart, end: fTa.selectionEnd });
        });
        fTa.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            const qText = fTa.value.trim();
            if (qText) callbacks.onAskFollowup?.(lesson.id, d.id, qText, fMode);
          }
        });

        const fFoot = document.createElement('div');
        fFoot.className = 'ds-composer-foot';
        const fHint = document.createElement('span');
        fHint.className = 'ds-hint';
        fHint.textContent = 'Alt+click an answer sentence for a nested doubt';
        const fBtn = document.createElement('button');
        fBtn.type = 'button';
        fBtn.className = 'ds-primary';
        fBtn.textContent = 'Ask follow-up';
        fBtn.addEventListener('click', () => {
          const qText = fTa.value.trim();
          if (qText) callbacks.onAskFollowup?.(lesson.id, d.id, qText, fMode);
        });
        fFoot.append(fHint, fBtn);
        fWrap.append(fModeBar, fTa, fFoot);
        container.appendChild(fWrap);
      }
    }

    function renderGroupCard(lesson, groupDoubts, ctx = {}) {
      const saved = saveInputs();
      lastDark = !!ctx.dark;
      const groupDraft = ctx.groupDraft || null;
      const showTabs = groupDoubts.length > 1 || (groupDoubts.length >= 1 && !!groupDraft);
      const activeKey = ctx.activeTabId
        || (groupDraft ? '__draft__' : groupDoubts[0]?.id);
      const showingDraft = !!(groupDraft && activeKey === '__draft__');
      const activeDoubt = showingDraft
        ? null
        : (groupDoubts.find((d) => d.id === activeKey) || groupDoubts[0]);
      const refDoubt = activeDoubt || groupDoubts[0];
      const isBtw = showingDraft
        ? (groupDraft.kind === 'btw' || groupDraft.mode === 'btw')
        : (activeDoubt?.kind === 'btw');

      card.className = [
        'ds-card',
        ctx.dark ? 'ds-dark' : '',
        isBtw ? 'ds-btw' : '',
      ].filter(Boolean).join(' ');
      card.dataset.cardKind = showingDraft ? 'draft' : 'doubt';
      if (activeDoubt) card.dataset.doubtId = activeDoubt.id;
      else delete card.dataset.doubtId;
      if (ctx.groupKey) card.dataset.groupKey = ctx.groupKey;
      card.textContent = '';

      // Multi-Doubt tab strip (shown when >= 2 Doubts share this passage, or when adding a new doubt on this line)
      if (showTabs) {
        const strip = document.createElement('div');
        strip.className = 'ds-tab-strip';
        strip.setAttribute('role', 'tablist');

        const countEl = document.createElement('span');
        countEl.className = 'ds-tab-count';
        countEl.dataset.tabCount = String(groupDoubts.length);
        countEl.textContent = `${groupDoubts.length} ${groupDoubts.length === 1 ? 'doubt' : 'doubts'}`;
        strip.appendChild(countEl);

        for (const d of groupDoubts) {
          const tabBtn = document.createElement('button');
          tabBtn.type = 'button';
          tabBtn.className = 'ds-tab';
          tabBtn.setAttribute('role', 'tab');
          tabBtn.dataset.tabDoubtId = d.id;
          tabBtn.setAttribute('aria-selected', String(!showingDraft && activeDoubt?.id === d.id));

          const tLbl = document.createElement('span');
          tLbl.className = 'ds-tab-label';
          tLbl.textContent = d.kind === 'btw' ? 'btw' : labelOf(lesson, d);
          const tTitle = document.createElement('span');
          tTitle.className = 'ds-tab-title';
          tTitle.dataset.doubtTitle = '1';
          tTitle.textContent = shortTitleOf(d);
          tabBtn.title = `${tLbl.textContent}: ${tTitle.textContent}`;
          tabBtn.append(tLbl, tTitle);
          tabBtn.addEventListener('click', () => {
            callbacks.onSelectGroupTab?.(lesson.id, ctx.groupKey, d.id);
          });
          strip.appendChild(tabBtn);
        }

        if (groupDraft) {
          const draftTab = document.createElement('button');
          draftTab.type = 'button';
          draftTab.className = 'ds-tab';
          draftTab.setAttribute('role', 'tab');
          draftTab.dataset.tabDoubtId = '__draft__';
          draftTab.setAttribute('aria-selected', String(showingDraft));
          const dLbl = document.createElement('span');
          dLbl.className = 'ds-tab-label';
          dLbl.textContent = 'New';
          const dTitle = document.createElement('span');
          dTitle.className = 'ds-tab-title';
          dTitle.textContent = 'New doubt';
          draftTab.append(dLbl, dTitle);
          draftTab.addEventListener('click', () => {
            callbacks.onSelectGroupTab?.(lesson.id, ctx.groupKey, '__draft__');
          });
          strip.appendChild(draftTab);
        }

        if (!groupDraft && refDoubt) {
          const newOnLineBtn = document.createElement('button');
          newOnLineBtn.type = 'button';
          newOnLineBtn.className = 'ds-tab-new';
          newOnLineBtn.dataset.action = 'new-doubt-on-line';
          newOnLineBtn.textContent = '+ New doubt on this line';
          newOnLineBtn.addEventListener('click', () => {
            callbacks.onNewDoubtOnLine?.(lesson.id, refDoubt.id, ctx.groupKey);
          });
          strip.appendChild(newOnLineBtn);
        }

        card.appendChild(strip);
      }

      if (showingDraft) {
        const head = document.createElement('div');
        head.className = 'ds-head';
        const left = document.createElement('div');
        left.className = 'ds-head-left';
        const lbl = document.createElement('span');
        lbl.className = 'ds-label';
        lbl.textContent = isBtw ? 'New /btw' : 'New doubt';
        left.appendChild(lbl);

        const actions = document.createElement('div');
        actions.className = 'ds-actions';
        const moveBtn = document.createElement('button');
        moveBtn.type = 'button';
        moveBtn.className = 'ds-ghost';
        moveBtn.dataset.action = 'move-to-panel';
        moveBtn.textContent = 'Move to panel';
        moveBtn.addEventListener('click', () => {
          const snap = captureDraftState();
          callbacks.onMoveDraftToPanel?.({
            draftId: groupDraft.id,
            draftText: snap.draftText ?? groupDraft.text ?? '',
            caret: snap.caret,
          });
        });
        actions.appendChild(moveBtn);
        head.append(left, actions);

        const anchorBar = buildAnchorBar(groupDraft.anchor);
        const body = document.createElement('div');
        body.className = 'ds-body';
        const setupCard = buildLessonSetup(ctx.lessonSetup, ctx.topics);
        if (setupCard) body.append(setupCard);
        body.appendChild(buildDraftComposer(groupDraft));
        card.append(head, anchorBar, body);

        const nextKey = `group:${ctx.groupKey}:draft:${groupDraft.id}`;
        const isNew = lastRenderKey !== nextKey;
        lastRenderKey = nextKey;
        restoreInputs(saved, isNew ? 'draft' : null);
        return;
      }

      const rootDoubt = activeDoubt;
      if (!rootDoubt) return;
      const isOpen = ctx.openMap ? (ctx.openMap[rootDoubt.id] !== false) : (ctx.open !== false);

      const head = document.createElement('div');
      head.className = 'ds-head';

      const left = document.createElement('div');
      left.className = 'ds-head-left';

      const lbl = document.createElement('span');
      lbl.className = 'ds-label';
      lbl.textContent = rootDoubt.kind === 'btw' ? 'btw' : `Doubt ${labelOf(lesson, rootDoubt)}`;

      const titleEl = document.createElement('span');
      titleEl.className = 'ds-title';
      titleEl.dataset.doubtTitle = '1';
      titleEl.textContent = shortTitleOf(rootDoubt);
      titleEl.title = titleEl.textContent;

      left.append(lbl, titleEl);

      const actions = document.createElement('div');
      actions.className = 'ds-actions';

      const moveBtn = document.createElement('button');
      moveBtn.type = 'button';
      moveBtn.className = 'ds-ghost';
      moveBtn.dataset.action = 'move-to-panel';
      moveBtn.textContent = 'Move to panel';
      moveBtn.addEventListener('click', () => {
        const snap = captureDraftState();
        const fRec = snap.followupByDoubt[rootDoubt.id];
        callbacks.onMoveDoubtToPanel?.({
          lessonId: lesson.id,
          doubtId: rootDoubt.id,
          draftText: snap.draftText,
          caret: snap.caret,
          followupText: fRec?.text,
          followupCaret: fRec?.caret,
        });
      });

      if (rootDoubt.kind === 'btw') {
        const keepBtn = document.createElement('button');
        keepBtn.type = 'button';
        keepBtn.className = 'ds-primary';
        keepBtn.dataset.action = 'keep-btw';
        keepBtn.textContent = 'Keep';
        keepBtn.title = 'Promote this /btw into an ordinary Doubt in the Doubt log';
        keepBtn.addEventListener('click', () => callbacks.onKeepBtw?.(lesson.id, rootDoubt.id));

        const gotItBtn = document.createElement('button');
        gotItBtn.type = 'button';
        gotItBtn.dataset.action = 'close-btw';
        gotItBtn.textContent = 'Got it';
        gotItBtn.title = 'Close and remove this /btw (with Undo)';
        gotItBtn.addEventListener('click', () => callbacks.onCloseBtw?.(lesson.id, rootDoubt.id));

        const xBtn = document.createElement('button');
        xBtn.type = 'button';
        xBtn.className = 'ds-ghost';
        xBtn.dataset.action = 'close-btw';
        xBtn.setAttribute('aria-label', 'Close /btw');
        xBtn.textContent = '×';
        xBtn.addEventListener('click', () => callbacks.onCloseBtw?.(lesson.id, rootDoubt.id));

        actions.append(moveBtn, keepBtn, gotItBtn, xBtn);
      } else {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ds-danger-ghost';
        delBtn.dataset.action = 'delete-doubt';
        delBtn.dataset.doubtId = rootDoubt.id;
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => callbacks.onDeleteDoubt?.(lesson.id, rootDoubt.id));

        const foldBtn = document.createElement('button');
        foldBtn.type = 'button';
        foldBtn.dataset.action = 'toggle-fold';
        foldBtn.textContent = isOpen ? 'Got it' : 'Open';
        foldBtn.addEventListener('click', () => {
          callbacks.onToggleOpen?.(lesson.id, rootDoubt.id, !isOpen, true);
        });

        actions.append(moveBtn, delBtn, foldBtn);
      }

      head.append(left, actions);
      card.appendChild(head);

      // Anchor subline (with "+ New doubt on this line" when single Doubt is shown)
      let extraRight = null;
      if (!showTabs && rootDoubt.kind !== 'btw') {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'ds-tab-new ds-tiny';
        addBtn.dataset.action = 'new-doubt-on-line';
        addBtn.textContent = '+ New doubt on this line';
        addBtn.addEventListener('click', () => {
          callbacks.onNewDoubtOnLine?.(lesson.id, rootDoubt.id, ctx.groupKey);
        });
        extraRight = addBtn;
      }
      card.appendChild(buildAnchorBar(rootDoubt.anchor, extraRight));
      globalThis.DSReading?.decorate(card, lesson, rootDoubt, { open: isOpen });

      if (!isOpen && rootDoubt.kind !== 'btw') {
        const bar = document.createElement('div');
        bar.className = 'ds-folded-bar';
        const sum = document.createElement('span');
        sum.className = 'ds-folded-summary';
        sum.dataset.doubtTitle = '1';
        sum.textContent = shortTitleOf(rootDoubt);
        bar.append(sum, buildModeTag(defaultModeForDoubt(rootDoubt)));
        card.appendChild(bar);
        lastRenderKey = `doubt:${rootDoubt.id}:closed`;
        return;
      }

      const body = document.createElement('div');
      body.className = 'ds-body';
      renderTurnsAndFooter(body, lesson, rootDoubt, ctx);
      card.appendChild(body);
      // Keep the root end mark after all nested answers and the Follow-up field.
      card.querySelector(':scope > [data-endmark]')?.remove();
      globalThis.DSReading?.decorate(card, lesson, rootDoubt, { open: isOpen });

      const hasNestedDraft = !!(ctx.draft && ctx.draft.parentId);
      const nextKey = hasNestedDraft ? `doubt:${rootDoubt.id}:nested:${ctx.draft.id}` : `doubt:${rootDoubt.id}:open`;
      const focusKey = (hasNestedDraft && lastRenderKey !== nextKey) ? 'draft' : null;
      lastRenderKey = nextKey;
      restoreInputs(saved, focusKey);
    }

    function renderDoubtCard(lesson, rootDoubt, ctx = {}) {
      return renderGroupCard(lesson, [rootDoubt], {
        ...ctx,
        activeTabId: rootDoubt.id,
        openMap: { [rootDoubt.id]: ctx.open !== false },
      });
    }

    function updateTurnText(doubtId, turnId, text) {
      const aEl = root.querySelector(`[data-ds-answer="1"][data-doubt-id="${doubtId}"][data-turn-id="${turnId}"]`);
      if (!aEl) return false;
      renderMarkdownInto(aEl, text);
      return true;
    }

    function getSelectionCapture() {
      let sel = null;
      try { sel = typeof root.getSelection === 'function' ? root.getSelection() : document.getSelection(); } catch {}
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
      const r = sel.getRangeAt(0);
      const startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
      const answerEl = startEl?.closest?.('[data-ds-answer="1"]');
      if (!answerEl) return null;
      const hit = globalThis.DSText?.anchorFromSelection(sel);
      if (!hit) return null;
      return {
        lessonId: answerEl.dataset.lessonId,
        parentId: answerEl.dataset.doubtId,
        anchor: hit.anchor,
      };
    }

    return {
      host,
      root,
      renderDraftCard,
      renderDoubtCard,
      renderGroupCard,
      updateTurnText,
      saveInputs,
      restoreInputs,
      captureDraftState,
      getSelectionCapture,
      isDark: () => lastDark,
    };
  }

  function createToastHost(callbacks) {
    const host = document.createElement('doubt-stack-toast');
    host.dataset.dsUi = '1';
    const root = host.attachShadow({ mode: 'open' });
    const sheet = getToastStyleSheet();
    if (sheet && Array.isArray(root.adoptedStyleSheets)) {
      root.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement('style');
      style.textContent = TOAST_CSS;
      root.appendChild(style);
    }

    for (const evName of TRUST_GATED_EVENTS) {
      root.addEventListener(evName, (e) => {
        if (!e.isTrusted) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      }, true);
    }
    for (const evName of STOP_EVENTS) {
      root.addEventListener(evName, (e) => e.stopPropagation());
    }

    const wrap = document.createElement('div');
    wrap.className = 'ds-toast';
    wrap.dataset.undoToast = '1';
    root.appendChild(wrap);

    function render(toast) {
      wrap.textContent = '';
      if (!toast) return;
      const msg = document.createElement('span');
      msg.className = 'ds-toast-msg';
      const nestedCount = Math.max(0, Number(toast.count || 1) - 1);
      const verb = toast.isBtwClose ? 'Closed' : 'Deleted';
      const who = toast.label === 'btw' ? '/btw' : `Doubt ${toast.label}`;
      const suffix = nestedCount > 0 ? ` (+${nestedCount} nested)` : '';
      msg.textContent = `${verb} ${who} “${toast.title || ''}”${suffix}`;

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'ds-undo';
      undoBtn.dataset.action = 'undo-delete';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', () => callbacks.onUndo?.(toast.lessonId, toast.id));

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'ds-dismiss';
      dismissBtn.dataset.action = 'dismiss-undo';
      dismissBtn.setAttribute('aria-label', 'Dismiss');
      dismissBtn.textContent = '×';
      dismissBtn.addEventListener('click', () => callbacks.onDismiss?.(toast.lessonId, toast.id));

      wrap.append(msg, undoBtn, dismissBtn);
    }

    return { host, root, render };
  }

  globalThis.DSShadowCard = { createCardHost, createToastHost, shortTitleOf, labelOf, CARD_CSS };
})();
