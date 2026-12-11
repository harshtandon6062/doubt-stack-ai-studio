// Doubt Stack v2 extension-owned side panel UI.
// Authoritative home for:
//   - All tool approval prompts (Allow once / Deny -> permission.reply with requestId)
//   - Held doubts tray (Send, Send All, Edit, Drop) with send-time context
//   - Seamless fallback drafts & Doubts moved from clipped, removing, unmounted, editor, or canvas pages
//   - "Always use side panel" setting, Tutor model/effort settings, preferences.md, and full Lesson history
(() => {
  const $ = (id) => document.getElementById(id);

  const pageTitleEl = $('page-title');
  const settingsToggle = $('settings-toggle');
  const settingsDrawer = $('settings-drawer');
  const modelSelect = $('model-select');
  const effortSelect = $('effort-select');
  const panelLayoutSelect = $('panel-layout-select');
  const tokenBudgetInput = $('token-budget-input');
  const alwaysPanelToggle = $('always-panel-toggle');
  const crossLessonReadingToggle = $('cross-lesson-reading-toggle');
  const subagentsToggle = $('subagents-toggle');
  const preferencesInput = $('preferences-input');
  const preferencesSaveBtn = $('preferences-save');
  const preferencesStatusEl = $('preferences-status');
  const askWholeSourceBtn = $('ask-whole-source-btn');
  const askWholeAnswerBtn = $('ask-whole-answer-btn');
  const askBtwBtn = $('ask-btw-btn');
  const libraryToggleBtn = $('library-toggle');
  const privacyBadgeEl = $('lesson-privacy-badge');
  const libraryDrawerEl = $('library-drawer');
  const bannersEl = $('banners');
  const approvalsEl = $('approvals-section');
  const heldTrayEl = $('held-tray');
  const draftEl = $('draft-section');
  const doubtsEl = $('doubts-section');
  const emptyEl = $('empty-section');
  const recentEl = $('recent-lessons');
  const undoToastEl = $('undo-toast');

  let activeTabId = null;
  let currentPayload = null;
  let lastDraftId = null;
  let editingHeldId = null;
  let focusedHeldId = null;
  const openedReaderTabs = new Set();
  let libraryOpen = false;
  const openTraces = new Set(); // `${lessonId}:${turnId}:a${attempt}`
  const traceCache = new Map(); // key -> { loading, trace, error }

  const navigation = globalThis.DSPanelNav?.create({ send, getPayload:() => currentPayload, getTabId:() => activeTabId, labelOf });

  const REASON_COPY = {
    removed: 'Moved here automatically because the page kept clearing the inline card.',
    clipped: 'Moved here automatically because the page container clips inline cards.',
    unmounted: 'Passage is not currently on the page.',
    'code-editor': 'Opened in the side panel for a code editor.',
    canvas: 'Opened in the side panel for a canvas graphic.',
    setting: 'Opened in the side panel (Always use side panel is enabled).',
    manual: 'Moved to the side panel.',
  };

  function send(msg) {
    return chrome.runtime.sendMessage(msg).catch(() => null);
  }

  globalThis.DSHandOff?.configure({ send, prefix: 'panel', getTabId: () => currentPayload?.tab?.id ?? activeTabId });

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
    tag.className = 'mode-tag';
    tag.dataset.modeTag = norm;
    tag.textContent = formatModeTag(norm);
    return tag;
  }

  function buildAnchorBar(anchor) {
    const bar = document.createElement('div');
    bar.className = 'anchor-bar';
    if (anchor?.kind === 'whole-source' || anchor?.kind === 'whole-answer') {
      const badge = document.createElement('span');
      badge.className = 'anchor-badge';
      badge.dataset.anchorKind = anchor.kind;
      badge.textContent = anchor.label || (anchor.kind === 'whole-source' ? 'Whole Source' : 'Whole answer');
      bar.appendChild(badge);
    }
    const q = document.createElement('span');
    q.className = 'card-quote';
    const qText = anchor?.quote || '';
    q.textContent = anchor?.kind === 'whole-source' ? qText : `“${qText}”`;
    q.title = qText;
    bar.appendChild(q);
    globalThis.DSPictureCapture?.decoratePanelAnchor(bar, anchor, currentPayload?.lesson);
    return bar;
  }

  function saveInputs() {
    const saved = { values: new Map(), focusedKey: null };
    const active = document.activeElement;
    for (const ta of document.querySelectorAll('textarea[data-input-key]')) {
      const key = ta.dataset.inputKey;
      saved.values.set(key, {
        value: ta.value,
        start: ta.selectionStart,
        end: ta.selectionEnd,
      });
      if (active === ta) saved.focusedKey = key;
    }
    return saved;
  }

  function restoreInputs(saved, focusDraft = null) {
    for (const ta of document.querySelectorAll('textarea[data-input-key]')) {
      const key = ta.dataset.inputKey;
      const rec = saved.values.get(key);
      if (rec && ta.value !== rec.value && key !== focusDraft?.key) {
        ta.value = rec.value;
      }
      if (saved.focusedKey === key) {
        ta.focus({ preventScroll: true });
        if (typeof rec?.start === 'number' && typeof rec?.end === 'number') {
          try { ta.setSelectionRange(rec.start, rec.end); } catch {}
        }
      }
    }
    if (focusDraft && !saved.focusedKey) {
      const ta = document.querySelector(`textarea[data-input-key="${focusDraft.key}"]`);
      if (ta) {
        ta.focus({ preventScroll: true });
        const start = typeof focusDraft.caret?.start === 'number' ? focusDraft.caret.start : ta.value.length;
        const end = typeof focusDraft.caret?.end === 'number' ? focusDraft.caret.end : start;
        try { ta.setSelectionRange(start, end); } catch {}
      }
    }
  }

  // Lightweight @ reference picker listing Lesson library items by stable numbered handle
  // (@pic-4, @file-2, etc.) and title with NO thumbnails.
  function attachAtPicker(ta, container) {
    const pickerEl = document.createElement('div');
    pickerEl.className = 'at-picker';
    pickerEl.dataset.atPicker = '1';
    pickerEl.setAttribute('role', 'listbox');
    pickerEl.hidden = true;
    container.appendChild(pickerEl);

    let matches = [];
    let activeIdx = 0;
    let activeRange = null; // { start, end }

    const close = () => {
      matches = [];
      activeRange = null;
      activeIdx = 0;
      pickerEl.hidden = true;
      pickerEl.textContent = '';
    };

    const insertHandle = (item) => {
      if (!item || !activeRange) return;
      const before = ta.value.slice(0, activeRange.start);
      const after = ta.value.slice(activeRange.end);
      const inserted = `${item.handle} `;
      ta.value = before + inserted + after;
      const pos = before.length + inserted.length;
      try { ta.setSelectionRange(pos, pos); } catch {}
      close();
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.focus({ preventScroll: true });
    };

    const renderPicker = () => {
      pickerEl.textContent = '';
      if (!matches.length) {
        pickerEl.hidden = true;
        return;
      }
      pickerEl.hidden = false;
      matches.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = idx === activeIdx ? 'at-picker-item active' : 'at-picker-item';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(idx === activeIdx));
        btn.dataset.atHandle = item.handle;

        const left = document.createElement('span');
        left.className = 'at-picker-left';
        const h = document.createElement('span');
        h.className = 'at-picker-handle';
        h.textContent = item.handle;
        const t = document.createElement('span');
        t.className = 'at-picker-title';
        t.textContent = item.title || item.handle;
        left.append(h, t);

        const kind = document.createElement('span');
        kind.className = 'at-picker-kind';
        kind.textContent = item.kind || '';

        btn.append(left, kind);
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          insertHandle(item);
        });
        pickerEl.appendChild(btn);
      });
    };

    const refresh = () => {
      const items = Array.isArray(currentPayload?.lesson?.library) ? currentPayload.lesson.library : [];
      if (!items.length) {
        close();
        return;
      }
      const caret = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
      const prefix = ta.value.slice(0, caret);
      const m = /(?:^|\s)(@[A-Za-z0-9_-]*)$/.exec(prefix);
      if (!m) {
        close();
        return;
      }
      const token = m[1];
      const q = token.slice(1).toLowerCase();
      activeRange = { start: caret - token.length, end: caret };
      matches = items.filter((it) => {
        if (!q) return true;
        return String(it.handle || '').toLowerCase().includes(q)
          || String(it.title || '').toLowerCase().includes(q)
          || String(it.kind || '').toLowerCase().includes(q);
      });
      activeIdx = 0;
      renderPicker();
    };

    ta.addEventListener('input', refresh);
    ta.addEventListener('keyup', (e) => {
      if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
      refresh();
    });
    ta.addEventListener('click', refresh);
    ta.addEventListener('blur', () => setTimeout(close, 120));

    return {
      isOpen: () => !pickerEl.hidden && matches.length > 0,
      handleKeydown(e) {
        if (pickerEl.hidden || !matches.length) return false;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeIdx = (activeIdx + 1) % matches.length;
          renderPicker();
          return true;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeIdx = (activeIdx - 1 + matches.length) % matches.length;
          renderPicker();
          return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          insertHandle(matches[activeIdx]);
          return true;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
          return true;
        }
        return false;
      },
    };
  }

  function traceKeyOf(lessonId, turn) {
    return `${lessonId}:${turn.id}:a${turn.attempt || 1}`;
  }

  function renderTraceDrawer(lesson, turn) {
    const key = traceKeyOf(lesson.id, turn);
    const entry = traceCache.get(key);
    const box = document.createElement('div');
    box.className = 'trace-drawer';
    box.dataset.traceDrawer = '1';
    box.dataset.turnId = turn.id;

    if (!entry || entry.loading) {
      box.textContent = 'Loading trace…';
      return box;
    }
    if (entry.error || !entry.trace) {
      box.textContent = entry.error || 'No trace recorded for this Turn.';
      return box;
    }

    const tr = entry.trace;
    const summary = document.createElement('div');
    summary.className = 'trace-summary';
    const pills = [
      `Privacy: ${tr.privacy || 'private'}`,
      `Mode: ${tr.mode || 'full'}`,
      tr.model ? `Model: ${tr.model}` : null,
      `Cross-Lesson reading: ${tr.contextSent?.crossLessonReading ? 'on' : 'off'}`,
      tr.contextSent?.atReferences?.length ? `Refs: ${tr.contextSent.atReferences.join(', ')}` : null,
    ].filter(Boolean);
    for (const label of pills) {
      const sp = document.createElement('span');
      sp.className = 'trace-pill';
      sp.textContent = label;
      summary.appendChild(sp);
    }
    box.appendChild(summary);

    const addSection = (titleText, contentBuilder) => {
      const sec = document.createElement('div');
      sec.className = 'trace-section';
      const hd = document.createElement('div');
      hd.className = 'trace-section-title';
      hd.textContent = titleText;
      sec.appendChild(hd);
      contentBuilder(sec);
      box.appendChild(sec);
    };

    // Context sent
    addSection('Context sent', (sec) => {
      const pre = document.createElement('pre');
      pre.className = 'trace-pre';
      const ctx = tr.contextSent || {};
      const lines = [
        `Question: ${ctx.question || ''}`,
        `System prompt: ${ctx.systemPromptChars || 0} chars (${ctx.warm ? 'warm' : 'cold'})`,
        `Blocks: ${ctx.blockCount || 0}`,
      ];
      if (Array.isArray(ctx.listedLessons) && ctx.listedLessons.length) {
        lines.push(`Readable Lessons: ${ctx.listedLessons.map((l) => l.title || l.id).join(', ')}`);
      }
      for (const blk of ctx.blocks || []) {
        lines.push(`[Block ${blk.index}${blk.cacheControl ? ' cached' : ''}, ${blk.chars} chars]: ${blk.preview || ''}`);
      }
      pre.textContent = lines.join('\n');
      sec.appendChild(pre);
    });

    // Thinking
    if (tr.thinking) {
      addSection('Thinking', (sec) => {
        const pre = document.createElement('pre');
        pre.className = 'trace-pre';
        pre.textContent = tr.thinking;
        sec.appendChild(pre);
      });
    }

    // Tool calls & results
    if (Array.isArray(tr.toolCalls) && tr.toolCalls.length) {
      addSection(`Tool calls (${tr.toolCalls.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        const rows = new Map();
        for (const tc of tr.toolCalls) {
          const row = document.createElement('div');
          row.className = tc.isError ? 'trace-row trace-row-deny' : 'trace-row';
          row.dataset.traceToolId = tc.id || '';
          if (tc.agentId) row.dataset.agentId = tc.agentId;
          const inputText = tc.input ? JSON.stringify(tc.input) : '';
          const resText = tc.result ? ` → ${tc.result.slice(0, 260)}` : '';
          const label = document.createElement('div');
          label.textContent = `${tc.name}(${inputText})${resText}`;
          row.appendChild(label);
          for (const decision of (tr.decisions || []).filter(d => d.toolUseId && d.toolUseId === tc.id)) {
            const line = document.createElement('div');
            line.textContent = `${decision.decision.toUpperCase()} · ${decision.source} · ${decision.reason || ''}`;
            row.appendChild(line);
          }
          if (tc.id) rows.set(tc.id, row);
        }
        // A second pass also handles child events received before their parent row.
        for (const tc of tr.toolCalls) {
          const row = rows.get(tc.id);
          if (!row) continue;
          const ancestors = new Set([tc.id]);
          let parent = tc;
          while (parent?.parentToolUseId && !ancestors.has(parent.parentToolUseId)) {
            ancestors.add(parent.parentToolUseId);
            parent = tr.toolCalls.find(t => t.id === parent.parentToolUseId);
          }
          const cyclic = parent?.parentToolUseId && ancestors.has(parent.parentToolUseId);
          const parentRow = !cyclic && rows.get(tc.parentToolUseId);
          if (parentRow) row.classList.add('trace-child');
          (parentRow || list).appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    // Cross-Lesson reads
    if (Array.isArray(tr.crossLessonReads) && tr.crossLessonReads.length) {
      addSection(`Cross-Lesson reads (${tr.crossLessonReads.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        for (const r of tr.crossLessonReads) {
          const row = document.createElement('div');
          row.className = 'trace-row';
          row.textContent = `${r.title || r.lessonId} — ${r.path}`;
          list.appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    // GitHub reads
    if (Array.isArray(tr.githubReads) && tr.githubReads.length) {
      addSection(`GitHub reads (${tr.githubReads.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        for (const g of tr.githubReads) {
          const row = document.createElement('div');
          row.className = g.ok ? 'trace-row' : 'trace-row trace-row-deny';
          row.textContent = `${g.action} ${g.repo}${g.filePath ? '/' + g.filePath : ''}${g.error ? ` (${g.error})` : ''}`;
          list.appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    // Allow/Deny decisions
    if (Array.isArray(tr.decisions) && tr.decisions.length) {
      addSection(`Allow/Deny decisions (${tr.decisions.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        for (const d of tr.decisions) {
          const row = document.createElement('div');
          row.className = d.decision === 'deny' ? 'trace-row trace-row-deny' : 'trace-row';
          row.textContent = `${String(d.decision || '').toUpperCase()} ${d.tool}${d.target ? ` (${d.target})` : ''} · ${d.source}${d.reason ? `: ${d.reason}` : ''}`;
          list.appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    // scratch/ writes
    if (Array.isArray(tr.scratchWrites) && tr.scratchWrites.length) {
      addSection(`scratch/ writes (${tr.scratchWrites.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        for (const w of tr.scratchWrites) {
          const row = document.createElement('div');
          row.className = 'trace-row';
          row.textContent = `${w.tool || 'Write'}: ${w.path}`;
          list.appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    // Blocked network calls
    if (Array.isArray(tr.blockedNetwork) && tr.blockedNetwork.length) {
      addSection(`Blocked network calls (${tr.blockedNetwork.length})`, (sec) => {
        const list = document.createElement('div');
        list.className = 'trace-list';
        for (const b of tr.blockedNetwork) {
          const row = document.createElement('div');
          row.className = 'trace-row trace-row-deny';
          row.textContent = `${b.tool}: ${b.url || b.host || '(network)'}${b.reason ? ` (${b.reason})` : ''}`;
          list.appendChild(row);
        }
        sec.appendChild(list);
      });
    }

    return box;
  }

  function renderLibraryDrawer(lesson) {
    if (!libraryDrawerEl || !libraryToggleBtn || !privacyBadgeEl) return;
    const items = Array.isArray(lesson?.library) ? lesson.library : [];
    const privacy = lesson?.privacy || null;

    if (privacy) {
      privacyBadgeEl.hidden = false;
      privacyBadgeEl.dataset.lessonPrivacy = privacy;
      privacyBadgeEl.textContent = privacy === 'private' ? 'Private Lesson' : 'Public Lesson';
    } else {
      privacyBadgeEl.hidden = true;
      privacyBadgeEl.dataset.lessonPrivacy = '';
    }

    if (lesson) {
      libraryToggleBtn.hidden = false;
      libraryToggleBtn.textContent = `Library (${items.length})`;
      libraryToggleBtn.setAttribute('aria-expanded', String(libraryOpen));
    } else {
      libraryToggleBtn.hidden = true;
      libraryOpen = false;
    }

    libraryDrawerEl.textContent = '';
    if (!lesson || !libraryOpen) {
      libraryDrawerEl.hidden = true;
      return;
    }
    libraryDrawerEl.hidden = false;

    const head = document.createElement('div');
    head.className = 'library-drawer-head';
    head.textContent = `Lesson Library (${items.length}) · Type @ in any box to reference`;
    libraryDrawerEl.appendChild(head);

    const connectorHead = document.createElement('div');
    connectorHead.className = 'hint';
    connectorHead.textContent = 'Read-only connectors for this Lesson · each call needs Allow once in this panel. Enabling marks the Lesson private.';
    libraryDrawerEl.appendChild(connectorHead);
    for (const [id, title] of [['gmail', 'Gmail'], ['drive', 'Google Drive'], ['calendar', 'Google Calendar'], ['sheets', 'Google Sheets'], ['docs', 'Claude Docs']]) {
      const label = document.createElement('label');
      label.className = 'setting-check';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.dataset.connectorToggle = id;
      toggle.checked = (lesson.connectors || []).includes(id);
      toggle.addEventListener('change', async () => {
        toggle.disabled = true;
        const connectors = new Set(currentPayload?.lesson?.connectors || []);
        if (toggle.checked) connectors.add(id); else connectors.delete(id);
        const result = await send({ type: 'panel.setConnectors', lessonId: lesson.id, connectors: [...connectors] });
        if (!result?.ok) { toggle.checked = !toggle.checked; connectorHead.textContent = result?.error || 'Could not change connectors. Try again.'; }
        toggle.disabled = false;
      });
      label.append(toggle, document.createTextNode(title));
      libraryDrawerEl.appendChild(label);
    }

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = 'No files, folders, pictures, or repos attached to this Lesson yet.';
      libraryDrawerEl.appendChild(empty);
      return;
    }

    const list = document.createElement('div');
    list.className = 'library-list';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'library-item';
      row.dataset.libraryHandle = item.handle;

      const meta = document.createElement('div');
      meta.className = 'library-item-meta';
      const handle = document.createElement('span');
      handle.className = 'library-handle';
      handle.textContent = item.handle;
      const title = document.createElement('span');
      title.className = 'library-title';
      title.textContent = item.title || item.handle;
      const kind = document.createElement('span');
      kind.className = 'library-kind';
      kind.textContent = item.kind || '';
      meta.append(handle, title, kind);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn-danger-ghost btn-tiny';
      rmBtn.dataset.action = 'remove-library-item';
      rmBtn.textContent = 'Remove';
      rmBtn.addEventListener('click', () => {
        void send({ type: 'panel.removeLibraryItem', lessonId: lesson.id, handle: item.handle });
      });

      row.append(meta, rmBtn);
      list.appendChild(row);
    }
    libraryDrawerEl.appendChild(list);
  }

  function buildDraftComposer(draft, tabId, { lockedBtw = false } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'composer';
    let isBtw = lockedBtw || draft.kind === 'btw' || draft.mode === 'btw' || /^\s*\/btw\b/i.test(draft.text || '');
    let draftMode = isBtw ? 'btw' : normalizeMode(draft.mode);

    const modeBar = document.createElement('div');
    modeBar.className = 'composer-mode-bar';
    const modeTag = buildModeTag(draftMode);
    const toggles = document.createElement('div');
    toggles.className = 'mode-toggles';

    const toggleLbl = document.createElement('label');
    toggleLbl.className = 'mode-toggle';
    const toggleCb = document.createElement('input');
    toggleCb.type = 'checkbox';
    toggleCb.dataset.action = 'toggle-mode';
    toggleCb.checked = draftMode === 'thread';
    toggleCb.disabled = !!draft.submitting || isBtw;
    const toggleTxt = document.createElement('span');
    toggleTxt.textContent = 'Only this thread';
    toggleLbl.append(toggleCb, toggleTxt);

    const btwLbl = document.createElement('label');
    btwLbl.className = 'mode-toggle';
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
        : (draft.parentId
          ? 'Ask a nested doubt about this sentence… (Enter to ask)'
          : 'What’s unclear here? (Enter to ask, Shift+Enter for newline)');
    };

    toggleCb.addEventListener('change', () => {
      draftMode = toggleCb.checked ? 'thread' : 'full';
      isBtw = false;
      syncModeUi();
      void send({ type: 'panel.draftUpdate', tabId, draftId: draft.id, mode: draftMode, kind: 'normal' });
    });

    btwCb.addEventListener('change', () => {
      isBtw = btwCb.checked;
      draftMode = isBtw ? 'btw' : (toggleCb.checked ? 'thread' : 'full');
      syncModeUi();
      void send({ type: 'panel.draftUpdate', tabId, draftId: draft.id, mode: draftMode, kind: isBtw ? 'btw' : 'normal' });
    });

    toggles.append(toggleLbl, btwLbl);
    modeBar.append(modeTag, toggles);

    const ta = document.createElement('textarea');
    ta.dataset.inputKey = `draft:${draft.id}`;
    ta.value = draft.text || '';
    ta.disabled = !!draft.submitting;
    syncModeUi();
    ta.addEventListener('input', () => {
      if (!lockedBtw && /^\s*\/btw(?:\s|$)/i.test(ta.value) && !isBtw) {
        isBtw = true;
        draftMode = 'btw';
        syncModeUi();
        void send({ type: 'panel.draftUpdate', tabId, draftId: draft.id, mode: 'btw', kind: 'btw' });
      }
      void send({
        type: 'panel.draftUpdate',
        tabId,
        draftId: draft.id,
        text: ta.value,
        caret: { start: ta.selectionStart, end: ta.selectionEnd },
      });
    });
    let atPicker = null;
    ta.addEventListener('keydown', (e) => {
      if (atPicker?.handleKeydown(e)) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!draft.submitting) void send({ type: 'panel.askDraft', tabId, question: ta.value, mode: draftMode, kind: isBtw ? 'btw' : 'normal' });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void send({ type: 'panel.draftCancel', tabId, draftId: draft.id });
      }
    });

    const foot = document.createElement('div');
    foot.className = 'composer-foot';
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = draft.submitting ? 'Starting…' : 'Enter to ask · @ to reference library · Esc to cancel';

    const btns = document.createElement('div');
    btns.className = 'card-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-ghost';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.disabled = !!draft.submitting;
    cancelBtn.addEventListener('click', () => void send({ type: 'panel.draftCancel', tabId, draftId: draft.id }));

    const holdBtn = document.createElement('button');
    holdBtn.type = 'button';
    holdBtn.dataset.action = 'hold-draft';
    holdBtn.textContent = 'Hold';
    holdBtn.disabled = !!draft.submitting;
    holdBtn.addEventListener('click', () => {
      void send({ type: 'panel.holdDraft', tabId, question: ta.value, mode: draftMode, kind: isBtw ? 'btw' : 'normal' });
    });

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'btn-primary';
    askBtn.textContent = draft.submitting ? 'Asking…' : 'Ask';
    askBtn.disabled = !!draft.submitting;
    askBtn.addEventListener('click', () => {
      void send({ type: 'panel.askDraft', tabId, question: ta.value, mode: draftMode, kind: isBtw ? 'btw' : 'normal' });
    });

    btns.append(cancelBtn, holdBtn, askBtn);
    foot.append(hint, btns);
    wrap.append(modeBar, ta);
    atPicker = attachAtPicker(ta, wrap);
    wrap.append(foot);
    return wrap;
  }

  function renderApprovals(approvals, lesson) {
    approvalsEl.textContent = '';
    if (!Array.isArray(approvals) || !approvals.length) {
      approvalsEl.hidden = true;
      return;
    }
    approvalsEl.hidden = false;

    for (const a of approvals) {
      const card = document.createElement('div');
      card.className = 'approval-card';
      card.dataset.requestId = a.requestId;
      card.dataset.doubtId = a.doubtId;

      const title = document.createElement('div');
      title.className = 'approval-title';
      const dObj = lesson?.doubts?.find((x) => x.id === a.doubtId);
      title.textContent = dObj
        ? `Tool approval · Doubt ${labelOf(lesson, dObj)}`
        : 'Tool approval required';

      const detail = document.createElement('div');
      detail.className = 'approval-detail';
      detail.textContent = a.tool === 'WebFetch'
        ? 'The Tutor wants to fetch this page to answer your doubt:'
        : `${a.agentId ? 'Verification subagent' : 'The Tutor'} wants to run ${a.tool}:`;

      card.append(title, detail);
      if (a.description) { const description = document.createElement('p'); description.textContent = a.description; card.append(description); }
      if (a.privacyWarning) { const warning = document.createElement('p'); warning.className = 'privacy-warning'; warning.textContent = a.privacyWarning; card.append(warning); }

      const urlOrInput = a.input?.url || (a.input ? JSON.stringify(a.input) : '');
      if (urlOrInput) {
        const box = document.createElement('div');
        box.className = 'approval-url';
        box.textContent = urlOrInput;
        card.appendChild(box);
      }

      const actions = document.createElement('div');
      actions.className = 'approval-actions';

      const denyBtn = document.createElement('button');
      denyBtn.type = 'button';
      denyBtn.className = 'btn-danger';
      denyBtn.dataset.action = 'deny-approval';
      denyBtn.textContent = 'Deny';
      denyBtn.addEventListener('click', () => {
        denyBtn.disabled = true;
        allowBtn.disabled = true;
        void send({
          type: 'permission.reply',
          requestId: a.requestId,
          lessonId: a.lessonId,
          doubtId: a.doubtId,
          turnId: a.turnId,
          allow: false,
        });
      });

      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'btn-primary';
      allowBtn.dataset.action = 'allow-approval';
      allowBtn.textContent = a.tool === 'SandboxNetworkAccess' ? 'Allow domain for Lesson' : 'Allow once';
      allowBtn.addEventListener('click', () => {
        denyBtn.disabled = true;
        allowBtn.disabled = true;
        void send({
          type: 'permission.reply',
          requestId: a.requestId,
          lessonId: a.lessonId,
          doubtId: a.doubtId,
          turnId: a.turnId,
          allow: true,
        });
      });

      actions.append(denyBtn, allowBtn);
      card.appendChild(actions);
      approvalsEl.appendChild(card);
    }
  }

  function renderHeldTray(lesson, tabId) {
    if (!heldTrayEl) return;
    heldTrayEl.textContent = '';
    const held = (lesson?.doubts || []).filter((d) => d.status === 'held');
    if (!held.length) {
      heldTrayEl.hidden = true;
      editingHeldId = null;
      return;
    }
    heldTrayEl.hidden = false;

    const head = document.createElement('div');
    head.className = 'held-tray-head';
    const title = document.createElement('span');
    title.className = 'held-tray-title';
    title.textContent = `Held doubts (${held.length})`;
    const sendAllBtn = document.createElement('button');
    sendAllBtn.type = 'button';
    sendAllBtn.className = 'btn-primary btn-tiny';
    sendAllBtn.dataset.action = 'send-all-held';
    sendAllBtn.textContent = 'Send All';
    sendAllBtn.addEventListener('click', () => {
      void send({ type: 'panel.sendAllHeld', tabId, lessonId: lesson.id });
    });
    head.append(title, sendAllBtn);
    heldTrayEl.appendChild(head);

    const list = document.createElement('div');
    list.className = 'held-list';

    for (const d of held) {
      const item = document.createElement('div');
      item.className = focusedHeldId === d.id ? 'held-item held-focused' : 'held-item';
      item.dataset.heldDoubtId = d.id;

      const top = document.createElement('div');
      top.className = 'held-item-top';
      const topLeft = document.createElement('div');
      topLeft.className = 'card-head-left';
      const lbl = document.createElement('span');
      lbl.className = 'card-label';
      lbl.textContent = d.kind === 'btw' ? 'btw (held)' : 'Held';
      const ttl = document.createElement('span');
      ttl.className = 'card-title';
      ttl.dataset.doubtTitle = '1';
      ttl.textContent = shortTitleOf(d);
      topLeft.append(lbl, ttl);
      top.append(topLeft, buildModeTag(d.heldMode || (d.kind === 'btw' ? 'btw' : 'full')));
      item.appendChild(top);

      item.appendChild(buildAnchorBar(d.anchor));

      if (editingHeldId === d.id) {
        const editBox = document.createElement('div');
        editBox.className = 'held-edit-box';
        const ta = document.createElement('textarea');
        ta.dataset.inputKey = `edit-held:${d.id}`;
        ta.dataset.editHeldId = d.id;
        ta.value = d.heldQuestion || '';

        const editFoot = document.createElement('div');
        editFoot.className = 'held-item-actions';
        const cancelEdit = document.createElement('button');
        cancelEdit.type = 'button';
        cancelEdit.className = 'btn-ghost btn-tiny';
        cancelEdit.dataset.action = 'cancel-held-edit';
        cancelEdit.textContent = 'Cancel';
        cancelEdit.addEventListener('click', () => {
          editingHeldId = null;
          render();
        });
        const saveEdit = document.createElement('button');
        saveEdit.type = 'button';
        saveEdit.className = 'btn-primary btn-tiny';
        saveEdit.dataset.action = 'save-held-edit';
        saveEdit.textContent = 'Save';
        saveEdit.addEventListener('click', async () => {
          editingHeldId = null;
          await send({ type: 'panel.editHeld', lessonId: lesson.id, doubtId: d.id, question: ta.value });
        });
        editFoot.append(cancelEdit, saveEdit);
        editBox.append(ta, editFoot);
        item.appendChild(editBox);
      } else {
        const qText = document.createElement('div');
        qText.className = 'held-item-question';
        qText.textContent = d.heldQuestion || '';
        item.appendChild(qText);

        const actions = document.createElement('div');
        actions.className = 'held-item-actions';

        const dropBtn = document.createElement('button');
        dropBtn.type = 'button';
        dropBtn.className = 'btn-danger-ghost btn-tiny';
        dropBtn.dataset.action = 'drop-held';
        dropBtn.textContent = 'Drop';
        dropBtn.addEventListener('click', () => {
          void send({ type: 'panel.dropHeld', lessonId: lesson.id, doubtId: d.id });
        });

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-tiny';
        editBtn.dataset.action = 'edit-held';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => {
          editingHeldId = d.id;
          render();
        });

        const sendBtn = document.createElement('button');
        sendBtn.type = 'button';
        sendBtn.className = 'btn-primary btn-tiny';
        sendBtn.dataset.action = 'send-held';
        sendBtn.textContent = 'Send';
        sendBtn.addEventListener('click', () => {
          void send({ type: 'panel.sendHeld', tabId, lessonId: lesson.id, doubtId: d.id });
        });

        actions.append(dropBtn, editBtn, sendBtn);
        item.appendChild(actions);
      }

      list.appendChild(item);
    }

    heldTrayEl.appendChild(list);
  }

  function renderUndoToast(toast) {
    if (!undoToastEl) return;
    undoToastEl.textContent = '';
    if (!toast) {
      undoToastEl.hidden = true;
      return;
    }
    undoToastEl.hidden = false;

    const msg = document.createElement('span');
    msg.className = 'undo-toast-msg';
    const nestedCount = Math.max(0, Number(toast.count || 1) - 1);
    const verb = toast.isBtwClose ? 'Closed' : 'Deleted';
    const who = toast.label === 'btw' ? '/btw' : `Doubt ${toast.label}`;
    const suffix = nestedCount > 0 ? ` (+${nestedCount} nested)` : '';
    msg.textContent = `${verb} ${who} “${toast.title || ''}”${suffix}`;

    const actions = document.createElement('div');
    actions.className = 'undo-toast-actions';
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn-undo btn-tiny';
    undoBtn.dataset.action = 'undo-delete';
    undoBtn.textContent = 'Undo';
    undoBtn.addEventListener('click', () => {
      void send({ type: 'panel.undoDelete', lessonId: toast.lessonId, undoId: toast.id });
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn-dismiss';
    dismissBtn.dataset.action = 'dismiss-undo';
    dismissBtn.setAttribute('aria-label', 'Dismiss');
    dismissBtn.textContent = '×';
    dismissBtn.addEventListener('click', () => {
      void send({ type: 'panel.dismissUndo', lessonId: toast.lessonId, undoId: toast.id });
    });

    actions.append(undoBtn, dismissBtn);
    undoToastEl.append(msg, actions);
  }

  function renderTurnsAndChildren(container, lesson, d, payload, tabId) {
    const followupDrafts = payload.followupDrafts || {};
    const nestedDraft = payload.draft && payload.draft.parentId === d.id && payload.draft.surface === 'panel'
      ? payload.draft
      : null;
    const busy = (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming');
    const isBtw = d.kind === 'btw';

    for (const turn of d.turns || []) {
      const tEl = document.createElement('div');
      tEl.className = 'turn';
      tEl.dataset.turnId = turn.id;

      const qRow = document.createElement('div');
      qRow.className = 'turn-q-row';
      const qEl = document.createElement('div');
      qEl.className = 'turn-q';
      qEl.textContent = turn.q;
      qRow.append(qEl, buildModeTag(turn.mode));
      tEl.appendChild(qRow);

      const aEl = document.createElement('div');
      aEl.className = 'turn-a';
      aEl.dataset.dsAnswer = '1';
      aEl.dataset.lessonId = lesson.id;
      aEl.dataset.doubtId = d.id;
      aEl.dataset.turnId = turn.id;
      if (turn.a) renderMarkdownInto(aEl, turn.a, { final: !['pending', 'streaming'].includes(turn.st) });
      globalThis.DSFactCheck?.renderClaims(tEl, turn, lesson, (quoteHash) => { void send({ type: 'panel.dismissFlag', lessonId: lesson.id, quoteHash }); });
      tEl.appendChild(aEl);

      if (turn.takeaway) {
        const tk = document.createElement('div');
        tk.className = 'takeaway-line';
        tk.dataset.takeaway = '1';
        const strong = document.createElement('strong');
        strong.textContent = 'Takeaway: ';
        tk.append(strong, document.createTextNode(turn.takeaway));
        tEl.appendChild(tk);
      }

      if (Array.isArray(turn.tools) && turn.tools.length) {
        const meta = document.createElement('div');
        meta.className = 'meta-row';
        for (const tool of turn.tools) {
          const chip = document.createElement('span');
          chip.className = 'tool-note';
          chip.textContent = formatToolLabel(tool);
          meta.appendChild(chip);
        }
        tEl.appendChild(meta);
      }

      if (turn.st === 'pending' || turn.st === 'streaming') {
        const waitingApproval = (payload.approvals || []).some((a) => a.doubtId === d.id);
        const row = document.createElement('div');
        row.className = 'meta-row';
        const status = document.createElement('span');
        status.textContent = waitingApproval
          ? 'Waiting for approval…'
          : (turn.a ? 'Writing answer…' : (turn.st === 'streaming' ? 'Thinking…' : 'Starting…'));
        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'btn-danger';
        stopBtn.textContent = 'Stop';
        stopBtn.addEventListener('click', () => void send({ type: 'panel.stopTurn', lessonId: lesson.id, doubtId: d.id }));
        row.append(status, stopBtn);
        tEl.appendChild(row);
      }

      if (turn.st === 'done' || turn.st === 'stopped' || turn.st === 'error' || turn.traceFile) {
        const ansFoot = document.createElement('div');
        ansFoot.className = 'answer-foot';
        const tKey = traceKeyOf(lesson.id, turn);
        const isTraceOpen = openTraces.has(tKey);
        const traceBtn = document.createElement('button');
        traceBtn.type = 'button';
        traceBtn.className = 'btn-ghost btn-tiny';
        traceBtn.dataset.action = 'toggle-trace';
        traceBtn.dataset.turnId = turn.id;
        traceBtn.setAttribute('aria-expanded', String(isTraceOpen));
        traceBtn.textContent = 'What I did';
        traceBtn.addEventListener('click', async () => {
          if (openTraces.has(tKey)) {
            openTraces.delete(tKey);
            render();
            return;
          }
          openTraces.add(tKey);
          traceCache.set(tKey, { loading: true, trace: null, error: null });
          render();
          const res = await send({
            type: 'panel.getTrace',
            lessonId: lesson.id,
            traceFile: turn.traceFile || null,
            turnId: turn.id,
            attempt: turn.attempt || 1,
          });
          if (res?.ok && res.trace) {
            traceCache.set(tKey, { loading: false, trace: res.trace, error: null });
          } else {
            traceCache.set(tKey, { loading: false, trace: null, error: res?.error || 'No trace recorded for this Turn.' });
          }
          render();
        });
        ansFoot.appendChild(traceBtn);

        if ((turn.st === 'done' || turn.st === 'stopped') && turn.a) {
          const wholeBtn = document.createElement('button');
          wholeBtn.type = 'button';
          wholeBtn.className = 'btn-ghost btn-tiny';
          wholeBtn.dataset.action = 'ask-whole-answer';
          wholeBtn.textContent = 'Ask about this whole answer';
          wholeBtn.addEventListener('click', () => {
            void send({
              type: 'panel.captureWholeAnswer',
              tabId,
              lessonId: lesson.id,
              parentId: d.id,
              turnId: turn.id,
              surface: 'panel',
            });
          });
          const checkBtn = document.createElement('button');
          checkBtn.type = 'button'; checkBtn.className = 'btn-ghost btn-tiny';
          checkBtn.dataset.action = 'check-whole-answer'; checkBtn.textContent = 'Check this whole answer';
          checkBtn.addEventListener('click', () => { void send({ type: 'panel.checkWholeAnswer', tabId, lessonId: lesson.id, parentId: d.id, turnId: turn.id }); });
          ansFoot.appendChild(checkBtn);
          ansFoot.appendChild(wholeBtn);
        }
        tEl.appendChild(ansFoot);

        if (isTraceOpen) {
          tEl.appendChild(renderTraceDrawer(lesson, turn));
        }
      }

      if (turn.st === 'error' || turn.st === 'interrupted') {
        const errBanner = document.createElement('div');
        errBanner.className = 'banner banner-error';
        const txt = document.createElement('span');
        txt.textContent = turn.err || (turn.st === 'interrupted' ? 'Interrupted before finishing.' : 'Could not finish this answer.');
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', () => void send({ type: 'panel.retryTurn', lessonId: lesson.id, doubtId: d.id, turnId: turn.id }));
        errBanner.append(txt, retryBtn);
        tEl.appendChild(errBanner);
      }

      container.appendChild(tEl);
    }

    globalThis.DSHandOff?.renderDoubt(container, lesson, d);

    const kids = (lesson.doubts || []).filter((x) => x.parent === d.id && x.status !== 'deleted' && x.status !== 'held');
    if (kids.length || nestedDraft) {
      const nestedWrap = document.createElement('div');
      nestedWrap.className = 'nested';
      for (const kid of kids) {
        const kc = document.createElement('div');
        kc.className = 'nested-card';
        kc.dataset.doubtId = kid.id;

        const kh = document.createElement('div');
        kh.className = 'card-head';
        const left = document.createElement('div');
        left.className = 'card-head-left';
        const lbl = document.createElement('span');
        lbl.className = 'card-label';
        lbl.textContent = kid.kind === 'btw' ? 'btw' : `Doubt ${labelOf(lesson, kid)}`;
        const ttl = document.createElement('span');
        ttl.className = 'card-title';
        ttl.dataset.doubtTitle = '1';
        ttl.textContent = shortTitleOf(kid);
        left.append(lbl, ttl);

        const kActions = document.createElement('div');
        kActions.className = 'card-actions';
        const delKid = document.createElement('button');
        delKid.type = 'button';
        delKid.className = 'btn-danger-ghost btn-tiny';
        delKid.dataset.action = 'delete-doubt';
        delKid.dataset.doubtId = kid.id;
        delKid.textContent = 'Delete';
        delKid.addEventListener('click', () => void send({ type: 'panel.deleteDoubt', lessonId: lesson.id, doubtId: kid.id }));
        kActions.appendChild(delKid);
        kh.append(left, kActions);

        const kb = document.createElement('div');
        kb.className = 'card-body';
        renderTurnsAndChildren(kb, lesson, kid, payload, tabId);
        kc.append(kh, buildAnchorBar(kid.anchor), kb);
        nestedWrap.appendChild(kc);
      }

      if (nestedDraft) {
        const dc = document.createElement('div');
        dc.className = 'nested-card';
        const dh = document.createElement('div');
        dh.className = 'card-head';
        const left = document.createElement('div');
        left.className = 'card-head-left';
        const lbl = document.createElement('span');
        lbl.className = 'card-label';
        lbl.textContent = isBtw ? 'Nested /btw' : 'Nested doubt';
        left.appendChild(lbl);
        dh.appendChild(left);
        const db = document.createElement('div');
        db.className = 'card-body';
        db.appendChild(buildDraftComposer(nestedDraft, tabId, { lockedBtw: isBtw }));
        dc.append(dh, buildAnchorBar(nestedDraft.anchor), db);
        nestedWrap.appendChild(dc);
      }
      container.appendChild(nestedWrap);
    }

    if (!busy) {
      const comp = document.createElement('div');
      comp.className = 'composer';
      let fMode = isBtw ? 'btw' : normalizeMode(followupDrafts[d.id]?.mode || defaultModeForDoubt(d));

      const fModeBar = document.createElement('div');
      fModeBar.className = 'composer-mode-bar';
      const fModeTag = buildModeTag(fMode);
      fModeBar.appendChild(fModeTag);

      if (isBtw) {
        const note = document.createElement('span');
        note.className = 'hint';
        note.textContent = 'Isolated /btw — click Keep for Full context';
        fModeBar.appendChild(note);
      } else {
        const fToggleLbl = document.createElement('label');
        fToggleLbl.className = 'mode-toggle';
        const fToggleCb = document.createElement('input');
        fToggleCb.type = 'checkbox';
        fToggleCb.dataset.action = 'toggle-mode';
        fToggleCb.checked = fMode === 'thread';
        fToggleCb.addEventListener('change', () => {
          fMode = fToggleCb.checked ? 'thread' : 'full';
          fModeTag.dataset.modeTag = fMode;
          fModeTag.textContent = formatModeTag(fMode);
          void send({ type: 'panel.followupDraftUpdate', tabId, lessonId: lesson.id, doubtId: d.id, mode: fMode });
        });
        const fToggleTxt = document.createElement('span');
        fToggleTxt.textContent = 'Only this thread';
        fToggleLbl.append(fToggleCb, fToggleTxt);
        fModeBar.appendChild(fToggleLbl);
      }

      const ta = document.createElement('textarea');
      ta.dataset.inputKey = `followup:${d.id}`;
      ta.placeholder = isBtw ? 'Ask a follow-up in /btw…' : 'Ask a follow-up…';
      ta.value = followupDrafts[d.id]?.text || '';
      ta.addEventListener('input', () => {
        void send({
          type: 'panel.followupDraftUpdate',
          tabId,
          lessonId: lesson.id,
          doubtId: d.id,
          text: ta.value,
          caret: { start: ta.selectionStart, end: ta.selectionEnd },
        });
      });
      let followupPicker = null;
      ta.addEventListener('keydown', (e) => {
        if (followupPicker?.handleKeydown(e)) return;
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          const qText = ta.value.trim();
          if (qText) void send({ type: 'panel.askFollowup', tabId, lessonId: lesson.id, doubtId: d.id, question: qText, mode: fMode });
        }
      });

      const foot = document.createElement('div');
      foot.className = 'composer-foot';
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = 'Type @ for library · Alt+click an answer sentence for a nested doubt';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.textContent = 'Ask follow-up';
      btn.addEventListener('click', () => {
        const qText = ta.value.trim();
        if (qText) void send({ type: 'panel.askFollowup', tabId, lessonId: lesson.id, doubtId: d.id, question: qText, mode: fMode });
      });
      foot.append(hint, btn);
      comp.append(fModeBar, ta);
      followupPicker = attachAtPicker(ta, comp);
      comp.append(foot);
      container.appendChild(comp);
    }
  }

  const topicUI = globalThis.DSPanelTopics?.install({ send,
    getPayload: () => currentPayload, getTabId: () => currentPayload?.tab?.id ?? activeTabId,
    renderMarkdownInto });
  topicUI?.setRecentRefresh(() => void loadRecentLessons());
  const originParams = new URLSearchParams(location.search);
  if (originParams.get('originLesson') && originParams.get('originDoubtUid')) {
    void topicUI?.openSaved({ lessonId: originParams.get('originLesson'), doubtUid: originParams.get('originDoubtUid') });
  }

  const chatSourceUI = globalThis.DSPanelChatSources?.install({ send, getPayload: () => currentPayload, getTabId: () => currentPayload?.tab?.id ?? activeTabId });

  const copyUI = globalThis.DSPanelLessonReader?.install({ send, getPayload: () => currentPayload });

  function render() {
    if (globalThis.DSReading) DSReading.stable(renderBody);
    else renderBody();
    navigation?.afterRender();
  }

  function renderBody() {
    requestAnimationFrame(() => globalThis.DSFactCheck?.paint(document.body, currentPayload?.lesson, { onDismiss: quoteHash => void send({ type: 'panel.dismissFlag', lessonId: currentPayload?.lesson?.id, quoteHash }) }));
    const payload = currentPayload;
    const saved = saveInputs();

    if (!payload) {
      pageTitleEl.textContent = 'Connecting…';
      return;
    }

    topicUI?.update(payload);
    chatSourceUI?.update(payload);
    const tabId = payload.tab?.id ?? activeTabId;
    pageTitleEl.textContent = payload.tab?.title || payload.tab?.url || 'Open a page and Alt+click any sentence';
    let readerButton = $('reader-open');
    if (!readerButton) {
      readerButton = document.createElement('button');
      readerButton.id = 'reader-open';
      readerButton.textContent = 'Open PDF / Google Doc reader';
      readerButton.onclick = () => void send({ type: 'panel.readerOpen', tabId: activeTabId });
      pageTitleEl.after(readerButton);
    }
    readerButton.hidden = !/^https?:|^file:/.test(payload.tab?.url || '');

    globalThis.DSPictureCapture?.renderPanelPictures(payload.lesson);

    // Quickbar availability
    if (askWholeAnswerBtn) {
      const hasAiAnswers = Array.isArray(payload.aiAnswers) && payload.aiAnswers.length > 0;
      askWholeAnswerBtn.hidden = !hasAiAnswers;
      $('check-whole-answer-btn').hidden = !hasAiAnswers;
    }

    // Sync settings controls
    if (payload.settings) {
      $('fact-check-default').value = payload.settings.factCheckLevel || 'Notice';
      $('ask-fact-check-level').checked = payload.settings.askFactCheckLevel !== false;
      $('watch-lister-model').value = payload.settings.watchListerModel || 'haiku';
      $('watch-judge-model').value = payload.settings.watchJudgeModel || '';
      for (const [id, value] of [['watch-max-claims', payload.settings.watchMaxClaims ?? 12], ['watch-max-marks', payload.settings.watchMaxMarks ?? 3]]) if (document.activeElement !== $(id)) $(id).value = value;
      $('sandboxed-bash').checked = payload.settings.sandboxedBash === true;
      $('package-installs').checked = payload.settings.packageInstalls === true;
      $('internet-in-bash').checked = payload.settings.internetInBash === true;
      modelSelect.value = payload.settings.model || 'claude-sonnet-5-5';
      effortSelect.value = payload.settings.effort || '';
      if (panelLayoutSelect) panelLayoutSelect.value = payload.settings.panelLayout === 'copy' ? 'copy' : 'references';
      if (tokenBudgetInput && document.activeElement !== tokenBudgetInput) {
        tokenBudgetInput.value = String(payload.settings.doubtLogTokenBudget || 70000);
      }
      alwaysPanelToggle.checked = !!payload.settings.alwaysSidePanel;
      if (subagentsToggle) subagentsToggle.checked = payload.settings.subagents === true;
      if (crossLessonReadingToggle) {
        crossLessonReadingToggle.checked = payload.settings.crossLessonReading !== false;
      }
    }
    if (preferencesInput && typeof payload.preferences === 'string' && document.activeElement !== preferencesInput) {
      preferencesInput.value = payload.preferences;
    }

    // Lesson privacy badge & library drawer
    renderLibraryDrawer(payload.lesson);

    // Banners (helper errors, corrupt Lesson load error, backup recovery notice)
    bannersEl.textContent = '';
    if (payload.helperError) {
      const b = document.createElement('div');
      b.className = 'banner banner-error';
      const msg = document.createElement('span');
      msg.textContent = payload.helperError;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Reconnect';
      btn.addEventListener('click', () => void send({ type: 'panel.reconnect' }));
      b.append(msg, btn);
      bannersEl.appendChild(b);
    }
    if (payload.loadError) {
      const b = document.createElement('div');
      b.className = 'banner banner-error';
      const msg = document.createElement('span');
      msg.textContent = payload.loadError.message || 'Could not load the saved Lesson for this page.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Retry load';
      btn.addEventListener('click', () => void refreshState({ force: true }));
      b.append(msg, btn);
      bannersEl.appendChild(b);
    }
    if (payload.recoveredFromBackup) {
      const b = document.createElement('div');
      b.className = 'banner banner-warn';
      b.textContent = 'Recovered this Lesson from its rolling backup after an interrupted save.';
      bannersEl.appendChild(b);
    }

    // Extension-owned approvals (highest priority)
    renderApprovals(payload.approvals, payload.lesson);

    // Held doubts tray
    renderHeldTray(payload.lesson, tabId);

    // Panel-surfaced root draft
    let focusDraft = null;
    draftEl.textContent = '';
    const panelRootDraft = payload.draft && !payload.draft.parentId && payload.draft.surface === 'panel'
      ? payload.draft
      : null;

    if (panelRootDraft) {
      draftEl.hidden = false;
      const isBtwDraft = panelRootDraft.kind === 'btw' || panelRootDraft.mode === 'btw';
      const card = document.createElement('div');
      card.className = isBtwDraft ? 'card card-btw' : 'card';
      card.dataset.cardKind = 'draft';
      card.dataset.draftId = panelRootDraft.id;

      const head = document.createElement('div');
      head.className = 'card-head';
      const left = document.createElement('div');
      left.className = 'card-head-left';
      const lbl = document.createElement('span');
      lbl.className = 'card-label';
      lbl.textContent = isBtwDraft ? 'New /btw' : 'New doubt';
      left.appendChild(lbl);
      head.appendChild(left);

      const body = document.createElement('div');
      body.className = 'card-body';
      if (panelRootDraft.fallbackReason && REASON_COPY[panelRootDraft.fallbackReason]) {
        const note = document.createElement('div');
        note.className = 'reason-note';
        note.dataset.fallbackReason = panelRootDraft.fallbackReason;
        note.textContent = REASON_COPY[panelRootDraft.fallbackReason];
        body.appendChild(note);
      }
      body.appendChild(buildDraftComposer(panelRootDraft, tabId));
      card.append(head, buildAnchorBar(panelRootDraft.anchor), body);
      draftEl.appendChild(card);

      if (lastDraftId !== panelRootDraft.id) {
        focusDraft = { key: `draft:${panelRootDraft.id}`, caret: panelRootDraft.caret };
      }
      lastDraftId = panelRootDraft.id;
    } else {
      draftEl.hidden = true;
      lastDraftId = null;
    }

    // Active Doubts for current Lesson (exclude deleted & held)
    doubtsEl.textContent = '';
    const lesson = payload.lesson;
    const origin = globalThis.DSHandOff?.originLink(lesson);
    if (origin) doubtsEl.append(origin);
    const roots = (lesson?.doubts || []).filter((d) => !d.parent && d.status !== 'deleted' && d.status !== 'held');
    const heldCount = (lesson?.doubts || []).filter((d) => d.status === 'held').length;
    const missingSet = new Set(payload.missing || []);
    const surfaces = payload.surfaces || {};

    const sortedRoots = navigation ? navigation.order(roots, payload) : roots;

    for (const rootDoubt of sortedRoots) {
      const surf = surfaces[rootDoubt.id] || { surface: 'inline', reason: null };
      const isOnPanel = payload.settings?.alwaysSidePanel || surf.surface === 'panel';
      const isMissing = missingSet.has(rootDoubt.id);
      const isBtw = rootDoubt.kind === 'btw';

      const card = document.createElement('div');
      card.className = [
        'card',
        !isOnPanel ? 'card-inline-mirror' : '',
        isBtw ? 'card-btw' : '',
      ].filter(Boolean).join(' ');
      card.dataset.doubtId = rootDoubt.id;
      card.dataset.doubtKind = isBtw ? 'btw' : 'normal';
      card.dataset.surface = isOnPanel ? 'panel' : 'inline';

      const head = document.createElement('div');
      head.className = 'card-head';
      const left = document.createElement('div');
      left.className = 'card-head-left';
      const lbl = document.createElement('span');
      lbl.className = 'card-label';
      lbl.textContent = isBtw ? 'btw' : `Doubt ${labelOf(lesson, rootDoubt)}`;
      const ttl = document.createElement('span');
      ttl.className = 'card-title';
      ttl.dataset.doubtTitle = '1';
      ttl.textContent = shortTitleOf(rootDoubt);
      ttl.title = ttl.textContent;
      left.append(lbl, ttl);

      const actions = document.createElement('div');
      actions.className = 'card-actions';
      if (isOnPanel && !payload.settings?.alwaysSidePanel && !isMissing && !isBtw) {
        const inlineBtn = document.createElement('button');
        inlineBtn.type = 'button';
        inlineBtn.className = 'btn-tiny';
        inlineBtn.dataset.action = 'show-inline';
        inlineBtn.textContent = 'Show inline';
        inlineBtn.addEventListener('click', () => {
          void send({ type: 'panel.showInline', tabId, lessonId: lesson.id, doubtId: rootDoubt.id });
        });
        actions.appendChild(inlineBtn);
      } else if (!isOnPanel && !isBtw) {
        const tag = document.createElement('span');
        tag.className = 'hint';
        tag.textContent = 'Inline on page';
        actions.appendChild(tag);
      }

      if (isBtw) {
        const keepBtn = document.createElement('button');
        keepBtn.type = 'button';
        keepBtn.className = 'btn-primary btn-tiny';
        keepBtn.dataset.action = 'keep-btw';
        keepBtn.textContent = 'Keep';
        keepBtn.addEventListener('click', () => void send({ type: 'panel.keepBtw', tabId, lessonId: lesson.id, doubtId: rootDoubt.id }));

        const gotItBtn = document.createElement('button');
        gotItBtn.type = 'button';
        gotItBtn.className = 'btn-tiny';
        gotItBtn.dataset.action = 'close-btw';
        gotItBtn.textContent = 'Got it';
        gotItBtn.addEventListener('click', () => void send({ type: 'panel.closeBtw', lessonId: lesson.id, doubtId: rootDoubt.id }));

        const xBtn = document.createElement('button');
        xBtn.type = 'button';
        xBtn.className = 'btn-ghost btn-tiny';
        xBtn.dataset.action = 'close-btw';
        xBtn.setAttribute('aria-label', 'Close /btw');
        xBtn.textContent = '×';
        xBtn.addEventListener('click', () => void send({ type: 'panel.closeBtw', lessonId: lesson.id, doubtId: rootDoubt.id }));

        actions.append(keepBtn, gotItBtn, xBtn);
      } else {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-danger-ghost btn-tiny';
        delBtn.dataset.action = 'delete-doubt';
        delBtn.dataset.doubtId = rootDoubt.id;
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => void send({ type: 'panel.deleteDoubt', lessonId: lesson.id, doubtId: rootDoubt.id }));
        actions.appendChild(delBtn);
      }
      head.append(left, actions);

      const body = document.createElement('div');
      body.className = 'card-body';

      if (isOnPanel && surf.reason && REASON_COPY[surf.reason]) {
        const note = document.createElement('div');
        note.className = 'reason-note';
        note.dataset.fallbackReason = surf.reason;
        note.textContent = REASON_COPY[surf.reason];
        body.appendChild(note);
      }

      if (isMissing) {
        const det = document.createElement('details');
        det.className = 'passage-details';
        const sum = document.createElement('summary');
        sum.textContent = 'Passage not on page · View saved passage';
        const pq = document.createElement('div');
        pq.className = 'passage-quote-full';
        pq.textContent = rootDoubt.anchor?.paragraph || rootDoubt.anchor?.quote || '';
        det.append(sum, pq);
        body.appendChild(det);
      }

      renderTurnsAndChildren(body, lesson, rootDoubt, payload, tabId);
      card.append(head, buildAnchorBar(rootDoubt.anchor), body);
      doubtsEl.appendChild(card);
    }

    renderUndoToast(payload.undoToast || null);

    const hasAnything = !!(panelRootDraft || sortedRoots.length || heldCount > 0 || (payload.approvals || []).length);
    emptyEl.hidden = hasAnything;
    if (!hasAnything) void loadRecentLessons();

    restoreInputs(saved, focusDraft);
    copyUI?.update(payload);
    navigation?.sync();
  }

  async function loadRecentLessons() {
    const res = await send({ type: 'panel.listLessons', limit: 6 });
    if (!res?.ok || !Array.isArray(res.lessons) || !res.lessons.length) {
      recentEl.hidden = true;
      return;
    }
    if (topicUI) await topicUI.recent(recentEl, res.lessons);
  }

  // Quickbar actions
  $('check-whole-source-btn').addEventListener('click', () => { void send({ type: 'panel.checkWholeSource', tabId: currentPayload?.tab?.id }); });
  $('check-whole-answer-btn').addEventListener('click', () => { void send({ type: 'panel.checkWholeAnswer', tabId: currentPayload?.tab?.id }); });
  askWholeSourceBtn?.addEventListener('click', () => {
    const tabId = currentPayload?.tab?.id ?? activeTabId;
    if (tabId == null) return;
    void send({ type: 'panel.captureWholeSource', tabId });
  });

  askWholeAnswerBtn?.addEventListener('click', () => {
    const tabId = currentPayload?.tab?.id ?? activeTabId;
    if (tabId == null) return;
    void send({ type: 'panel.captureWholeAnswer', tabId });
  });

  askBtwBtn?.addEventListener('click', () => {
    const tabId = currentPayload?.tab?.id ?? activeTabId;
    if (tabId == null) return;
    void send({ type: 'panel.startBtwDraft', tabId, surface: 'panel' });
  });

  // Alt+click inside any panel Tutor answer opens a nested Doubt
  document.addEventListener('click', (e) => {
    if (!(e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0)) return;
    const answerEl = e.target instanceof Element ? e.target.closest('[data-ds-answer="1"]') : null;
    if (!answerEl || !currentPayload?.lesson) return;
    e.preventDefault();
    const hit = globalThis.DSText?.anchorAtPoint(e.clientX, e.clientY);
    if (!hit) return;
    const tabId = currentPayload.tab?.id ?? activeTabId;
    void send({
      type: 'panel.nestedDraft',
      tabId,
      lessonId: answerEl.dataset.lessonId,
      parentId: answerEl.dataset.doubtId,
      anchor: hit.anchor,
    });
  }, true);

  // Settings wiring
  settingsToggle.addEventListener('click', () => {
    const open = settingsDrawer.hidden;
    settingsDrawer.hidden = !open;
    settingsToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      void send({ type: 'panel.getPreferences' }).then((res) => {
        if (res?.ok && preferencesInput && document.activeElement !== preferencesInput) {
          preferencesInput.value = res.content || '';
        }
      });
    }
  });

  libraryToggleBtn?.addEventListener('click', () => {
    libraryOpen = !libraryOpen;
    renderLibraryDrawer(currentPayload?.lesson || null);
  });

  function pushSettings() {
    const budgetVal = Math.max(1000, Number(tokenBudgetInput?.value) || 70000);
    void send({
      type: 'panel.updateSettings',
      settings: {
        sandboxedBash: $('sandboxed-bash').checked,
        packageInstalls: $('package-installs').checked,
        internetInBash: $('internet-in-bash').checked,
        factCheckLevel: $('fact-check-default').value,
        askFactCheckLevel: $('ask-fact-check-level').checked,
        watchListerModel: $('watch-lister-model').value,
        watchJudgeModel: $('watch-judge-model').value,
        watchMaxClaims: Math.max(1, Math.min(100, Number($('watch-max-claims').value) || 12)),
        watchMaxMarks: Math.max(1, Math.min(20, Number($('watch-max-marks').value) || 3)),
        model: modelSelect.value,
        panelLayout: panelLayoutSelect?.value === 'copy' ? 'copy' : 'references',
        effort: effortSelect.value,
        doubtLogTokenBudget: budgetVal,
        alwaysSidePanel: alwaysPanelToggle.checked,
        crossLessonReading: crossLessonReadingToggle ? crossLessonReadingToggle.checked : true,
        subagents: subagentsToggle?.checked === true,
      },
    });
  }
  for (const id of ['sandboxed-bash', 'package-installs', 'internet-in-bash']) $(id).addEventListener('change', pushSettings);
  $('sandbox-diagnose').addEventListener('click', async () => {
    const output = $('sandbox-diagnostics');
    output.textContent = 'Checking pinned claude and bubblewrap…';
    const [res, commands] = await Promise.all([send({ type: 'panel.getDiagnostics' }), chrome.commands?.getAll?.().catch(() => []) || []]);
    if (!res?.ok) { output.textContent = res?.error || 'Helper unavailable. Run bash v2/helper/install.sh, then retry.'; return; }
    const shortcut = commands.find(c => c.name === 'ask-selection')?.shortcut;
    output.textContent = `Pinned claude: ${res.claude?.ok ? 'OK' : 'Unavailable / unsupported'} ${res.claude?.version || ''}\n${res.claude?.path || ''}\n/usr/bin/bwrap user namespaces: ${res.bwrap?.ok ? 'OK' : 'Unavailable'}\n${res.bwrap?.detail || ''}\nSelection shortcut: ${shortcut || 'Unbound. Set it at chrome://extensions/shortcuts'}\nAppArmor attachments: ${(res.attachments || []).join(', ') || 'None found'}\n${res.apparmorError || ''}\n${res.guidance || ''}\n${res.reason || 'Ready. Re-run after CLI or host upgrades.'}`;
    $('sandbox-profile').textContent = res.profile || '';
    $('sandbox-commands').textContent = res.commands || '';
  });
  for (const id of ['watch-lister-model', 'watch-judge-model', 'watch-max-claims', 'watch-max-marks']) $(id).addEventListener('change', pushSettings);
  $('fact-check-default').addEventListener('change', pushSettings);
  $('ask-fact-check-level').addEventListener('change', pushSettings);
  modelSelect.addEventListener('change', pushSettings);
  panelLayoutSelect?.addEventListener('change', pushSettings);
  effortSelect.addEventListener('change', pushSettings);
  tokenBudgetInput?.addEventListener('change', pushSettings);
  alwaysPanelToggle.addEventListener('change', pushSettings);
  crossLessonReadingToggle?.addEventListener('change', pushSettings);
  subagentsToggle?.addEventListener('change', pushSettings);

  preferencesSaveBtn?.addEventListener('click', async () => {
    preferencesSaveBtn.disabled = true;
    if (preferencesStatusEl) preferencesStatusEl.textContent = 'Saving…';
    const res = await send({ type: 'panel.savePreferences', content: preferencesInput?.value || '' });
    preferencesSaveBtn.disabled = false;
    if (preferencesStatusEl) {
      preferencesStatusEl.textContent = res?.ok ? 'Saved to preferences.md' : (res?.error || 'Save failed');
    }
  });

  // Live updates from background coordinator
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;
    navigation?.onMessage(msg, render);
    if (msg.type === 'ds.panelState') {
      if (msg.tabId != null) activeTabId = msg.tabId;
      currentPayload = msg.payload;
      render();
      return;
    }
    if (msg.type === 'ds.textDelta') {
      const lesson = currentPayload?.lesson;
      if (!lesson || lesson.id !== msg.lessonId) return;
      const d = lesson.doubts?.find((x) => x.id === msg.doubtId);
      const t = d?.turns?.find((x) => x.id === msg.turnId);
      if (t) t.a = msg.text;
      const aEl = document.querySelector(`[data-ds-answer="1"][data-doubt-id="${msg.doubtId}"][data-turn-id="${msg.turnId}"]`);
      if (aEl) {
        const growing = aEl.closest('[data-reading-card]') || aEl;
        if (globalThis.DSReading) DSReading.stable(() => renderMarkdownInto(aEl, msg.text), { growing });
        else renderMarkdownInto(aEl, msg.text);
      }
      return;
    }
    if (msg.type === 'ds.focusDoubt') {
      navigation?.focus(msg.doubtId);
      return;
    }
    if (msg.type === 'ds.focusHeld') {
      focusedHeldId = msg.doubtId;
      render();
      const item = document.querySelector(`[data-held-doubt-id="${msg.doubtId}"]`);
      item?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
  });

  async function refreshState({ force = false } = {}) {
    let tabInfo = null;
    try {
      if (chrome.tabs?.query) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && !tab.url?.startsWith(`${location.origin}/panel.html`)) {
          activeTabId = tab.id;
          tabInfo = { url: tab.url, title: tab.title, windowId: tab.windowId };
          if (/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\//.test(tab.url || '') && !openedReaderTabs.has(tab.id)) {
            openedReaderTabs.add(tab.id);
            void send({ type: 'panel.readerOpen', tabId: tab.id });
          }
        }
      }
    } catch {}
    const res = await send({ type: 'panel.getState', tabId: activeTabId, tabInfo, force });
    if (res?.ok && res.payload) {
      currentPayload = res.payload;
      render();
    }
  }

  if (chrome.tabs?.onActivated) {
    chrome.tabs.onActivated.addListener(({ tabId }) => {
      chrome.tabs.get?.(tabId).then((t) => {
        if (t?.url?.startsWith(`${location.origin}/panel.html`)) return;
        activeTabId = tabId;
        void refreshState();
      }).catch(() => {
        activeTabId = tabId;
        void refreshState();
      });
    });
  }
  if (chrome.tabs?.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (tabId === activeTabId && (info.url || info.title)) void refreshState();
    });
  }

  // Picture Anchors: Picture / Snip buttons and saved-picture previews (picture-capture.js).
  globalThis.DSPictureCapture?.installPanel({ quickbar: $('quickbar'), send, getTabId: () => activeTabId });
  globalThis.DSPictureCapture?.setPanelRerender(() => render());

  void refreshState();
})();
