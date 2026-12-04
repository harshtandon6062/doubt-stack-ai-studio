// Doubt Stack v2 extension-owned side panel UI.
// Authoritative home for:
//   - All tool approval prompts (Allow once / Deny -> permission.reply with requestId)
//   - Seamless fallback drafts & Doubts moved from clipped, removing, unmounted, editor, or canvas pages
//   - "Always use side panel" setting, Tutor model/effort settings, and full Lesson history
(() => {
  const $ = (id) => document.getElementById(id);

  const pageTitleEl = $('page-title');
  const settingsToggle = $('settings-toggle');
  const settingsDrawer = $('settings-drawer');
  const modelSelect = $('model-select');
  const effortSelect = $('effort-select');
  const tokenBudgetInput = $('token-budget-input');
  const alwaysPanelToggle = $('always-panel-toggle');
  const preferencesInput = $('preferences-input');
  const preferencesSaveBtn = $('preferences-save');
  const preferencesStatusEl = $('preferences-status');
  const bannersEl = $('banners');
  const approvalsEl = $('approvals-section');
  const draftEl = $('draft-section');
  const doubtsEl = $('doubts-section');
  const emptyEl = $('empty-section');
  const recentEl = $('recent-lessons');

  let activeTabId = null;
  let currentPayload = null;
  let lastDraftId = null;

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
    } catch {}
    for (const part of text.split(/\n{2,}/)) {
      const p = document.createElement('p');
      p.textContent = part;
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
    tag.className = 'mode-tag';
    tag.dataset.modeTag = norm;
    tag.textContent = formatModeTag(norm);
    return tag;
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

  function buildDraftComposer(draft, tabId) {
    const wrap = document.createElement('div');
    wrap.className = 'composer';
    let draftMode = normalizeMode(draft.mode);

    const modeBar = document.createElement('div');
    modeBar.className = 'composer-mode-bar';
    const modeTag = buildModeTag(draftMode);
    const toggleLbl = document.createElement('label');
    toggleLbl.className = 'mode-toggle';
    const toggleCb = document.createElement('input');
    toggleCb.type = 'checkbox';
    toggleCb.dataset.action = 'toggle-mode';
    toggleCb.checked = draftMode === 'thread';
    toggleCb.disabled = !!draft.submitting;
    toggleCb.addEventListener('change', () => {
      draftMode = toggleCb.checked ? 'thread' : 'full';
      modeTag.dataset.modeTag = draftMode;
      modeTag.textContent = formatModeTag(draftMode);
      void send({ type: 'panel.draftUpdate', tabId, draftId: draft.id, mode: draftMode });
    });
    const toggleTxt = document.createElement('span');
    toggleTxt.textContent = 'Only this thread';
    toggleLbl.append(toggleCb, toggleTxt);
    modeBar.append(modeTag, toggleLbl);

    const ta = document.createElement('textarea');
    ta.dataset.inputKey = `draft:${draft.id}`;
    ta.placeholder = draft.parentId
      ? 'Ask a nested doubt about this sentence… (Enter to ask)'
      : 'What’s unclear here? (Enter to ask, Shift+Enter for newline)';
    ta.value = draft.text || '';
    ta.disabled = !!draft.submitting;
    ta.addEventListener('input', () => {
      void send({
        type: 'panel.draftUpdate',
        tabId,
        draftId: draft.id,
        text: ta.value,
        caret: { start: ta.selectionStart, end: ta.selectionEnd },
      });
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!draft.submitting) void send({ type: 'panel.askDraft', tabId, question: ta.value, mode: draftMode });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void send({ type: 'panel.draftCancel', tabId, draftId: draft.id });
      }
    });

    const foot = document.createElement('div');
    foot.className = 'composer-foot';
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = draft.submitting ? 'Starting…' : 'Enter to ask · Esc to cancel';

    const btns = document.createElement('div');
    btns.className = 'card-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-ghost';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.disabled = !!draft.submitting;
    cancelBtn.addEventListener('click', () => void send({ type: 'panel.draftCancel', tabId, draftId: draft.id }));

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'btn-primary';
    askBtn.textContent = draft.submitting ? 'Asking…' : 'Ask';
    askBtn.disabled = !!draft.submitting;
    askBtn.addEventListener('click', () => void send({ type: 'panel.askDraft', tabId, question: ta.value, mode: draftMode }));

    btns.append(cancelBtn, askBtn);
    foot.append(hint, btns);
    wrap.append(modeBar, ta, foot);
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
        : `The Tutor wants to run ${a.tool}:`;

      card.append(title, detail);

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
      allowBtn.textContent = 'Allow once';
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

  function renderTurnsAndChildren(container, lesson, d, payload, tabId) {
    const followupDrafts = payload.followupDrafts || {};
    const nestedDraft = payload.draft && payload.draft.parentId === d.id && payload.draft.surface === 'panel'
      ? payload.draft
      : null;
    const busy = (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming');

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
      if (turn.a) renderMarkdownInto(aEl, turn.a);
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

    const kids = (lesson.doubts || []).filter((x) => x.parent === d.id);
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
        lbl.textContent = `Doubt ${labelOf(lesson, kid)}`;
        const q = document.createElement('span');
        q.className = 'card-quote';
        q.textContent = `“${kid.anchor?.quote || ''}”`;
        left.append(lbl, q);
        kh.appendChild(left);

        const kb = document.createElement('div');
        kb.className = 'card-body';
        renderTurnsAndChildren(kb, lesson, kid, payload, tabId);
        kc.append(kh, kb);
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
        lbl.textContent = 'Nested doubt';
        const q = document.createElement('span');
        q.className = 'card-quote';
        q.textContent = `“${nestedDraft.anchor?.quote || ''}”`;
        left.append(lbl, q);
        dh.appendChild(left);
        const db = document.createElement('div');
        db.className = 'card-body';
        db.appendChild(buildDraftComposer(nestedDraft, tabId));
        dc.append(dh, db);
        nestedWrap.appendChild(dc);
      }
      container.appendChild(nestedWrap);
    }

    if (!busy) {
      const comp = document.createElement('div');
      comp.className = 'composer';
      let fMode = normalizeMode(followupDrafts[d.id]?.mode || defaultModeForDoubt(d));

      const fModeBar = document.createElement('div');
      fModeBar.className = 'composer-mode-bar';
      const fModeTag = buildModeTag(fMode);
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
      fModeBar.append(fModeTag, fToggleLbl);

      const ta = document.createElement('textarea');
      ta.dataset.inputKey = `followup:${d.id}`;
      ta.placeholder = 'Ask a follow-up…';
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
      ta.addEventListener('keydown', (e) => {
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
      hint.textContent = 'Alt+click an answer sentence for a nested doubt';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.textContent = 'Ask follow-up';
      btn.addEventListener('click', () => {
        const qText = ta.value.trim();
        if (qText) void send({ type: 'panel.askFollowup', tabId, lessonId: lesson.id, doubtId: d.id, question: qText, mode: fMode });
      });
      foot.append(hint, btn);
      comp.append(fModeBar, ta, foot);
      container.appendChild(comp);
    }
  }

  function render() {
    const payload = currentPayload;
    const saved = saveInputs();

    if (!payload) {
      pageTitleEl.textContent = 'Connecting…';
      return;
    }

    const tabId = payload.tab?.id ?? activeTabId;
    pageTitleEl.textContent = payload.tab?.title || payload.tab?.url || 'Open a page and Alt+click any sentence';

    // Sync settings controls
    if (payload.settings) {
      modelSelect.value = payload.settings.model || 'claude-sonnet-5-5';
      effortSelect.value = payload.settings.effort || '';
      if (tokenBudgetInput && document.activeElement !== tokenBudgetInput) {
        tokenBudgetInput.value = String(payload.settings.doubtLogTokenBudget || 70000);
      }
      alwaysPanelToggle.checked = !!payload.settings.alwaysSidePanel;
    }
    if (preferencesInput && typeof payload.preferences === 'string' && document.activeElement !== preferencesInput) {
      preferencesInput.value = payload.preferences;
    }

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

    // Panel-surfaced root draft
    let focusDraft = null;
    draftEl.textContent = '';
    const panelRootDraft = payload.draft && !payload.draft.parentId && payload.draft.surface === 'panel'
      ? payload.draft
      : null;

    if (panelRootDraft) {
      draftEl.hidden = false;
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.cardKind = 'draft';
      card.dataset.draftId = panelRootDraft.id;

      const head = document.createElement('div');
      head.className = 'card-head';
      const left = document.createElement('div');
      left.className = 'card-head-left';
      const lbl = document.createElement('span');
      lbl.className = 'card-label';
      lbl.textContent = 'New doubt';
      const q = document.createElement('span');
      q.className = 'card-quote';
      q.textContent = `“${panelRootDraft.anchor?.quote || ''}”`;
      left.append(lbl, q);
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
      card.append(head, body);
      draftEl.appendChild(card);

      if (lastDraftId !== panelRootDraft.id) {
        focusDraft = { key: `draft:${panelRootDraft.id}`, caret: panelRootDraft.caret };
      }
      lastDraftId = panelRootDraft.id;
    } else {
      draftEl.hidden = true;
      lastDraftId = null;
    }

    // Doubts for current Lesson
    doubtsEl.textContent = '';
    const lesson = payload.lesson;
    const roots = (lesson?.doubts || []).filter((d) => !d.parent);
    const missingSet = new Set(payload.missing || []);
    const surfaces = payload.surfaces || {};

    // Put panel-surfaced Doubts first, then inline-surfaced Doubts as a browseable archive.
    const sortedRoots = [...roots].sort((a, b) => {
      const aPanel = surfaces[a.id]?.surface === 'panel' || payload.settings?.alwaysSidePanel ? 0 : 1;
      const bPanel = surfaces[b.id]?.surface === 'panel' || payload.settings?.alwaysSidePanel ? 0 : 1;
      if (aPanel !== bPanel) return aPanel - bPanel;
      return (a.seq || 0) - (b.seq || 0);
    });

    for (const rootDoubt of sortedRoots) {
      const surf = surfaces[rootDoubt.id] || { surface: 'inline', reason: null };
      const isOnPanel = payload.settings?.alwaysSidePanel || surf.surface === 'panel';
      const isMissing = missingSet.has(rootDoubt.id);

      const card = document.createElement('div');
      card.className = isOnPanel ? 'card' : 'card card-inline-mirror';
      card.dataset.doubtId = rootDoubt.id;
      card.dataset.surface = isOnPanel ? 'panel' : 'inline';

      const head = document.createElement('div');
      head.className = 'card-head';
      const left = document.createElement('div');
      left.className = 'card-head-left';
      const lbl = document.createElement('span');
      lbl.className = 'card-label';
      lbl.textContent = `Doubt ${labelOf(lesson, rootDoubt)}`;
      const q = document.createElement('span');
      q.className = 'card-quote';
      q.textContent = `“${rootDoubt.anchor?.quote || ''}”`;
      q.title = rootDoubt.anchor?.quote || '';
      left.append(lbl, q);

      const actions = document.createElement('div');
      actions.className = 'card-actions';
      if (isOnPanel && !payload.settings?.alwaysSidePanel && !isMissing) {
        const inlineBtn = document.createElement('button');
        inlineBtn.type = 'button';
        inlineBtn.dataset.action = 'show-inline';
        inlineBtn.textContent = 'Show inline';
        inlineBtn.addEventListener('click', () => {
          void send({ type: 'panel.showInline', tabId, lessonId: lesson.id, doubtId: rootDoubt.id });
        });
        actions.appendChild(inlineBtn);
      } else if (!isOnPanel) {
        const tag = document.createElement('span');
        tag.className = 'hint';
        tag.textContent = 'Inline on page';
        actions.appendChild(tag);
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
      card.append(head, body);
      doubtsEl.appendChild(card);
    }

    const hasAnything = !!(panelRootDraft || sortedRoots.length || (payload.approvals || []).length);
    emptyEl.hidden = hasAnything;
    if (!hasAnything) void loadRecentLessons();

    restoreInputs(saved, focusDraft);
  }

  async function loadRecentLessons() {
    const res = await send({ type: 'panel.listLessons', limit: 6 });
    if (!res?.ok || !Array.isArray(res.lessons) || !res.lessons.length) {
      recentEl.hidden = true;
      return;
    }
    recentEl.hidden = false;
    recentEl.textContent = '';
    const title = document.createElement('div');
    title.className = 'recent-title';
    title.textContent = 'Recent lessons';
    recentEl.appendChild(title);
    for (const l of res.lessons) {
      const a = document.createElement('a');
      a.className = 'recent-item';
      a.href = l.url || '#';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const name = document.createElement('span');
      name.textContent = l.title || l.url;
      const cnt = document.createElement('span');
      cnt.className = 'hint';
      cnt.textContent = `${l.doubts || 0} ${l.doubts === 1 ? 'doubt' : 'doubts'}`;
      a.append(name, cnt);
      recentEl.appendChild(a);
    }
  }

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

  function pushSettings() {
    const budgetVal = Math.max(1000, Number(tokenBudgetInput?.value) || 70000);
    void send({
      type: 'panel.updateSettings',
      settings: {
        model: modelSelect.value,
        effort: effortSelect.value,
        doubtLogTokenBudget: budgetVal,
        alwaysSidePanel: alwaysPanelToggle.checked,
      },
    });
  }
  modelSelect.addEventListener('change', pushSettings);
  effortSelect.addEventListener('change', pushSettings);
  tokenBudgetInput?.addEventListener('change', pushSettings);
  alwaysPanelToggle.addEventListener('change', pushSettings);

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
      if (aEl) renderMarkdownInto(aEl, msg.text);
      return;
    }
    if (msg.type === 'ds.focusDoubt') {
      const card = document.querySelector(`[data-doubt-id="${msg.doubtId}"]`);
      card?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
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

  void refreshState();
})();
