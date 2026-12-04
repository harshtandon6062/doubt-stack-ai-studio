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

    .ds-quote {
      font-size: 12.5px;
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

    .ds-composer-mode-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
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
  `;

  let sharedSheet = null;
  function getStyleSheet() {
    if (sharedSheet) return sharedSheet;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CARD_CSS);
      sharedSheet = sheet;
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

  function renderMarkdownInto(el, rawText) {
    el.textContent = '';
    const text = String(rawText || '');
    if (!text) return;
    try {
      if (globalThis.marked && globalThis.DOMPurify) {
        const html = globalThis.marked.parse(text, { breaks: true, gfm: true });
        const frag = globalThis.DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
        for (const a of frag.querySelectorAll('a')) {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
        }
        el.appendChild(frag);
        return;
      }
    } catch {
      // Fallback for strict Trusted Types / CSP environments where HTML parsing throws.
    }
    const parts = text.split(/\n{2,}/);
    for (const pText of parts) {
      const p = document.createElement('p');
      p.textContent = pText;
      el.appendChild(p);
    }
  }

  function labelOf(lesson, d) {
    const parts = [];
    const seen = new Set();
    const byId = (id) => lesson?.doubts?.find((x) => x.id === id) || null;
    for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(x.parent) : null) {
      seen.add(x.id);
      parts.unshift(x.seq);
    }
    return parts.join('.');
  }

  function formatToolLabel(t) {
    if (!t) return '';
    if (t.name === 'WebSearch' && t.input?.query) return `Searched: ${t.input.query}`;
    if (t.name === 'WebFetch' && t.input?.url) return `Read: ${t.input.url}`;
    return t.name || 'Tool';
  }

  function normalizeMode(m) {
    return m === 'thread' ? 'thread' : (m === 'btw' ? 'btw' : 'full');
  }

  function formatModeTag(mode) {
    if (mode === 'thread') return 'This thread';
    if (mode === 'btw') return 'btw';
    return 'Full';
  }

  function defaultModeForDoubt(d) {
    const turns = d?.turns || [];
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]?.mode) return normalizeMode(turns[i].mode);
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

  function createCardHost(callbacks) {
    const host = document.createElement('doubt-stack-slot');
    host.dataset.dsUi = '1';
    const root = host.attachShadow({ mode: 'open' });

    const sheet = getStyleSheet();
    if (sheet && Array.isArray(root.adoptedStyleSheets)) {
      root.adoptedStyleSheets = [sheet];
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

    function buildDraftComposer(draft, { nested = false } = {}) {
      const wrap = document.createElement('div');
      wrap.className = 'ds-composer';
      let draftMode = normalizeMode(draft.mode);

      const modeBar = document.createElement('div');
      modeBar.className = 'ds-composer-mode-bar';
      const modeTag = buildModeTag(draftMode);
      const toggleLbl = document.createElement('label');
      toggleLbl.className = 'ds-mode-toggle';
      const toggleCb = document.createElement('input');
      toggleCb.type = 'checkbox';
      toggleCb.dataset.action = 'toggle-mode';
      toggleCb.checked = draftMode === 'thread';
      toggleCb.disabled = !!draft.submitting;
      toggleCb.addEventListener('change', () => {
        draftMode = toggleCb.checked ? 'thread' : 'full';
        modeTag.dataset.modeTag = draftMode;
        modeTag.textContent = formatModeTag(draftMode);
        callbacks.onDraftMode?.(draft.id, draftMode);
      });
      const toggleTxt = document.createElement('span');
      toggleTxt.textContent = 'Only this thread';
      toggleLbl.append(toggleCb, toggleTxt);
      modeBar.append(modeTag, toggleLbl);

      const ta = document.createElement('textarea');
      ta.dataset.inputKey = 'draft';
      ta.placeholder = nested
        ? 'Ask a follow-up doubt about this sentence… (Enter to ask)'
        : 'What’s unclear here? (Enter to ask, Shift+Enter for newline)';
      ta.value = draft.text || '';
      ta.disabled = !!draft.submitting;
      ta.addEventListener('input', () => {
        callbacks.onDraftInput?.(draft.id, ta.value, { start: ta.selectionStart, end: ta.selectionEnd });
      });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (!draft.submitting) callbacks.onDraftAsk?.(draft.id, ta.value, draftMode);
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

      const askBtn = document.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'ds-primary';
      askBtn.textContent = draft.submitting ? 'Asking…' : 'Ask';
      askBtn.disabled = !!draft.submitting;
      askBtn.addEventListener('click', () => callbacks.onDraftAsk?.(draft.id, ta.value, draftMode));

      btns.append(cancelBtn, askBtn);
      foot.append(hint, btns);
      wrap.append(modeBar, ta, foot);
      return wrap;
    }

    function renderDraftCard(draft, { dark = false, autoFocus = false } = {}) {
      const saved = saveInputs();
      lastDark = !!dark;
      card.className = dark ? 'ds-card ds-dark' : 'ds-card';
      card.dataset.cardKind = 'draft';
      card.dataset.draftId = draft.id;
      card.textContent = '';

      const head = document.createElement('div');
      head.className = 'ds-head';

      const left = document.createElement('div');
      left.className = 'ds-head-left';

      const lbl = document.createElement('span');
      lbl.className = 'ds-label';
      lbl.textContent = 'New doubt';

      const q = document.createElement('span');
      q.className = 'ds-quote';
      q.textContent = `“${draft.anchor?.quote || ''}”`;
      q.title = draft.anchor?.quote || '';

      left.append(lbl, q);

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

      const body = document.createElement('div');
      body.className = 'ds-body';
      body.appendChild(buildDraftComposer(draft));

      card.append(head, body);
      const isNewDraft = lastRenderKey !== `draft:${draft.id}`;
      lastRenderKey = `draft:${draft.id}`;
      restoreInputs(saved, (autoFocus || isNewDraft) ? 'draft' : null);
    }

    function renderTurnsAndFooter(container, lesson, d, ctx) {
      const approvalNotices = ctx.approvalNotices || {};
      const followupDrafts = ctx.followupDrafts || {};
      const nestedDraft = ctx.draft && ctx.draft.parentId === d.id ? ctx.draft : null;
      const busy = (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming');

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
          renderMarkdownInto(aEl, turn.a);
        }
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

      // Nested Doubts (children of d)
      const kids = (lesson.doubts || []).filter((x) => x.parent === d.id);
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
          klbl.textContent = `Doubt ${labelOf(lesson, kid)}`;
          const kq = document.createElement('span');
          kq.className = 'ds-quote';
          kq.textContent = `“${kid.anchor?.quote || ''}”`;
          khLeft.append(klbl, kq);
          kh.appendChild(khLeft);

          const kb = document.createElement('div');
          kb.className = 'ds-nested-body';
          renderTurnsAndFooter(kb, lesson, kid, ctx);
          kidCard.append(kh, kb);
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
          dlbl.textContent = 'Nested doubt';
          const dq = document.createElement('span');
          dq.className = 'ds-quote';
          dq.textContent = `“${nestedDraft.anchor?.quote || ''}”`;
          dhLeft.append(dlbl, dq);
          dh.appendChild(dhLeft);
          const db = document.createElement('div');
          db.className = 'ds-nested-body';
          db.appendChild(buildDraftComposer(nestedDraft, { nested: true }));
          draftCard.append(dh, db);
          nestedWrap.appendChild(draftCard);
        }

        container.appendChild(nestedWrap);
      }

      // Follow-up composer
      if (!busy) {
        const fWrap = document.createElement('div');
        fWrap.className = 'ds-composer';
        let fMode = normalizeMode(followupDrafts[d.id]?.mode || defaultModeForDoubt(d));

        const fModeBar = document.createElement('div');
        fModeBar.className = 'ds-composer-mode-bar';
        const fModeTag = buildModeTag(fMode);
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
        fModeBar.append(fModeTag, fToggleLbl);

        const fTa = document.createElement('textarea');
        fTa.dataset.inputKey = `followup:${d.id}`;
        fTa.placeholder = 'Ask a follow-up… (or Alt+click any sentence in the answer)';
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

    function renderDoubtCard(lesson, rootDoubt, ctx = {}) {
      const saved = saveInputs();
      lastDark = !!ctx.dark;
      card.className = ctx.dark ? 'ds-card ds-dark' : 'ds-card';
      card.dataset.cardKind = 'doubt';
      card.dataset.doubtId = rootDoubt.id;
      card.textContent = '';

      const isOpen = ctx.open !== false;

      const head = document.createElement('div');
      head.className = 'ds-head';

      const left = document.createElement('div');
      left.className = 'ds-head-left';

      const lbl = document.createElement('span');
      lbl.className = 'ds-label';
      lbl.textContent = `Doubt ${labelOf(lesson, rootDoubt)}`;

      const q = document.createElement('span');
      q.className = 'ds-quote';
      q.textContent = `“${rootDoubt.anchor?.quote || ''}”`;
      q.title = rootDoubt.anchor?.quote || '';

      left.append(lbl, q);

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

      const foldBtn = document.createElement('button');
      foldBtn.type = 'button';
      foldBtn.dataset.action = 'toggle-fold';
      foldBtn.textContent = isOpen ? 'Got it' : 'Open';
      foldBtn.addEventListener('click', () => {
        callbacks.onToggleOpen?.(lesson.id, rootDoubt.id, !isOpen);
      });

      actions.append(moveBtn, foldBtn);
      head.append(left, actions);
      card.appendChild(head);

      if (!isOpen) {
        const bar = document.createElement('div');
        bar.className = 'ds-folded-bar';
        const firstQ = rootDoubt.turns?.[0]?.q || 'Folded doubt';
        const sum = document.createElement('span');
        sum.className = 'ds-folded-summary';
        sum.textContent = firstQ;
        bar.append(sum, buildModeTag(defaultModeForDoubt(rootDoubt)));
        card.appendChild(bar);
        lastRenderKey = `doubt:${rootDoubt.id}:closed`;
        return;
      }

      const body = document.createElement('div');
      body.className = 'ds-body';
      renderTurnsAndFooter(body, lesson, rootDoubt, ctx);
      card.appendChild(body);

      const hasNestedDraft = !!(ctx.draft && ctx.draft.parentId);
      const nextKey = hasNestedDraft ? `doubt:${rootDoubt.id}:nested:${ctx.draft.id}` : `doubt:${rootDoubt.id}:open`;
      const focusKey = (hasNestedDraft && lastRenderKey !== nextKey) ? 'draft' : null;
      lastRenderKey = nextKey;
      restoreInputs(saved, focusKey);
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
      updateTurnText,
      saveInputs,
      restoreInputs,
      captureDraftState,
      getSelectionCapture,
      isDark: () => lastDark,
    };
  }

  globalThis.DSShadowCard = { createCardHost, CARD_CSS };
})();
