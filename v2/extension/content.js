// Doubt Stack v2 content script.
// Runs in all frames (including nested srcdoc / about:blank frames).
// Security:
//   - Installs ZERO window.addEventListener('message', ...) listeners (immune to forged postMessage).
//   - Never receives tool requestId or renders Allow/Deny controls.
// Reliability & fallback:
//   - Alt+click captures sentence without navigating links.
//   - Code editors (Monaco, CodeMirror, Ace) and <canvas> route directly to side panel.
//   - Clipped/overflowing containers automatically move cards to side panel with live draft/stream intact.
//   - Host DOM removals: reinserts promptly 1-4x restoring typed text + caret;
//     on the 5th removal within 30s, automatically moves card to side panel.
//   - Unmounted passages report missing -> auto-fallback to panel; remounted rows restore inline cleanly.
(() => {
  if (globalThis.__doubtStackV2Content) return;
  if (location.protocol === 'chrome-extension:') return;
  globalThis.__doubtStackV2Content = true;

  const T = globalThis.DSText;
  const S = globalThis.DSSurface;
  const C = globalThis.DSShadowCard;
  const U = globalThis.DSSourceUrl;
  if (!T || !S || !C) return;

  const REMOVAL_LIMIT = 5;
  const REMOVAL_WINDOW_MS = 30_000;

  let myFrameId = window === window.top ? 0 : null;
  let currentPayload = null;
  let pendingRange = null;
  let pendingBlock = null;
  let lastSourceKey = U ? U.normalizeSourceUrl(location.href) : location.href;
  let lastReportedMarksKey = '';

  // Root-level anchored ranges in this frame: doubtId -> { range, block }
  const anchorRanges = new Map();
  // Mounted inline Shadow DOM cards: key ('draft' | `doubt:${doubtId}`) -> entry
  const mountedCards = new Map();
  // Rolling removal timestamps per card key (persists across re-renders)
  const removalHistory = new Map();

  let internalDomOp = 0;

  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  function extractPageText() {
    const clone = document.body ? document.body.cloneNode(true) : null;
    if (!clone) return '';
    for (const el of clone.querySelectorAll('doubt-stack-slot, [data-ds-ui], script, style, noscript, template')) {
      el.remove();
    }
    return String(clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 120_000);
  }

  function updateHighlights() {
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    const base = [];
    const active = [];
    const openState = currentPayload?.openState || {};
    for (const [did, rec] of anchorRanges.entries()) {
      if (!T.rangeAlive(rec.range)) continue;
      if (openState[did] !== false) active.push(rec.range);
      else base.push(rec.range);
    }
    if (base.length) CSS.highlights.set('doubtstack', new Highlight(...base));
    else CSS.highlights.delete('doubtstack');

    if (active.length) CSS.highlights.set('doubtstack-active', new Highlight(...active));
    else CSS.highlights.delete('doubtstack-active');

    if (pendingRange && T.rangeAlive(pendingRange) && currentPayload?.draft && !currentPayload.draft.parentId && currentPayload.draft.surface === 'inline') {
      CSS.highlights.set('doubtstack-pending', new Highlight(pendingRange));
    } else {
      CSS.highlights.delete('doubtstack-pending');
    }
  }

  function unmountCard(key) {
    const entry = mountedCards.get(key);
    if (!entry) return;
    mountedCards.delete(key);
    try { entry.resizeObs?.disconnect(); } catch {}
    internalDomOp++;
    try {
      if (entry.host.isConnected) entry.host.remove();
    } finally {
      internalDomOp--;
    }
  }

  function clearAllMounted() {
    for (const key of [...mountedCards.keys()]) unmountCard(key);
    anchorRanges.clear();
    removalHistory.clear();
    lastReportedMarksKey = '';
    updateHighlights();
  }

  function triggerOverflowFallback(entry) {
    if (!entry || entry.fallingBack) return;
    entry.fallingBack = true;
    const snap = entry.card.captureDraftState();
    const key = entry.key;
    unmountCard(key);
    if (entry.kind === 'draft') {
      void send({
        type: 'cs.fallbackToPanel',
        target: 'draft',
        draftText: snap.draftText,
        caret: snap.caret,
        reason: 'clipped',
      });
    } else {
      const fRec = snap.followupByDoubt[entry.doubtId];
      void send({
        type: 'cs.fallbackToPanel',
        lessonId: entry.lessonId,
        doubtId: entry.doubtId,
        draftText: snap.draftText,
        caret: snap.caret,
        followupText: fRec?.text,
        followupCaret: fRec?.caret,
        reason: 'clipped',
      });
    }
  }

  function checkOverflowSoon(entry) {
    requestAnimationFrame(() => {
      if (!mountedCards.has(entry.key) || !entry.host.isConnected) return;
      const spill = S.spillsOut(entry.host);
      if (spill) triggerOverflowFallback(entry);
    });
  }

  function makeCardCallbacks() {
    return {
      onDraftInput: (draftId, text, caret) => {
        void send({ type: 'cs.draftUpdate', draftId, text, caret });
      },
      onDraftMode: (draftId, mode) => {
        void send({ type: 'cs.draftUpdate', draftId, mode });
      },
      onDraftCancel: (draftId) => {
        pendingRange = null;
        pendingBlock = null;
        void send({ type: 'cs.draftCancel', draftId });
      },
      onDraftAsk: (draftId, text, mode) => {
        void send({ type: 'cs.askDraft', draftId, text, question: text, mode });
      },
      onMoveDraftToPanel: ({ draftId, draftText, caret }) => {
        void send({
          type: 'cs.fallbackToPanel',
          target: 'draft',
          draftId,
          draftText,
          caret,
          reason: 'manual',
          fromGesture: true,
        });
      },
      onMoveDoubtToPanel: ({ lessonId, doubtId, draftText, caret, followupText, followupCaret }) => {
        void send({
          type: 'cs.fallbackToPanel',
          lessonId,
          doubtId,
          draftText,
          caret,
          followupText,
          followupCaret,
          reason: 'manual',
          fromGesture: true,
        });
      },
      onToggleOpen: (lessonId, doubtId, open) => {
        void send({ type: 'cs.toggleOpen', lessonId, doubtId, open });
      },
      onFollowupInput: (lessonId, doubtId, text, caret) => {
        void send({ type: 'cs.followupDraftUpdate', lessonId, doubtId, text, caret });
      },
      onFollowupMode: (lessonId, doubtId, mode) => {
        void send({ type: 'cs.followupDraftUpdate', lessonId, doubtId, mode });
      },
      onAskFollowup: (lessonId, doubtId, question, mode) => {
        void send({ type: 'cs.askFollowup', lessonId, doubtId, question, mode });
      },
      onRetryTurn: (lessonId, doubtId, turnId) => {
        void send({ type: 'cs.retryTurn', lessonId, doubtId, turnId });
      },
      onStopTurn: (lessonId, doubtId) => {
        void send({ type: 'cs.stopTurn', lessonId, doubtId });
      },
      onOpenPanel: () => {
        void send({ type: 'cs.openPanel' });
      },
      onNestedCapture: ({ lessonId, parentId, anchor }) => {
        void send({
          type: 'cs.capture',
          lessonId,
          parentId,
          anchor,
          surface: 'inline',
          source: { url: location.href, title: document.title || location.href },
          pageText: '',
        });
      },
    };
  }

  function ensureMountedEntry(key, meta) {
    let entry = mountedCards.get(key);
    if (!entry) {
      const card = C.createCardHost(makeCardCallbacks());
      entry = { key, card, host: card.host, fallingBack: false, ...meta };
      if (typeof ResizeObserver === 'function') {
        entry.resizeObs = new ResizeObserver(() => {
          if (!mountedCards.has(key) || !entry.host.isConnected) return;
          const spill = S.spillsOut(entry.host);
          if (spill) triggerOverflowFallback(entry);
        });
        try { entry.resizeObs.observe(entry.host); } catch {}
      }
      mountedCards.set(key, entry);
    } else {
      Object.assign(entry, meta);
    }
    return entry;
  }

  function resolveBlockForDraft(draft) {
    if (pendingBlock && pendingBlock.isConnected) return pendingBlock;
    if (pendingRange && T.rangeAlive(pendingRange)) {
      const res = S.resolvePlacementBlock(pendingRange);
      if (res.block) {
        pendingBlock = res.block;
        return res.block;
      }
    }
    if (draft?.anchor?.quote) {
      const idx = T.pageIndex(document.body);
      const r = T.findQuote(idx, draft.anchor.quote, draft.anchor.prefix);
      if (r) {
        pendingRange = r;
        const res = S.resolvePlacementBlock(r);
        if (res.block) {
          pendingBlock = res.block;
          return res.block;
        }
      }
    }
    return null;
  }

  function reanchorDoubts({ reportStatus = false } = {}) {
    const lesson = currentPayload?.lesson;
    if (!lesson || !document.body) {
      anchorRanges.clear();
      updateHighlights();
      return;
    }

    const roots = (lesson.doubts || []).filter((d) => !d.parent);
    let idx = null;
    const found = [];
    const missing = [];

    for (const d of roots) {
      const existing = anchorRanges.get(d.id);
      if (existing && T.rangeAlive(existing.range) && existing.block?.isConnected) {
        found.push(d.id);
        continue;
      }
      if (!idx) idx = T.pageIndex(document.body);
      const r = T.findQuote(idx, d.anchor?.quote, d.anchor?.prefix);
      if (r) {
        const res = S.resolvePlacementBlock(r);
        if (res.block) {
          anchorRanges.set(d.id, { range: r, block: res.block });
          found.push(d.id);
          continue;
        }
      }
      anchorRanges.delete(d.id);
      missing.push(d.id);
    }

    // Prune anchors for Doubts no longer in this Lesson
    const rootIds = new Set(roots.map((d) => d.id));
    for (const did of [...anchorRanges.keys()]) {
      if (!rootIds.has(did)) anchorRanges.delete(did);
    }

    updateHighlights();

    if (reportStatus && roots.length > 0) {
      const marksKey = `${lesson.id}|f:${found.join(',')}|m:${missing.join(',')}`;
      if (marksKey !== lastReportedMarksKey) {
        lastReportedMarksKey = marksKey;
        // Flush any live followup/nested draft before reporting a disappeared inline Doubt as missing.
        for (const did of missing) {
          const entry = mountedCards.get(`doubt:${did}`);
          if (entry) {
            const snap = entry.card.captureDraftState();
            const fRec = snap.followupByDoubt[did];
            if (fRec?.text) {
              void send({ type: 'cs.followupDraftUpdate', lessonId: lesson.id, doubtId: did, text: fRec.text, caret: fRec.caret });
            }
            if (snap.draftText !== undefined && currentPayload?.draft) {
              void send({ type: 'cs.draftUpdate', draftId: currentPayload.draft.id, text: snap.draftText, caret: snap.caret });
            }
            unmountCard(`doubt:${did}`);
          }
        }
        void send({ type: 'cs.marksStatus', found, missing });
      }
    }
  }

  function syncMountedCards() {
    const payload = currentPayload;
    if (!payload) {
      clearAllMounted();
      return;
    }

    const desiredKeys = new Set();
    const alwaysPanel = !!payload.settings?.alwaysSidePanel;
    const lesson = payload.lesson;
    const draft = payload.draft;

    // 1. Root inline draft (belongs only to the frame where the user captured it)
    const draftInThisFrame = draft && !draft.parentId && !alwaysPanel && draft.surface === 'inline'
      && (myFrameId == null || draft.frameId == null || draft.frameId === myFrameId);

    if (draftInThisFrame) {
      const block = resolveBlockForDraft(draft);
      if (block && block.isConnected) {
        const key = 'draft';
        desiredKeys.add(key);
        const entry = ensureMountedEntry(key, { kind: 'draft', draftId: draft.id, block });
        internalDomOp++;
        try {
          S.placeHost(block, entry.host);
        } finally {
          internalDomOp--;
        }
        entry.card.renderDraftCard(draft, { dark: S.pageIsDark(block), autoFocus: true });
        checkOverflowSoon(entry);
      } else {
        // Passage disappeared before draft finished mounting -> move to panel
        void send({ type: 'cs.fallbackToPanel', target: 'draft', draftText: draft.text || '', caret: draft.caret, reason: 'unmounted' });
      }
    }

    // 2. Root inline Doubts anchored in this frame
    if (lesson && !alwaysPanel) {
      const surfaces = payload.surfaces || {};
      const openMap = payload.openState || {};
      const roots = (lesson.doubts || []).filter((d) => !d.parent);

      for (const rootDoubt of roots) {
        const surf = surfaces[rootDoubt.id];
        if (surf && surf.surface === 'panel') continue;
        const anchorRec = anchorRanges.get(rootDoubt.id);
        if (!anchorRec || !anchorRec.block?.isConnected) continue;

        const key = `doubt:${rootDoubt.id}`;
        desiredKeys.add(key);
        const entry = ensureMountedEntry(key, {
          kind: 'doubt',
          lessonId: lesson.id,
          doubtId: rootDoubt.id,
          block: anchorRec.block,
        });
        internalDomOp++;
        try {
          S.placeHost(anchorRec.block, entry.host);
        } finally {
          internalDomOp--;
        }

        // Attach nested draft if its parent belongs to this root Doubt's subtree.
        let subtreeDraft = null;
        if (draft && draft.parentId && draft.lessonId === lesson.id && draft.surface === 'inline') {
          let cur = lesson.doubts.find((x) => x.id === draft.parentId);
          while (cur && cur.parent) cur = lesson.doubts.find((x) => x.id === cur.parent);
          if (cur && cur.id === rootDoubt.id) subtreeDraft = draft;
        }

        entry.card.renderDoubtCard(lesson, rootDoubt, {
          dark: S.pageIsDark(anchorRec.block),
          open: openMap[rootDoubt.id] !== false,
          draft: subtreeDraft,
          followupDrafts: payload.followupDrafts || {},
          approvalNotices: payload.approvalNotices || {},
        });
        checkOverflowSoon(entry);
      }
    }

    // 3. Unmount cards no longer desired inline
    for (const key of [...mountedCards.keys()]) {
      if (!desiredKeys.has(key)) unmountCard(key);
    }

    updateHighlights();
  }

  // ---------- Removal recovery (1-4x reinsert; 5th in 30s -> automatic panel fallback) ----------
  function handleDisconnectedCards() {
    const now = Date.now();
    for (const [key, entry] of [...mountedCards.entries()]) {
      if (entry.host.isConnected) continue;
      if (entry.fallingBack) continue;

      const list = (removalHistory.get(key) || []).filter((t) => now - t <= REMOVAL_WINDOW_MS);
      list.push(now);
      removalHistory.set(key, list);

      // Snapshot live editor text & caret right away!
      const savedInputs = entry.card.saveInputs();
      const snap = entry.card.captureDraftState();

      if (list.length >= REMOVAL_LIMIT) {
        // 5th removal within 30s: stop fighting host and move cleanly to side panel!
        entry.fallingBack = true;
        removalHistory.delete(key);
        unmountCard(key);
        if (entry.kind === 'draft') {
          void send({
            type: 'cs.fallbackToPanel',
            target: 'draft',
            draftText: snap.draftText,
            caret: snap.caret,
            reason: 'removed',
          });
        } else {
          const fRec = snap.followupByDoubt[entry.doubtId];
          void send({
            type: 'cs.fallbackToPanel',
            lessonId: entry.lessonId,
            doubtId: entry.doubtId,
            draftText: snap.draftText,
            caret: snap.caret,
            followupText: fRec?.text,
            followupCaret: fRec?.caret,
            reason: 'removed',
          });
        }
        continue;
      }

      // Removals 1-4: find anchor block (re-anchoring if host replaced it) and reinsert promptly!
      let block = entry.block;
      if (!block || !block.isConnected) {
        if (entry.kind === 'draft' && currentPayload?.draft) {
          block = resolveBlockForDraft(currentPayload.draft);
        } else if (entry.kind === 'doubt') {
          reanchorDoubts({ reportStatus: false });
          block = anchorRanges.get(entry.doubtId)?.block || null;
        }
      }

      if (block && block.isConnected) {
        entry.block = block;
        internalDomOp++;
        try {
          S.placeHost(block, entry.host);
        } finally {
          internalDomOp--;
        }
        entry.card.restoreInputs(savedInputs);
      } else {
        // The anchored passage itself was removed from DOM -> move to side panel!
        entry.fallingBack = true;
        unmountCard(key);
        if (entry.kind === 'draft') {
          void send({
            type: 'cs.fallbackToPanel',
            target: 'draft',
            draftText: snap.draftText,
            caret: snap.caret,
            reason: 'unmounted',
          });
        } else {
          const fRec = snap.followupByDoubt[entry.doubtId];
          void send({
            type: 'cs.fallbackToPanel',
            lessonId: entry.lessonId,
            doubtId: entry.doubtId,
            draftText: snap.draftText,
            caret: snap.caret,
            followupText: fRec?.text,
            followupCaret: fRec?.caret,
            reason: 'unmounted',
          });
          reanchorDoubts({ reportStatus: true });
        }
      }
    }
  }

  let reanchorTimer = null;
  function scheduleReanchor() {
    clearTimeout(reanchorTimer);
    reanchorTimer = setTimeout(() => {
      reanchorDoubts({ reportStatus: true });
      syncMountedCards();
    }, 120);
  }

  if (typeof MutationObserver === 'function' && document.documentElement) {
    const domObs = new MutationObserver((records) => {
      if (internalDomOp > 0) return;
      let removedCheckNeeded = false;
      let otherMutation = false;
      for (const r of records) {
        if (r.type !== 'childList') continue;
        for (const n of r.removedNodes) {
          if (n.nodeType === 1 && (n.tagName === 'DOUBT-STACK-SLOT' || n.querySelector?.('doubt-stack-slot'))) {
            removedCheckNeeded = true;
          } else {
            otherMutation = true;
          }
        }
        if (r.addedNodes.length) otherMutation = true;
      }
      if (removedCheckNeeded) handleDisconnectedCards();
      if (otherMutation && currentPayload?.lesson?.doubts?.length) scheduleReanchor();
    });
    domObs.observe(document.documentElement, { childList: true, subtree: true });
  }

  // ---------- Capture helpers (Alt+click & Selection) ----------
  function captureFromUnsupportedSurface(target, reason) {
    const selText = T.norm(document.getSelection()?.toString() || '');
    const container = target?.closest?.(S.EDITOR_SELECTOR) || target?.closest?.('canvas') || target;
    let quote = selText;
    if (!quote && container) {
      if (reason === 'canvas') {
        quote = T.norm(container.getAttribute?.('aria-label') || container.title || 'Canvas graphic');
      } else {
        quote = T.norm(container.innerText || container.textContent || '').slice(0, 180) || 'Code editor selection';
      }
    }
    pendingRange = null;
    pendingBlock = null;
    void send({
      type: 'cs.capture',
      surface: 'panel',
      fallbackReason: reason,
      anchor: {
        kind: reason,
        quote: quote || (reason === 'canvas' ? 'Canvas graphic' : 'Code editor'),
        prefix: '',
        after: '',
        paragraph: quote.slice(0, 6000),
        how: reason,
        tag: container?.tagName?.toLowerCase() || 'div',
      },
      source: { url: location.href, title: document.title || location.href },
      pageText: extractPageText(),
    });
  }

  function isAltOnly(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0;
  }

  function insideCardHost(target) {
    return !!(target instanceof Element && (target.tagName === 'DOUBT-STACK-SLOT' || target.closest('doubt-stack-slot')));
  }

  // Suppress link navigation and host click handlers on Alt+click in capture phase.
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || !isAltOnly(e) || insideCardHost(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || !isAltOnly(e) || insideCardHost(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }, true);

  document.addEventListener('click', (e) => {
    if (!e.isTrusted || insideCardHost(e.target)) return;

    if (isAltOnly(e)) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const unsupported = S.detectUnsupportedSurface(e.target);
      if (unsupported) {
        captureFromUnsupportedSurface(e.target, unsupported);
        return;
      }

      const hit = T.anchorAtPoint(e.clientX, e.clientY);
      if (!hit) return;

      const placed = S.resolvePlacementBlock(hit.range);
      if (placed.unsupportedReason) {
        captureFromUnsupportedSurface(e.target, placed.unsupportedReason);
        return;
      }

      pendingRange = hit.range;
      pendingBlock = placed.block;
      void send({
        type: 'cs.capture',
        surface: 'inline',
        anchor: hit.anchor,
        source: { url: location.href, title: document.title || location.href },
        pageText: extractPageText(),
      });
      return;
    }

    // Normal click on an existing highlighted passage opens/focuses that Doubt.
    if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
      for (const [did, rec] of anchorRanges.entries()) {
        if (T.pointInRange(rec.range, e.clientX, e.clientY)) {
          const lesson = currentPayload?.lesson;
          if (!lesson) break;
          const surf = currentPayload?.surfaces?.[did];
          if (currentPayload?.settings?.alwaysSidePanel || surf?.surface === 'panel') {
            void send({ type: 'cs.openPanel' });
            void send({ type: 'cs.markClicked', doubtId: did });
          } else {
            void send({ type: 'cs.toggleOpen', lessonId: lesson.id, doubtId: did, open: true });
            const entry = mountedCards.get(`doubt:${did}`);
            entry?.host?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          }
          break;
        }
      }
    }
  }, true);

  function captureCurrentSelection() {
    // First check if selection is inside an open Shadow DOM card's Tutor answer (nested Doubt)
    for (const entry of mountedCards.values()) {
      const nested = entry.card.getSelectionCapture();
      if (nested) {
        void send({
          type: 'cs.capture',
          lessonId: nested.lessonId,
          parentId: nested.parentId,
          anchor: nested.anchor,
          surface: 'inline',
          source: { url: location.href, title: document.title || location.href },
          pageText: '',
        });
        return true;
      }
    }

    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const unsupported = S.detectUnsupportedSurface(startEl);
    if (unsupported) {
      captureFromUnsupportedSurface(startEl, unsupported);
      return true;
    }

    const hit = T.anchorFromSelection(sel);
    if (!hit) return false;
    const placed = S.resolvePlacementBlock(hit.range);
    if (placed.unsupportedReason) {
      captureFromUnsupportedSurface(startEl, placed.unsupportedReason);
      return true;
    }

    pendingRange = hit.range;
    pendingBlock = placed.block;
    void send({
      type: 'cs.capture',
      surface: 'inline',
      anchor: hit.anchor,
      source: { url: location.href, title: document.title || location.href },
      pageText: extractPageText(),
    });
    return true;
  }

  // ---------- Messages from background coordinator ----------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ds.tabState') {
      currentPayload = msg.payload;
      reanchorDoubts({ reportStatus: true });
      syncMountedCards();
      reply?.({ ok: true });
      return;
    }
    if (msg.type === 'ds.textDelta') {
      const lesson = currentPayload?.lesson;
      if (!lesson || lesson.id !== msg.lessonId) return;
      const d = lesson.doubts?.find((x) => x.id === msg.doubtId);
      const t = d?.turns?.find((x) => x.id === msg.turnId);
      if (t) t.a = msg.text;
      // Find root Doubt ID so nested Doubt deltas update inside the root Shadow DOM card too!
      let root = d;
      while (root && root.parent) root = lesson.doubts.find((x) => x.id === root.parent);
      const entry = root ? mountedCards.get(`doubt:${root.id}`) : null;
      entry?.card.updateTurnText(msg.doubtId, msg.turnId, msg.text);
      return;
    }
    if (msg.type === 'capture-selection') {
      const ok = captureCurrentSelection();
      reply?.({ ok });
      return;
    }
  });

  // ---------- SPA navigation tracking (top frame only) ----------
  if (window === window.top) {
    const checkNav = () => {
      const nextKey = U ? U.normalizeSourceUrl(location.href) : location.href;
      if (nextKey !== lastSourceKey) {
        lastSourceKey = nextKey;
        pendingRange = null;
        pendingBlock = null;
        clearAllMounted();
        void send({ type: 'cs.navigated', url: location.href, title: document.title || location.href });
      }
    };
    window.addEventListener('popstate', checkNav);
    window.addEventListener('hashchange', checkNav);
    const wrapHistory = (name) => {
      const orig = history[name];
      if (typeof orig !== 'function') return;
      history[name] = function (...args) {
        const res = orig.apply(this, args);
        checkNav();
        return res;
      };
    };
    wrapHistory('pushState');
    wrapHistory('replaceState');
  }

  // Register frame with background coordinator on startup
  void send({ type: 'cs.ready', url: location.href, title: document.title || location.href }).then((res) => {
    if (res?.ok) {
      if (res.frameId != null) myFrameId = res.frameId;
      if (res.payload) {
        currentPayload = res.payload;
        reanchorDoubts({ reportStatus: true });
        syncMountedCards();
      }
    }
  });
})();
