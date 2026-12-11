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
  if (location.protocol === 'chrome-extension:' && !globalThis.DSReaderRuntime) return;
  const runtime = globalThis.DSReaderRuntime || chrome.runtime;
  globalThis.__doubtStackV2Content = true;

  const T = globalThis.DSText;
  const S = globalThis.DSSurface;
  const C = globalThis.DSShadowCard;
  const U = globalThis.DSSourceUrl;
  const P = globalThis.DSPictureCapture || null; // Picture Anchors (picture-capture.js)
  if (!T || !S || !C) return;

  const REMOVAL_LIMIT = 5;
  const REMOVAL_WINDOW_MS = 30_000;

  let myFrameId = window === window.top ? 0 : null;
  let currentPayload = null;
  let pendingRange = null;
  let pendingBlock = null;
  let lastSourceKey = U ? U.normalizeSourceUrl(location.href) : location.href;
  let lastReportedMarksKey = '';
  let lastAiAnswersSig = '';

  // Root-level active anchored ranges in this frame: doubtId -> { range, block, kind }
  const anchorRanges = new Map();
  // Root-level Held doubt anchored ranges in this frame: doubtId -> { range, block }
  const heldAnchorRanges = new Map();
  // Mounted inline Shadow DOM cards: key ('draft' | `group:${groupKey}`) -> entry
  const mountedCards = new Map();
  // Rolling removal timestamps per card key (persists across re-renders)
  const removalHistory = new Map();

  let returnToDoubt = null;
  let toastHost = null;
  let internalDomOp = 0;
  let flagPaintPending = false;

  function passageKeyOf(anchor) {
    if (!anchor) return 'unknown';
    if (anchor.kind === 'whole-source') return 'whole-source';
    if (anchor.kind === 'whole-answer') {
      return 'whole-answer:' + String(anchor.answerId ?? anchor.answerIndex ?? (anchor.quote || '').slice(0, 60));
    }
    const q = String(anchor.quote || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const pre = String(anchor.prefix || '').replace(/\s+/g, ' ').trim().slice(-24).toLowerCase();
    const suf = String(anchor.suffix || '').replace(/\s+/g, ' ').trim().slice(0, 24).toLowerCase();
    return `passage:${q}||${pre}||${suf}`;
  }

  let lazyCapture = null;
  function send(msg) {
    if (window === window.top && msg.type === 'cs.capture' && !msg.parentId &&
        globalThis.DSChatSources?.platformFor(location.href) === 'lazy') {
      lazyCapture ||= DSChatSources.captureLazy({ extractText: extractPageText }).finally(() => { lazyCapture = null; });
      const capturedUrl = location.href;
      return lazyCapture.then(capture => {
        if (location.href !== capturedUrl) return null;
        const pictures = capture.pictures.map(p => `[Picture: ${p.alt || 'Source picture'}] ${p.url}`).join('\n');
        return runtime.sendMessage({ ...msg, pageText: capture.text + (pictures ? '\n\n' + pictures : ''), sourcePictures: capture.pictures });
      }).catch(() => runtime.sendMessage(msg).catch(() => null));
    }
    try {
      return runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  function extractPageText() {
    return S.extractCleanElementText(globalThis.DSReaderRuntime?.root || document.body);
  }

  function collectAiAnswers() {
    if (window !== window.top || !S.findAiAnswerElements) return [];
    return S.findAiAnswerElements(document).map((el, i) => S.describeAiAnswer(el, i));
  }

  function reportAiAnswersIfChanged() {
    if (window !== window.top) return;
    const answers = collectAiAnswers();
    const sig = answers.map((a) => `${a.answerId}:${a.fullText}`).join('|');
    if (sig !== lastAiAnswersSig) {
      lastAiAnswersSig = sig;
      void send({ type: 'cs.aiAnswers', aiAnswers: answers, pageText: extractPageText() });
    }
  }

  // Watch is opt-in per saved Lesson. Completion is debounced beyond DSText's
  // streaming window; explicit host streaming/stop controls always defer a scan.
  let watchTimer;
  const watchSent = new Set();
  function scheduleWatch() {
    clearTimeout(watchTimer);
    if (window !== window.top || currentPayload?.lesson?.factCheckLevel !== 'Watch') return;
    watchTimer = setTimeout(scanVisibleWatch, 2800);
  }
  function scanVisibleWatch() {
    const lesson = currentPayload?.lesson;
    if (lesson?.factCheckLevel !== 'Watch') return;
    const submit = (key, payload) => {
      key = `${lesson.id}:${key}`;
      if (watchSent.has(key)) return;
      watchSent.add(key);
      void send({ type: 'cs.watchScan', lessonId: lesson.id, pageText: extractPageText(), ...payload }).then(res => { if (!res?.ok) watchSent.delete(key); });
    };
    const reader = globalThis.DSReaderRuntime;
    if (reader?.watchKind === 'pdf') {
      const spans = [...reader.root.querySelectorAll('.textLayer span')].filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && el.textContent.trim(); });
      spans.sort((a, b) => Math.abs(a.getBoundingClientRect().top - innerHeight * .35) - Math.abs(b.getBoundingClientRect().top - innerHeight * .35));
      const quote = spans[0]?.textContent.trim();
      const sourceOffset = Number(spans[0]?.dataset.watchSourceStart ?? spans[0]?.closest('.pdf-page')?.dataset.watchSourceStart);
      if (quote) submit(`pdf:${sourceOffset}:${quote}`, { kind: 'pdf', anchor: { quote }, sourceOffset });
      return;
    }
    const answers = S.findAiAnswerElements(document);
    if (answers.length) {
      if (document.querySelector('[data-testid="stop-button"], button[aria-label*="Stop generating" i], button[aria-label*="Stop response" i]')) { scheduleWatch(); return; }
      let streaming = false;
      for (const [i, el] of answers.entries()) {
        if (el.closest('[data-is-streaming="true"], [data-streaming="true"], [aria-busy="true"]') || el.querySelector('[data-is-streaming="true"], [data-streaming="true"], [aria-busy="true"]') || T.isBlockStreaming(el)) { streaming = true; continue; }
        const answer = S.describeAiAnswer(el, i);
        if (answer.fullText) submit(`chat:${answer.answerId}:${answer.fullText}`, { kind: 'chat', responseId: answer.answerId, text: answer.fullText });
      }
      if (streaming) scheduleWatch();
    } else submit('article', { kind: 'article' });
  }

  function updateHighlights() {
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    const base = [];
    const active = [];
    const held = [];
    const openState = currentPayload?.openState || {};
    for (const [did, rec] of anchorRanges.entries()) {
      if (!rec.range || !T.rangeAlive(rec.range)) continue;
      if (openState[did] !== false) active.push(rec.range);
      else base.push(rec.range);
    }
    for (const [, rec] of heldAnchorRanges.entries()) {
      if (!rec.range || !T.rangeAlive(rec.range)) continue;
      held.push(rec.range);
    }

    if (base.length) CSS.highlights.set('doubtstack', new Highlight(...base));
    else CSS.highlights.delete('doubtstack');

    if (active.length) CSS.highlights.set('doubtstack-active', new Highlight(...active));
    else CSS.highlights.delete('doubtstack-active');

    if (held.length) CSS.highlights.set('doubtstack-held', new Highlight(...held));
    else CSS.highlights.delete('doubtstack-held');

    if (P) {
      const regionItems = [];
      for (const [did, rec] of anchorRanges.entries()) {
        if (rec.kind !== 'picture') continue;
        regionItems.push({ key: did, el: rec.el, relBox: rec.anchor?.picture?.relBox, label: P.pictureLabel(rec.anchor, currentPayload?.lesson), active: openState[did] !== false });
      }
      const dr = currentPayload?.draft;
      if (dr?.anchor?.kind === 'picture' && !dr.parentId && window === window.top) {
        const el = P.findPictureElement(dr.anchor);
        if (el) regionItems.push({ key: '__draft__', el, relBox: dr.anchor.picture.relBox, label: 'New picture', active: true, pending: true });
      }
      P.renderRegions(regionItems);
    }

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
      const row = entry.host.closest('[data-ds-card-row]');
      if (entry.host.isConnected) entry.host.remove();
      row?.remove();
    } finally {
      internalDomOp--;
    }
  }

  function syncUndoToast() {
    if (window !== window.top) return;
    const toast = currentPayload?.undoToast || null;
    if (!toast) {
      if (toastHost) {
        internalDomOp++;
        try {
          if (toastHost.host.isConnected) toastHost.host.remove();
        } finally {
          internalDomOp--;
        }
        toastHost = null;
      }
      return;
    }
    if (!toastHost && C.createToastHost) {
      toastHost = C.createToastHost({
        onUndo: (lessonId, undoId) => {
          void send({ type: 'cs.undoDelete', lessonId, undoId });
        },
        onDismiss: (lessonId, undoId) => {
          void send({ type: 'cs.dismissUndo', lessonId, undoId });
        },
      });
    }
    if (!toastHost) return;
    toastHost.render(toast);
    if (!toastHost.host.isConnected && document.body) {
      internalDomOp++;
      try {
        document.body.appendChild(toastHost.host);
      } finally {
        internalDomOp--;
      }
    }
  }

  function clearAllMounted() {
    for (const key of [...mountedCards.keys()]) unmountCard(key);
    anchorRanges.clear();
    heldAnchorRanges.clear();
    removalHistory.clear();
    lastReportedMarksKey = '';
    lastReadingOrder = '';
    if (toastHost) {
      internalDomOp++;
      try {
        if (toastHost.host.isConnected) toastHost.host.remove();
      } finally {
        internalDomOp--;
      }
      toastHost = null;
    }
    updateHighlights();
  }

  function triggerOverflowFallback(entry) {
    if (!entry || entry.fallingBack) return;
    if (entry.wholeSource || entry.block === document.body || entry.block === document.documentElement) return;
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
      const targetId = entry.activeDoubtId || entry.doubtId;
      const fRec = snap.followupByDoubt[targetId];
      for (const did of entry.doubtIds || [targetId]) {
        if (!did) continue;
        void send({
          type: 'cs.fallbackToPanel',
          lessonId: entry.lessonId,
          doubtId: did,
          draftText: did === targetId ? snap.draftText : undefined,
          caret: did === targetId ? snap.caret : undefined,
          followupText: did === targetId ? fRec?.text : snap.followupByDoubt[did]?.text,
          followupCaret: did === targetId ? fRec?.caret : snap.followupByDoubt[did]?.caret,
          reason: 'clipped',
        });
      }
    }
  }

  function checkOverflowSoon(entry) {
    if (entry.wholeSource || entry.block === document.body || entry.block === document.documentElement) return;
    requestAnimationFrame(() => {
      if (!mountedCards.has(entry.key) || !entry.host.isConnected) return;
      const spill = S.spillsOut(entry.host);
      if (spill) triggerOverflowFallback(entry);
    });
  }

  globalThis.DSHandOff?.configure({ send, prefix: 'cs', getTabId: () => currentPayload?.tab?.id });

  function makeCardCallbacks() {
    return {
      onDismissFlag: (lessonId, quoteHash) => { void send({ type: 'cs.dismissFlag', lessonId, quoteHash }); },
      onCheckWhole: (capture) => { void send({ type: 'cs.checkWhole', ...capture, surface: 'inline', source: { url: location.href, title: document.title }, pageText: '' }); },
      onDraftInput: (draftId, text, caret) => {
        void send({ type: 'cs.draftUpdate', draftId, text, caret });
      },
      onDraftMode: (draftId, mode, kind) => {
        void send({ type: 'cs.draftUpdate', draftId, mode, kind });
      },
      onDraftCancel: (draftId) => {
        pendingRange = null;
        pendingBlock = null;
        void send({ type: 'cs.draftCancel', draftId });
      },
      onDraftAsk: (draftId, text, mode, kind) => {
        void send({ type: 'cs.askDraft', draftId, text, question: text, mode, kind });
      },
      onDraftHold: (draftId, text, mode, kind) => {
        pendingRange = null;
        pendingBlock = null;
        void send({ type: 'cs.holdDraft', draftId, text, question: text, mode, kind });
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
      onToggleOpen: (_lessonId, doubtId, open, manual) => foldReadingDoubt(doubtId, open, manual),
      onDeleteDoubt: (lessonId, doubtId) => {
        void send({ type: 'cs.deleteDoubt', lessonId, doubtId });
      },
      onCloseBtw: (lessonId, doubtId) => {
        void send({ type: 'cs.closeBtw', lessonId, doubtId });
      },
      onKeepBtw: (lessonId, doubtId) => {
        void send({ type: 'cs.keepBtw', lessonId, doubtId });
      },
      onSelectGroupTab: (lessonId, groupKey, tabValue) => {
        void send({ type: 'cs.selectGroupTab', lessonId, groupKey, tabValue });
      },
      onNewDoubtOnLine: (lessonId, doubtId, groupKey) => {
        void send({
          type: 'cs.newDoubtOnLine',
          lessonId,
          doubtId,
          groupKey,
          pageText: extractPageText(),
        });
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
      onChooseSetupFactCheck: (setupId, level) => { void send({ type: 'cs.chooseSetupFactCheck', setupId, level }); },
      onChooseTopic: (setupId, topicId) => { void send({ type: 'cs.chooseTopic', setupId, topicId }); },
      onSkipLessonSetup: (setupId) => { void send({ type: 'cs.skipLessonSetup', setupId }); },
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
          if (entry.wholeSource || entry.block === document.body || entry.block === document.documentElement) return;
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
    if (draft?.anchor?.kind === 'whole-source') {
      return S.resolveWholeSourceContainer(document);
    }
    if (draft?.anchor?.kind === 'whole-answer') {
      return S.resolveAiAnswerBlock(draft.anchor, document);
    }
    if (draft?.anchor?.kind === 'picture') {
      if (pendingBlock && pendingBlock.isConnected) return pendingBlock;
      const el = P?.findPictureElement(draft.anchor);
      return el ? P.placementBlockFor(el) : null;
    }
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
      heldAnchorRanges.clear();
      updateHighlights();
      return;
    }

    const roots = (lesson.doubts || []).filter((d) => !d.parent && d.status !== 'deleted');
    let idx = null;
    const found = [];
    const missing = [];
    const activeIds = new Set();
    const heldIds = new Set();

    for (const d of roots) {
      if (d.status === 'held') {
        heldIds.add(d.id);
        const existingHeld = heldAnchorRanges.get(d.id);
        if (existingHeld && T.rangeAlive(existingHeld.range) && existingHeld.block?.isConnected) {
          continue;
        }
        if (d.anchor?.kind !== 'whole-source' && d.anchor?.kind !== 'whole-answer' && d.anchor?.quote) {
          if (!idx) idx = T.pageIndex(document.body);
          const r = T.findQuote(idx, d.anchor.quote, d.anchor.prefix);
          if (r) {
            const res = S.resolvePlacementBlock(r);
            if (res.block) {
              heldAnchorRanges.set(d.id, { range: r, block: res.block });
              continue;
            }
          }
        }
        heldAnchorRanges.delete(d.id);
        continue;
      }

      activeIds.add(d.id);

      // Whole-Source Anchor: always mounts cleanly in top frame
      if (d.anchor?.kind === 'whole-source') {
        if (window === window.top) {
          const container = S.resolveWholeSourceContainer(document);
          if (container) {
            anchorRanges.set(d.id, { range: null, block: container, kind: 'whole-source' });
            found.push(d.id);
          }
        }
        continue;
      }

      // Whole-Answer Anchor: resolves AI answer block on host chat pages
      if (d.anchor?.kind === 'whole-answer') {
        const el = S.resolveAiAnswerBlock(d.anchor, document);
        if (el && el.isConnected) {
          anchorRanges.set(d.id, { range: null, block: el, kind: 'whole-answer' });
          found.push(d.id);
        } else {
          anchorRanges.delete(d.id);
          missing.push(d.id);
        }
        continue;
      }

      // Picture Anchor: redraw the region over its element (top frame only); missing -> panel fallback.
      if (d.anchor?.kind === 'picture') {
        if (window !== window.top) continue;
        const el = P?.findPictureElement(d.anchor);
        const block = el ? P.placementBlockFor(el) : null;
        if (block) {
          anchorRanges.set(d.id, { range: null, block, kind: 'picture', el, anchor: d.anchor });
          found.push(d.id);
        } else {
          anchorRanges.delete(d.id);
          missing.push(d.id);
        }
        continue;
      }

      const existing = anchorRanges.get(d.id);
      if (existing && existing.range && T.rangeAlive(existing.range) && existing.block?.isConnected) {
        found.push(d.id);
        continue;
      }
      if (!idx) idx = T.pageIndex(document.body);
      const r = T.findQuote(idx, d.anchor?.quote, d.anchor?.prefix);
      if (r) {
        const res = S.resolvePlacementBlock(r);
        if (res.block) {
          anchorRanges.set(d.id, { range: r, block: res.block, kind: 'passage' });
          found.push(d.id);
          continue;
        }
      }
      anchorRanges.delete(d.id);
      missing.push(d.id);
    }

    // Prune stale anchor maps
    for (const did of [...anchorRanges.keys()]) {
      if (!activeIds.has(did)) anchorRanges.delete(did);
    }
    for (const did of [...heldAnchorRanges.keys()]) {
      if (!heldIds.has(did)) heldAnchorRanges.delete(did);
    }

    updateHighlights();

    if (reportStatus && activeIds.size > 0) {
      const marksKey = `${lesson.id}|f:${found.join(',')}|m:${missing.join(',')}`;
      if (marksKey !== lastReportedMarksKey) {
        lastReportedMarksKey = marksKey;
        // Flush any live followup/nested draft before reporting a disappeared inline Doubt as missing.
        for (const did of missing) {
          for (const [key, entry] of [...mountedCards.entries()]) {
            if (entry.kind !== 'doubt' || !entry.doubtIds?.has(did)) continue;
            const snap = entry.card.captureDraftState();
            const fRec = snap.followupByDoubt[did];
            if (fRec?.text) {
              void send({ type: 'cs.followupDraftUpdate', lessonId: lesson.id, doubtId: did, text: fRec.text, caret: fRec.caret });
            }
            if (snap.draftText !== undefined && currentPayload?.draft) {
              void send({ type: 'cs.draftUpdate', draftId: currentPayload.draft.id, text: snap.draftText, caret: snap.caret });
            }
            if (entry.doubtIds.size === 1) unmountCard(key);
          }
        }
        void send({ type: 'cs.marksStatus', found, missing });
      }
    }
  }

  function syncMountedCards() {
    scheduleWatch();
    if (!globalThis.DSReading) return syncMountedCardsBody();
    const oldHosts = new Set([...mountedCards.values()].map((entry) => entry.host));
    const roots = [...new Set([...mountedCards.values()].map((entry) => DSReading.rootOf(entry.host)))];
    const pendingRoot = DSReading.rootOf(pendingBlock);
    if (pendingRoot) roots.push(pendingRoot);
    const pinned = new Set(roots.filter((root) => root.scrollHeight - root.scrollTop - root.clientHeight < 12));
    DSReading.stable(syncMountedCardsBody, { roots });
    for (const entry of mountedCards.values()) {
      if (!oldHosts.has(entry.host) && pinned.has(DSReading.rootOf(entry.host))) {
        DSReading.place(entry.host, .2);
        requestAnimationFrame(() => DSReading.place(entry.host, .2));
      }
    }
    if (returnToDoubt) {
      const { id, next } = returnToDoubt;
      const rec = readingRecords().find((r) => r.d.id === id);
      if (rec && !rec.open) { DSReading.place(rec.el); DSReading.pulse(next); returnToDoubt = null; }
    }
    readingControls?.track();
    reportReadingOrder();
  }

  function scheduleFlagPaint() {
    if (flagPaintPending) return;
    flagPaintPending = true;
    requestAnimationFrame(() => {
      flagPaintPending = false;
      globalThis.DSFactCheck?.paint(document.body, currentPayload?.lesson, { source: true, onDismiss: quoteHash => void send({ type: 'cs.dismissFlag', lessonId: currentPayload?.lesson?.id, quoteHash }) });
      for (const entry of mountedCards.values()) if (entry.host.shadowRoot) globalThis.DSFactCheck?.paint(entry.host.shadowRoot, currentPayload?.lesson, { onDismiss: quoteHash => void send({ type: 'cs.dismissFlag', lessonId: currentPayload?.lesson?.id, quoteHash }) });
    });
  }

  function syncMountedCardsBody() {
    scheduleFlagPaint();
    const payload = currentPayload;
    if (!payload) {
      clearAllMounted();
      return;
    }

    const desiredKeys = new Set();
    const alwaysPanel = !!payload.settings?.alwaysSidePanel;
    const lesson = payload.lesson;
    const draft = payload.draft;

    const draftInThisFrame = draft && !draft.parentId && !alwaysPanel && draft.surface === 'inline'
      && (myFrameId == null || draft.frameId == null || draft.frameId === myFrameId);
    const draftGroupKey = draftInThisFrame ? (draft.groupKey || passageKeyOf(draft.anchor)) : null;
    let draftConsumedByGroup = false;

    // 1. Group active root inline Doubts by passageKey so multiple Doubts on the same passage share ONE tabbed slot
    if (lesson && !alwaysPanel) {
      const surfaces = payload.surfaces || {};
      const openMap = payload.openState || {};
      const activeTabs = payload.activeTabs || {};
      const roots = (lesson.doubts || []).filter((d) => !d.parent && d.status !== 'deleted' && d.status !== 'held');

      const groups = new Map(); // groupKey -> { groupKey, block, wholeSource, doubts: [] }
      for (const rootDoubt of roots) {
        const surf = surfaces[rootDoubt.id];
        if (surf && surf.surface === 'panel') continue;
        const anchorRec = anchorRanges.get(rootDoubt.id);
        if (!anchorRec || !anchorRec.block?.isConnected) continue;

        const gKey = passageKeyOf(rootDoubt.anchor);
        let grp = groups.get(gKey);
        if (!grp) {
          grp = {
            groupKey: gKey,
            block: anchorRec.block,
            wholeSource: rootDoubt.anchor?.kind === 'whole-source',
            doubts: [],
          };
          groups.set(gKey, grp);
        }
        grp.doubts.push(rootDoubt);
      }

      for (const grp of groups.values()) {
        const key = `group:${grp.groupKey}`;
        desiredKeys.add(key);

        let groupDraft = null;
        if (draftInThisFrame && draftGroupKey === grp.groupKey) {
          groupDraft = draft;
          draftConsumedByGroup = true;
        }

        const requestedTab = activeTabs[grp.groupKey];
        const activeTabId = (requestedTab === '__draft__' && groupDraft)
          ? '__draft__'
          : (grp.doubts.some((d) => d.id === requestedTab) ? requestedTab : (groupDraft ? '__draft__' : grp.doubts[0].id));
        const activeDoubt = activeTabId === '__draft__'
          ? null
          : (grp.doubts.find((d) => d.id === activeTabId) || grp.doubts[0]);

        const entry = ensureMountedEntry(key, {
          kind: 'doubt',
          lessonId: lesson.id,
          groupKey: grp.groupKey,
          doubtId: activeDoubt ? activeDoubt.id : grp.doubts[0].id,
          activeDoubtId: activeDoubt ? activeDoubt.id : null,
          doubtIds: new Set(grp.doubts.map((d) => d.id)),
          block: grp.block,
          wholeSource: grp.wholeSource,
        });

        internalDomOp++;
        try {
          S.placeHost(grp.block, entry.host, { wholeSource: grp.wholeSource });
        } finally {
          internalDomOp--;
        }

        // Attach nested draft if its parent belongs to the currently visible Doubt's subtree.
        let subtreeDraft = null;
        if (activeDoubt && draft && draft.parentId && draft.lessonId === lesson.id && draft.surface === 'inline') {
          let cur = lesson.doubts.find((x) => x.id === draft.parentId);
          while (cur && cur.parent) cur = lesson.doubts.find((x) => x.id === cur.parent);
          if (cur && cur.id === activeDoubt.id) subtreeDraft = draft;
        }

        entry.draftId = groupDraft?.id || subtreeDraft?.id || null;
        entry.card.renderGroupCard(lesson, grp.doubts, {
          dark: S.pageIsDark(grp.block),
          groupKey: grp.groupKey,
          activeTabId,
          groupDraft,
          lessonSetup: payload.lessonSetup, topics: payload.topics,
          openMap,
          draft: subtreeDraft,
          followupDrafts: payload.followupDrafts || {},
          approvalNotices: payload.approvalNotices || {},
        });
        checkOverflowSoon(entry);
      }
    }

    // 2. Standalone root inline draft (when not already mounted as a tab inside an existing group)
    if (draftInThisFrame && !draftConsumedByGroup) {
      const block = resolveBlockForDraft(draft);
      if (block && block.isConnected) {
        const key = 'draft';
        const isWholeSource = draft.anchor?.kind === 'whole-source';
        desiredKeys.add(key);
        const entry = ensureMountedEntry(key, {
          kind: 'draft',
          draftId: draft.id,
          block,
          wholeSource: isWholeSource,
        });
        internalDomOp++;
        try {
          S.placeHost(block, entry.host, { wholeSource: isWholeSource });
        } finally {
          internalDomOp--;
        }
        entry.card.renderDraftCard(draft, { dark: S.pageIsDark(block), autoFocus: true, lessonSetup: payload.lessonSetup, topics: payload.topics });
        checkOverflowSoon(entry);
      } else {
        // Passage disappeared before draft finished mounting -> move to panel
        void send({ type: 'cs.fallbackToPanel', target: 'draft', draftText: draft.text || '', caret: draft.caret, reason: 'unmounted' });
      }
    }

    // 3. Unmount cards no longer desired inline
    for (const key of [...mountedCards.keys()]) {
      if (!desiredKeys.has(key)) unmountCard(key);
    }

    updateHighlights();
    syncUndoToast();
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

      if (list.length >= REMOVAL_LIMIT || entry.block?.tagName === 'TR') {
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
          const targetId = entry.activeDoubtId || entry.doubtId;
          for (const did of entry.doubtIds || [targetId]) {
            if (!did) continue;
            const fRec = snap.followupByDoubt[did];
            void send({
              type: 'cs.fallbackToPanel',
              lessonId: entry.lessonId,
              doubtId: did,
              draftText: did === targetId ? snap.draftText : undefined,
              caret: did === targetId ? snap.caret : undefined,
              followupText: fRec?.text,
              followupCaret: fRec?.caret,
              reason: 'removed',
            });
          }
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
          S.placeHost(block, entry.host, { wholeSource: entry.wholeSource });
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
          const targetId = entry.activeDoubtId || entry.doubtId;
          for (const did of entry.doubtIds || [targetId]) {
            if (!did) continue;
            const fRec = snap.followupByDoubt[did];
            void send({
              type: 'cs.fallbackToPanel',
              lessonId: entry.lessonId,
              doubtId: did,
              draftText: did === targetId ? snap.draftText : undefined,
              caret: did === targetId ? snap.caret : undefined,
              followupText: fRec?.text,
              followupCaret: fRec?.caret,
              reason: 'unmounted',
            });
          }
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
      reportAiAnswersIfChanged();
    }, 120);
  }

  if (typeof MutationObserver === 'function' && document.documentElement) {
    const domObs = new MutationObserver((records) => {
      if (internalDomOp > 0) return;
      let removedCheckNeeded = false;
      let otherMutation = false;
      for (const r of records) {
        const target = r.target?.nodeType === 3 ? r.target.parentElement : r.target;
        if (target?.closest?.('[data-ds-ui], doubt-stack-watch, doubt-stack-slot')) continue;
        if (r.type === 'characterData') { scheduleWatch(); continue; }
        if (r.type !== 'childList') { otherMutation = true; continue; }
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
      if (otherMutation && (currentPayload?.lesson?.doubts?.length || window === window.top)) scheduleReanchor();
    });
    domObs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-streaming', 'data-is-streaming', 'aria-busy'] });
  }

  // ---------- Capture helpers (Alt+click, Alt+Shift+click, Selection, Whole-Source/Answer) ----------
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

  function captureWholeSource() {
    pendingRange = null;
    pendingBlock = null;
    void send({
      type: 'cs.capture',
      surface: 'inline',
      anchor: {
        kind: 'whole-source',
        quote: document.title || location.href,
        label: 'Whole Source',
        paragraph: '',
      },
      source: { url: location.href, title: document.title || location.href },
      pageText: extractPageText(),
    });
    return true;
  }

  function captureWholeAnswerElement(el) {
    const all = S.findAiAnswerElements ? S.findAiAnswerElements(document) : [];
    const targetEl = el?.closest?.(S.AI_ANSWER_SELECTOR) || all[all.length - 1] || null;
    if (!targetEl) return false;
    const idx = Math.max(0, all.indexOf(targetEl));
    const desc = S.describeAiAnswer(targetEl, idx);
    pendingRange = null;
    pendingBlock = targetEl;
    void send({
      type: 'cs.capture',
      surface: 'inline',
      anchor: {
        kind: 'whole-answer',
        quote: desc.excerpt,
        paragraph: desc.fullText,
        label: desc.label,
        answerId: desc.answerId,
        answerIndex: desc.answerIndex,
      },
      source: { url: location.href, title: document.title || location.href },
      pageText: extractPageText(),
    });
    return true;
  }

  function isAltOnly(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0;
  }

  function isAltShift(e) {
    return e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.button === 0;
  }

  function insideCardHost(target) {
    return !!(target instanceof Element && (
      target.tagName === 'DOUBT-STACK-SLOT' ||
      target.tagName === 'DOUBT-STACK-TOAST' ||
      target.closest('doubt-stack-slot, doubt-stack-toast')
    ));
  }

  // Suppress link navigation and host click handlers on Alt+click / Alt+Shift+click in capture phase.
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || !(isAltOnly(e) || isAltShift(e)) || insideCardHost(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || !(isAltOnly(e) || isAltShift(e)) || insideCardHost(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }, true);

  document.addEventListener('click', (e) => {
    if (!e.isTrusted || insideCardHost(e.target)) return;

    // Alt+Shift+click on an AI answer captures the whole AI answer as an Anchor.
    if (isAltShift(e)) {
      const answerEl = e.target instanceof Element ? e.target.closest(S.AI_ANSWER_SELECTOR) : null;
      if (answerEl) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        captureWholeAnswerElement(answerEl);
        return;
      }
    }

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

    // Normal click on an existing highlighted passage opens/focuses that Doubt (or its multi-Doubt tabbed slot).
    if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
      const lesson = currentPayload?.lesson;
      if (!lesson) return;

      for (const [did, rec] of anchorRanges.entries()) {
        if (!rec.range || !T.pointInRange(rec.range, e.clientX, e.clientY)) continue;
        const surf = currentPayload?.surfaces?.[did];
        if (currentPayload?.settings?.alwaysSidePanel || surf?.surface === 'panel') {
          void send({ type: 'cs.openPanel' });
          void send({ type: 'cs.markClicked', doubtId: did });
        } else {
          const dObj = lesson.doubts?.find((x) => x.id === did);
          const gKey = dObj ? passageKeyOf(dObj.anchor) : null;
          if (gKey) {
            void send({ type: 'cs.selectGroupTab', lessonId: lesson.id, groupKey: gKey, tabValue: did });
          } else {
            void send({ type: 'cs.toggleOpen', lessonId: lesson.id, doubtId: did, open: true });
          }
          const entry = gKey ? mountedCards.get(`group:${gKey}`) : null;
          entry?.host?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        }
        return;
      }

      // Clicking a Held doubt highlight opens the side panel and focuses that Held doubt in the Held tray.
      for (const [did, rec] of heldAnchorRanges.entries()) {
        if (!rec.range || !T.pointInRange(rec.range, e.clientX, e.clientY)) continue;
        void send({ type: 'cs.focusHeld', doubtId: did });
        return;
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

  function readingRecords() {
    const lesson = currentPayload?.lesson;
    if (!lesson) return [];
    const records = [];
    for (const entry of mountedCards.values()) {
      for (const el of entry.host.shadowRoot.querySelectorAll('[data-reading-card]')) {
        const d = lesson.doubts.find((d) => d.id === el.dataset.doubtId);
        if (d) records.push({ el, d, open: currentPayload.openState?.[d.id] !== false });
      }
    }
    return records.sort((a,b) => {
      const aHost = a.el.getRootNode().host, bHost = b.el.getRootNode().host;
      return (aHost === bHost ? a.el.compareDocumentPosition(b.el) : aHost.compareDocumentPosition(bHost)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
  }
  function foldReadingDoubt(doubtId, open, manual = false) {
    const lesson = currentPayload?.lesson;
    if (!lesson) return;
    const rec = readingRecords().find((r) => r.d.id === doubtId);
    const entry = [...mountedCards.values()].find((e) => e.host.shadowRoot.contains(rec?.el));
    let next = entry?.host.closest('[data-ds-card-row]')?.nextElementSibling || entry?.host.nextElementSibling;
    if (rec?.d.parent && entry) {
      const range = T.findAnchor(entry.host.shadowRoot, rec.d.anchor);
      if (range) next = T.blockOf(range.startContainer)?.nextElementSibling;
    }
    if (entry?.block?.paragraphNodes && !rec?.d.parent) {
      let node = entry.host.nextSibling;
      while (node && (node.nodeName === 'BR' || node.nodeName === 'DOUBT-STACK-SLOT' || (node.nodeType === 3 && !node.textContent.trim()))) node = node.nextSibling;
      next = S.paragraphAt(node) || (node?.nodeType === 1 ? node : node?.parentElement);
    }
    while (next?.matches?.('br,doubt-stack-slot,[data-ds-card-row]')) next = next.nextElementSibling;
    if (manual && !open) returnToDoubt = { id:doubtId, next };
    void send({ type:'cs.toggleOpen', lessonId:lesson.id, doubtId, open });
  }
  function jumpToDoubt(doubtId) {
    const lesson = currentPayload?.lesson;
    const d = lesson?.doubts.find((d) => d.id === doubtId);
    let root = d;
    while (root?.parent) root = lesson.doubts.find((d) => d.id === root.parent);
    if (root) {
      let ancestor = d;
      while (ancestor) {
        if (currentPayload.openState?.[ancestor.id] === false) void send({type:'cs.toggleOpen',lessonId:lesson.id,doubtId:ancestor.id,open:true});
        ancestor = lesson.doubts.find((item) => item.id === ancestor.parent);
      }
      void send({ type:'cs.selectGroupTab', lessonId:lesson.id, groupKey:passageKeyOf(root.anchor), tabValue:root.id });
      const entry = [...mountedCards.values()].find((e) => e.doubtIds?.has(root.id));
      const el = readingRecords().find((r) => r.d.id === doubtId)?.el || entry?.host || anchorRanges.get(root.id)?.block;
      DSReading.place(el); DSReading.pulse(el);
    }
  }
  let lastReadingOrder = '';
  function reportReadingOrder() {
    const order = [...anchorRanges].filter(([,r]) => r.block?.isConnected).sort((a,b) => {
      if (a[1].block === b[1].block) return 0;
      return a[1].block.compareDocumentPosition(b[1].block.first || b[1].block) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    }).map(([id]) => id);
    const sig = `${currentPayload?.lesson?.id || ''}:${JSON.stringify(order)}`;
    if (sig !== lastReadingOrder) { lastReadingOrder = sig; void send({ type:'cs.readingPosition', order }); }
  }
  const readingControls = globalThis.DSReading?.install({
    records:readingRecords, getPayload:() => currentPayload, fold:foldReadingDoubt,
    getDraftHost:() => [...mountedCards.values()].find(entry => entry.draftId === currentPayload?.draft?.id)?.host,
    cancel:() => void send({ type:'cs.draftCancel', draftId:currentPayload?.draft?.id }),
    jump:jumpToDoubt,
    onReading:(doubtId) => void send({ type:'cs.readingPosition', doubtId }),
  });
  let readingScrollTimer;
  document.addEventListener('scroll', () => {
    scheduleWatch();
    scheduleFlagPaint();
    clearTimeout(readingScrollTimer);
    readingScrollTimer = setTimeout(() => {
      const closest = [...anchorRanges].filter(([,rec]) => rec.block?.isConnected).sort((a,b) => Math.abs(a[1].block.getBoundingClientRect().top - innerHeight * .35) - Math.abs(b[1].block.getBoundingClientRect().top - innerHeight * .35))[0];
      if (closest) void send({ type:'cs.readingPosition', doubtId:closest[0] });
    }, 100);
  }, { capture:true, passive:true });

  // ---------- Messages from background coordinator ----------
  runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ds.handoffDraft' && window === window.top) {
      reply?.(globalThis.DSHandOff?.draftComposer(msg.text) || { ok: false });
      return;
    }
    if (msg.type === 'ds.clearSelection') { document.getSelection()?.removeAllRanges(); reply?.({ok:true}); return; }
    if (msg.type === 'ds.jumpDoubt') { jumpToDoubt(msg.doubtId); reply?.({ok:true}); return; }
    if (msg.type === 'ds.sourceEnd') {
      const source = S.resolveWholeSourceContainer(globalThis.DSReaderRuntime?.root || document);
      const el = [...(source?.querySelectorAll('p,pre,li,h1,h2,h3,h4,h5,h6') || [])].at(-1) || source?.lastElementChild || source;
      if (el) DSReading.end(el);
      reply?.({ok:true}); return;
    }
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
      // Find root Doubt ID so nested Doubt deltas update inside the grouped root Shadow DOM card too!
      let root = d;
      while (root && root.parent) root = lesson.doubts.find((x) => x.id === root.parent);
      if (root) {
        for (const entry of mountedCards.values()) {
          if (entry.kind === 'doubt' && entry.doubtIds?.has(root.id)) {
            const growing = entry.host.shadowRoot.querySelector(`[data-reading-card][data-doubt-id="${msg.doubtId}"]`) || entry.host;
            if (globalThis.DSReading) DSReading.stable(() => entry.card.updateTurnText(msg.doubtId, msg.turnId, msg.text), { growing });
            else entry.card.updateTurnText(msg.doubtId, msg.turnId, msg.text);
          }
        }
      }
      return;
    }
    if (msg.type === 'capture-selection') {
      const ok = captureCurrentSelection();
      reply?.({ ok });
      return;
    }
    if (msg.type === 'capture-whole-source') {
      const ok = captureWholeSource();
      reply?.({ ok });
      return;
    }
    if (msg.type === 'capture-whole-answer') {
      const ok = captureWholeAnswerElement(null);
      reply?.({ ok });
      return;
    }
    if (msg.type === 'start-picture-picker' || msg.type === 'start-picture-snip' || msg.type === 'picture-pick-context') {
      if (!P || window !== window.top) return;
      void capturePicture(msg.type === 'start-picture-snip' ? 'snip' : msg.type === 'picture-pick-context' ? 'context' : 'element');
      reply?.({ ok: true });
      return;
    }
  });

  async function capturePicture(mode) {
    const res = await P.startCapture(mode);
    if (!res) return;
    pendingRange = null;
    pendingBlock = res.block;
    void send({
      type: 'cs.capture',
      surface: 'inline',
      anchor: res.anchor,
      source: { url: location.href, title: document.title || location.href },
      pageText: extractPageText(),
    });
  }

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
  const initialAiAnswers = collectAiAnswers();
  lastAiAnswersSig = initialAiAnswers.map((a) => `${a.answerId}:${a.fullText}`).join('|');
  void send({
    type: 'cs.ready',
    url: location.href,
    title: document.title || location.href,
    pageText: window === window.top ? extractPageText() : '',
    aiAnswers: initialAiAnswers,
  }).then((res) => {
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
