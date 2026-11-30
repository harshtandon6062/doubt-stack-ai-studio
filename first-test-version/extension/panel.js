// The side panel. It holds the native messaging port to the helper (so a long answer isn't cut
// off when the service worker stops), follows the active tab, and shows that page's Lesson.
(() => {
  const T = globalThis.DSText;
  const S = globalThis.DSSourceUrl;
  const $ = (s, el = document) => el.querySelector(s);
  const HOST = 'com.doubtstack.helper';
  const CHUNK_TARGET_BYTES = 450 * 1024;
  const normUrl = (u) => (S ? S.normalizeSourceUrl(u) : String(u || ''));
  const encoder = new TextEncoder();
  const utf8Len = (s) => encoder.encode(s).length;

  const state = {
    port: null, helper: null, helperError: null, limits: null,
    windowId: null,
    tab: null,          // { id, url, title, sourceKey }
    lesson: null,       // the Lesson for tab's canonical Source, or null if none yet
    loadError: null,    // { sourceKey, url, message, code } if loading this page's Lesson failed
    draft: null,        // { id, parentId, lessonId, lesson, anchor, tabId, source, sourceKey, sourceText, text, submitting }
    live: {},           // `${lessonId}/${doubtId}` -> { perms: [] }
    missing: new Set(), // doubt ids whose passage isn't on the page right now
    settings: { model: 'haiku', effort: '' },
  };

  const draftsByTab = new Map();          // tabId -> draft
  const cache = new Map();                // lessonId -> live Lesson object
  const cacheBySource = new Map();        // normalized source URL -> live Lesson object
  const inFlightLessons = new Map();      // normalized source URL -> Promise<Lesson>
  const loadPromisesBySource = new Map(); // normalized source URL -> Promise<Lesson | null>
  const askingDoubts = new Set();         // `${lessonId}/${doubtUidOrId}` synchronous submit lock
  const chunkBuffers = new Map();         // chunkId -> { total, parts, count }
  let tabLoadSeq = 0;

  // ---------- chunked native messaging ----------
  function splitForChunking(str, maxBytes) {
    const parts = [];
    let i = 0;
    while (i < str.length) {
      let end = Math.min(str.length, i + Math.floor(maxBytes / 2));
      if (end <= i) end = i + 1;
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end--;
      }
      let slice = str.slice(i, end);
      let bytes = utf8Len(JSON.stringify(slice));
      while (bytes > maxBytes && end > i + 1) {
        end = i + Math.max(1, Math.floor((end - i) * (maxBytes / bytes) * 0.9));
        if (end < str.length) {
          const code = str.charCodeAt(end - 1);
          if (code >= 0xd800 && code <= 0xdbff) end--;
        }
        slice = str.slice(i, end);
        bytes = utf8Len(JSON.stringify(slice));
      }
      parts.push(slice);
      i = end;
    }
    return parts;
  }

  function postPortMessage(obj) {
    if (!state.port) return;
    const json = JSON.stringify(obj);
    if (utf8Len(json) <= CHUNK_TARGET_BYTES) {
      state.port.postMessage(obj);
      return;
    }
    const chunkId = crypto.randomUUID();
    const pieces = splitForChunking(json, CHUNK_TARGET_BYTES - 1024);
    for (let index = 0; index < pieces.length; index++) {
      state.port.postMessage({ type: 'chunk', chunkId, index, total: pieces.length, data: pieces[index] });
    }
  }

  function reassembleChunk(m) {
    if (!m || m.type !== 'chunk') return m;
    const { chunkId, index, total, data } = m;
    if (!chunkId || !Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 0 || index >= total) return null;
    let rec = chunkBuffers.get(chunkId);
    if (!rec) {
      rec = { total, parts: new Array(total), count: 0 };
      chunkBuffers.set(chunkId, rec);
    }
    if (rec.parts[index] === undefined) rec.count++;
    rec.parts[index] = String(data ?? '');
    if (rec.count < rec.total) return null;
    chunkBuffers.delete(chunkId);
    return JSON.parse(rec.parts.join(''));
  }

  // ---------- helper connection ----------
  let reqSeq = 0;
  const waiting = new Map();
  function connect() {
    if (state.port) return;
    try {
      state.port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      return helperDown(e.message);
    }
    const port = state.port;
    port.onMessage.addListener(onHelperMessage);
    port.onDisconnect.addListener(() => {
      if (state.port !== port) return;
      const err = chrome.runtime.lastError?.message || 'The helper closed.';
      state.port = null;
      chunkBuffers.clear();
      for (const [, w] of waiting) w.reject(new Error(err));
      waiting.clear();
      // Mark unfinished turns across ALL cached Lessons (not just the currently shown tab)
      // as interrupted so they stay recoverable rather than stuck busy.
      for (const lesson of cache.values()) {
        for (const d of lesson.doubts || []) {
          for (const t of d.turns || []) {
            if (t.st === 'pending' || t.st === 'streaming') {
              t.st = 'interrupted';
              t.err = `Lost the helper: ${err} Reconnect and retry this question.`;
              t.updatedAt = now();
            }
          }
          const lk = `${lesson.id}/${d.id}`;
          if (state.live[lk]) state.live[lk].perms = [];
        }
      }
      helperDown(err);
      render();
    });
    const wasDisconnected = !!state.helperError;
    call('hello').then((h) => {
      state.helper = h; state.helperError = null;
      if (wasDisconnected) {
        hideBanner();
        if (state.tab && (!state.lesson || state.loadError)) {
          void setTab(state.tab, { force: true });
        }
      }
      renderStatus();
    }).catch(() => {});
  }
  function helperDown(err) {
    state.helper = null;
    state.helperError = /not found/i.test(err)
      ? 'The helper isn\'t installed. In a terminal, run: bash first-test-version/helper/install.sh — then reconnect.'
      : /forbidden/i.test(err)
        ? 'The helper refused this extension. Re-run the install script; the extension ID may have changed.'
        : `The helper stopped: ${err} Reconnect or reload this panel to restart it. Details are in ~/.local/share/doubtstack/helper.log.`;
    renderStatus();
  }
  function call(type, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!state.port) return reject(new Error(state.helperError || 'No helper'));
      const req = ++reqSeq;
      waiting.set(req, { resolve, reject });
      try {
        postPortMessage({ type, req, ...payload });
      } catch (e) {
        waiting.delete(req);
        reject(e);
      }
    });
  }
  function post(type, payload) {
    try { postPortMessage({ type, ...payload }); } catch {}
  }

  function onHelperMessage(rawMsg) {
    let m;
    try { m = reassembleChunk(rawMsg); } catch (e) { showBanner(`Couldn't read helper message: ${e.message}`); return; }
    if (!m) return;
    if (m.req && waiting.has(m.req)) {
      const w = waiting.get(m.req);
      waiting.delete(m.req);
      if (m.type === 'error') {
        const err = new Error(m.message || 'Helper error');
        if (m.code) err.code = m.code;
        if (m.filePath) err.filePath = m.filePath;
        w.reject(err);
      } else {
        w.resolve(m);
      }
      return;
    }
    if (m.type === 'ev') onAnswerEvent(m);
  }

  // ---------- lesson model (always scoped to an explicit lesson argument) ----------
  const now = () => new Date().toISOString();
  const byId = (lesson, id) => lesson?.doubts.find((d) => d.id === id) || null;
  const kidsOf = (lesson, id) => (lesson?.doubts || []).filter((d) => d.parent === id);
  const isDoubtBusy = (d) => !!(d && (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming'));
  const isTerminalState = (st) => st === 'done' || st === 'stopped' || st === 'error' || st === 'interrupted';

  function labelOf(lesson, d) {
    const parts = [];
    const seen = new Set();
    for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
      seen.add(x.id);
      parts.unshift(x.seq);
    }
    return parts.join('.');
  }
  function pathOf(lesson, d) {
    const chain = [];
    const seen = new Set();
    for (let x = d.parent ? byId(lesson, d.parent) : null; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
      seen.add(x.id);
      chain.unshift(x);
    }
    return chain.map((x) => ({
      label: labelOf(lesson, x),
      anchor: x.anchor,
      turns: (x.turns || []).filter((t) => t.a && (t.st === 'done' || t.st === 'stopped')).map(({ q, a }) => ({ q, a })),
    }));
  }

  function registerLesson(lesson) {
    if (!lesson) return null;
    for (const d of lesson.doubts || []) {
      if (!d.uid) d.uid = crypto.randomUUID();
      for (const t of d.turns || []) {
        if (!t.id) t.id = 't_' + crypto.randomUUID();
        if (!t.attempt) t.attempt = 1;
      }
    }
    cache.set(lesson.id, lesson);
    if (lesson.source?.url) cacheBySource.set(normUrl(lesson.source.url), lesson);
    return lesson;
  }

  function turnStateRank(st) {
    switch (st) {
      case 'done':
      case 'stopped': return 50;
      case 'error': return 40;
      case 'interrupted': return 30;
      case 'streaming': return 20;
      case 'pending': return 10;
      default: return 0;
    }
  }

  // Apply a merged Lesson returned by disk/helper onto our live in-memory Lesson object while
  // preserving existing doubt & turn object references so active turns and remapped IDs stay valid.
  function applyMergedLesson(target, merged, idRemap = {}) {
    if (!target || !merged) return target;
    target.counter = Math.max(Number(target.counter || 0), Number(merged.counter || 0));
    target.updated = merged.updated || target.updated;
    if (Array.isArray(merged.snapshots)) target.snapshots = merged.snapshots;

    const byUid = new Map();
    const byOldId = new Map();
    for (const d of target.doubts || []) {
      if (d.uid) byUid.set(d.uid, d);
      byOldId.set(d.id, d);
    }

    const nextDoubts = [];
    for (const md of merged.doubts || []) {
      let cur = (md.uid && byUid.get(md.uid)) || null;
      if (!cur) {
        const revOldId = Object.keys(idRemap || {}).find((k) => idRemap[k] === md.id);
        cur = (revOldId && byOldId.get(revOldId)) || (!md.uid && byOldId.get(md.id)) || null;
      }
      if (cur) {
        if (cur.id !== md.id) {
          const oldLk = `${target.id}/${cur.id}`;
          const newLk = `${target.id}/${md.id}`;
          if (state.live[oldLk]) { state.live[newLk] = state.live[oldLk]; delete state.live[oldLk]; }
        }
        cur.id = md.id;
        cur.uid = md.uid || cur.uid || crypto.randomUUID();
        cur.parent = md.parent;
        cur.seq = md.seq;
        if (!cur.snapshotId && md.snapshotId) cur.snapshotId = md.snapshotId;
        if (!cur.snapshotFile && md.snapshotFile) cur.snapshotFile = md.snapshotFile;

        // Merge turns in place while preserving object identity for any live turn.
        const curTurnsById = new Map();
        (cur.turns || []).forEach((t, idx) => { if (t.id) curTurnsById.set(t.id, { t, idx }); });
        const nextTurns = [];
        for (const mt of md.turns || []) {
          const hit = mt.id ? curTurnsById.get(mt.id) : null;
          if (hit) {
            const ct = hit.t;
            const curBusy = ct.st === 'pending' || ct.st === 'streaming';
            const mtAtt = Number(mt.attempt || 1);
            const ctAtt = Number(ct.attempt || 1);
            if (!curBusy && (mtAtt > ctAtt || (mtAtt === ctAtt && turnStateRank(mt.st) >= turnStateRank(ct.st) && (mt.a || '').length >= (ct.a || '').length))) {
              Object.assign(ct, mt);
            }
            nextTurns.push(ct);
          } else {
            nextTurns.push(mt);
          }
        }
        // Keep any local turn not yet on disk.
        const seenTurnIds = new Set(nextTurns.map((t) => t.id).filter(Boolean));
        for (const ct of cur.turns || []) {
          if (ct.id && !seenTurnIds.has(ct.id)) nextTurns.push(ct);
        }
        cur.turns = nextTurns;
        nextDoubts.push(cur);
      } else {
        if (!md.uid) md.uid = crypto.randomUUID();
        nextDoubts.push(md);
      }
    }
    target.doubts = nextDoubts;
    return target;
  }

  // Per-lesson save chain so a slow save on Lesson A never blocks Lesson B, and saves for the
  // same Lesson stay serialized in order.
  const saveChains = new Map(); // lessonId -> Promise
  function save(lesson, opts = {}) {
    if (!lesson) return Promise.resolve({ ok: false, error: new Error('No lesson') });
    const prev = saveChains.get(lesson.id) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      const res = await call('lesson.save', {
        lesson,
        sourceText: typeof opts.sourceText === 'string' ? opts.sourceText : null,
        forDoubtUid: opts.forDoubtUid || null,
        forDoubtId: opts.forDoubtId || null,
        snapshotUrl: opts.snapshotUrl || lesson.source?.url || null,
        snapshotTitle: opts.snapshotTitle || lesson.source?.title || null,
      });
      if (res.lesson) {
        applyMergedLesson(lesson, res.lesson, res.idRemap || {});
        if (state.lesson === lesson) render();
      }
      return { ok: true, res };
    });
    saveChains.set(lesson.id, run.catch(() => {}));
    return run;
  }

  async function ensureLesson(source, sourceKey) {
    const sk = sourceKey || normUrl(source.url);
    if (state.loadError && state.loadError.sourceKey === sk) {
      throw new Error(state.loadError.message || 'Existing Lesson failed to load. Retry loading before asking.');
    }
    // Wait for any in-flight lesson.find on this Source first so we never create a duplicate.
    if (loadPromisesBySource.has(sk)) {
      const found = await loadPromisesBySource.get(sk).catch(() => null);
      if (found) return found;
      if (state.loadError && state.loadError.sourceKey === sk) {
        throw new Error(state.loadError.message || 'Existing Lesson failed to load.');
      }
    }
    if (cacheBySource.has(sk)) {
      const existing = cacheBySource.get(sk);
      if (state.tab && state.tab.sourceKey === sk) state.lesson = existing;
      return existing;
    }
    if (inFlightLessons.has(sk)) return inFlightLessons.get(sk);

    const p = (async () => {
      // Double-check disk in case another window created a Lesson while this tab was open.
      const existingRes = await call('lesson.find', { url: source.url });
      if (existingRes.lesson) {
        const cached = cache.get(existingRes.lesson.id);
        const lesson = cached ? applyMergedLesson(cached, existingRes.lesson) : registerLesson(existingRes.lesson);
        if (state.tab && state.tab.sourceKey === sk) state.lesson = lesson;
        return lesson;
      }
      const { id } = await call('lesson.newId', { source });
      const lesson = registerLesson({
        v: 1,
        id,
        title: source.title || source.url,
        created: now(),
        updated: now(),
        source: { url: source.url, title: source.title, firstCaptured: now() },
        snapshots: [],
        counter: 0,
        doubts: [],
      });
      if (state.tab && state.tab.sourceKey === sk) state.lesson = lesson;
      return lesson;
    })();
    inFlightLessons.set(sk, p);
    try {
      return await p;
    } finally {
      if (inFlightLessons.get(sk) === p) inFlightLessons.delete(sk);
    }
  }

  // ---------- tab tracking ----------
  async function syncActiveTab() {
    const [t] = await chrome.tabs.query({ active: true, windowId: state.windowId });
    if (t) await setTab(t);
  }

  async function setTab(t, { force = false } = {}) {
    const url = t.url || '';
    const nextSource = normUrl(url);
    const prevTab = state.tab;
    const tabChanged = !prevTab || prevTab.id !== t.id;
    const sourceChanged = force || tabChanged || prevTab.sourceKey !== nextSource;
    const rawUrlChanged = !prevTab || prevTab.url !== url;

    state.tab = { id: t.id, url, title: t.title || '', sourceKey: nextSource };

    if (!sourceChanged) {
      renderHeader();
      // Ordinary section link (#section-2) on the same Source: keep Lesson & draft, sync marks.
      if (rawUrlChanged) pushMarks();
      return;
    }

    // Same-tab navigation to a different Source discards that tab's previous draft.
    if (!tabChanged && prevTab.sourceKey !== nextSource) {
      draftsByTab.delete(t.id);
    }

    const tabDraft = draftsByTab.get(t.id) || null;
    state.draft = (tabDraft && tabDraft.sourceKey === nextSource) ? tabDraft : null;
    state.lesson = null;
    state.loadError = null;
    state.missing.clear();
    if (!state.helperError) hideBanner();
    renderHeader();

    const seq = ++tabLoadSeq;
    if (/^https?:|^file:/.test(url)) {
      const loadP = (async () => {
        const r = await call('lesson.find', { url });
        let l = r.lesson;
        if (l) {
          const cached = cache.get(l.id);
          l = cached ? applyMergedLesson(cached, l) : registerLesson(l);
        }
        return { lesson: l, recoveredFromBackup: !!r.recoveredFromBackup, corruptPath: r.corruptPath || null };
      })();
      const tracked = loadP.then((x) => x.lesson, () => null);
      loadPromisesBySource.set(nextSource, tracked);

      try {
        const res = await loadP;
        if (seq !== tabLoadSeq || !state.tab || state.tab.id !== t.id || state.tab.sourceKey !== nextSource) return;
        state.lesson = res.lesson;
        state.loadError = null;
        if (res.recoveredFromBackup) {
          showBanner('Recovered this Lesson from its backup after an interrupted or damaged save.', 'info');
        }
      } catch (e) {
        if (seq !== tabLoadSeq || !state.tab || state.tab.id !== t.id || state.tab.sourceKey !== nextSource) return;
        state.lesson = null;
        state.loadError = { sourceKey: nextSource, url, message: e.message, code: e.code || null };
        const msg = e.code === 'LESSON_CORRUPT'
          ? `${e.message} Asking is paused on this page so your saved file isn't overwritten.`
          : `Couldn't load the saved Lesson for this page: ${e.message}. Asking is paused so existing data isn't overwritten.`;
        showBanner(msg, 'error', [{ label: 'Retry load', onClick: () => setTab(state.tab, { force: true }) }]);
      } finally {
        if (loadPromisesBySource.get(nextSource) === tracked) loadPromisesBySource.delete(nextSource);
      }
    }
    if (seq !== tabLoadSeq) return;
    render();
    pushMarks();
  }

  function pushMarks(opts = {}) {
    if (!state.tab) return;
    const targetTabId = state.tab.id;
    const targetUrl = state.tab.url;
    const targetSource = state.tab.sourceKey;
    const anchors = (state.lesson?.doubts || []).filter((d) => !d.parent).map((d) => ({ id: d.id, quote: d.anchor.quote, prefix: d.anchor.prefix }));
    chrome.tabs.sendMessage(targetTabId, { type: 'marks', url: targetUrl, anchors, ...opts }).then((r) => {
      if (!r) return;
      if (!state.tab || state.tab.id !== targetTabId || state.tab.sourceKey !== targetSource) return;
      state.missing = new Set(r.missing || []);
      renderMissing();
    }).catch(() => {});
  }

  chrome.tabs.onActivated.addListener((info) => { if (info.windowId === state.windowId) chrome.tabs.get(info.tabId).then((t) => setTab(t)).catch(() => {}); });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.url && draftsByTab.has(tabId)) {
      const d = draftsByTab.get(tabId);
      if (d.sourceKey !== normUrl(info.url)) draftsByTab.delete(tabId);
    }
    if (!state.tab || tabId !== state.tab.id) return;
    if (info.url) setTab(tab);
    else if (info.title) { state.tab.title = info.title; renderHeader(); }
  });
  if (chrome.tabs.onRemoved) {
    chrome.tabs.onRemoved.addListener((tabId) => { draftsByTab.delete(tabId); });
  }

  // ---------- messages from pages and the worker ----------
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg.type === 'capture') return void onCapture(msg.capture);
    const tabId = sender.tab?.id;
    if (msg.type === 'page.unsupported') { if (msg.tabId === state.tab?.id) showBanner('Doubt Stack can\'t read this page. Chrome blocks extensions on its own pages, the Web Store and its PDF viewer.', 'info'); return; }
    if (!tabId || tabId !== state.tab?.id) return;
    if (msg.type === 'cs.ready') pushMarks();
    else if (msg.type === 'cs.navigated') {
      if (state.tab.url === msg.url) pushMarks();
      else setTab({ ...state.tab, id: tabId, url: msg.url, title: msg.title });
    }
    else if (msg.type === 'cs.markClicked') focusDoubt(msg.doubtId);
    else if (msg.type === 'cs.marksStatus') {
      if (!msg.url || normUrl(msg.url) === state.tab.sourceKey) {
        state.missing = new Set(msg.missing || []);
        renderMissing();
      }
    }
  });

  let lastCaptureId = null;
  async function onCapture(c) {
    if (!c || c.id === lastCaptureId || c.windowId !== state.windowId) return;
    lastCaptureId = c.id;
    chrome.storage.session.remove('pendingCapture').catch(() => {});
    if (!state.helperError) hideBanner();
    const cSourceKey = normUrl(c.source.url);
    if (!state.tab || state.tab.id !== c.tabId || state.tab.sourceKey !== cSourceKey || state.tab.url !== c.source.url) {
      await setTab({ id: c.tabId, url: c.source.url, title: c.source.title });
    }
    // Verify tab didn't navigate away while setTab awaited.
    if (!state.tab || state.tab.id !== c.tabId || state.tab.sourceKey !== cSourceKey) return;
    const draft = {
      id: crypto.randomUUID(),
      parentId: null,
      lessonId: null,
      lesson: null,
      anchor: c.anchor,
      tabId: c.tabId,
      source: { url: c.source.url, title: c.source.title },
      sourceKey: cSourceKey,
      sourceText: c.pageText || '',
      text: '',
      submitting: false,
    };
    draftsByTab.set(c.tabId, draft);
    state.draft = draft;
    render();
    $('#draftSlot textarea')?.focus();
    $('#draftSlot')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- asking ----------
  async function askNew(draft, question) {
    if (!draft || draft.submitting) return;
    if (!draft.parentId && state.loadError && state.loadError.sourceKey === draft.sourceKey) {
      showBanner('Can\'t ask while this page\'s saved Lesson failed to load. Retry loading first so existing data isn\'t overwritten.');
      return;
    }
    draft.submitting = true;
    // Disable draft controls immediately so rapid Enter/click cannot double-submit.
    document.querySelectorAll('.draft button').forEach((b) => { b.disabled = true; });

    let lesson;
    try {
      lesson = draft.parentId
        ? (draft.lesson || cache.get(draft.lessonId))
        : await ensureLesson(draft.source, draft.sourceKey);
      if (!lesson) throw new Error('The Lesson for this doubt is no longer loaded.');
    } catch (e) {
      draft.submitting = false;
      render();
      showBanner(`Couldn't start a Lesson: ${e.message}`);
      return;
    }

    const parent = draft.parentId ? byId(lesson, draft.parentId) : null;
    const seq = (parent ? kidsOf(lesson, parent.id) : lesson.doubts.filter((d) => !d.parent)).length + 1;
    const d = {
      id: 'd' + (++lesson.counter),
      uid: crypto.randomUUID(),
      parent: parent ? parent.id : null,
      seq,
      anchor: draft.anchor,
      snapshotId: parent ? (parent.snapshotId || null) : null,
      snapshotFile: parent ? (parent.snapshotFile || null) : null,
      created: now(),
      turns: [],
    };
    lesson.doubts.push(d);

    if (draftsByTab.get(draft.tabId) === draft) draftsByTab.delete(draft.tabId);
    if (state.draft === draft) state.draft = null;

    if (state.lesson === lesson) {
      render();
      if (!parent) pushMarks({ clearPending: true });
    }
    await askTurn(lesson, d, question, {
      sourceText: !parent ? draft.sourceText : null,
      snapshotUrl: draft.source?.url || lesson.source?.url,
      snapshotTitle: draft.source?.title || lesson.source?.title,
    });
    if (state.lesson === lesson) focusDoubt(d.id, false);
  }

  async function askTurn(lesson, d, question, opts = {}) {
    if (!lesson || !d) return;
    const lockKey = `${lesson.id}/${d.uid || d.id}`;
    if (isDoubtBusy(d) || askingDoubts.has(lockKey)) return;
    askingDoubts.add(lockKey);

    const retryTurn = opts.retryTurn || null;
    const history = (d.turns || [])
      .filter((t) => t !== retryTurn && (t.st === 'done' || t.st === 'stopped') && t.a)
      .map(({ q, a }) => ({ q, a }));

    let turn;
    if (retryTurn) {
      turn = retryTurn;
      turn.id = turn.id || ('t_' + crypto.randomUUID());
      turn.attempt = Number(turn.attempt || 1) + 1;
      turn.st = 'pending';
      turn.a = '';
      turn.err = undefined;
      turn.tools = [];
      turn.toolErrors = undefined;
      turn.timing = undefined;
      turn.usage = undefined;
      turn.firstTextMs = undefined;
      turn.model = state.settings.model;
      turn.effort = state.settings.effort || undefined;
      turn.at = now();
      turn.updatedAt = now();
    } else {
      turn = {
        id: 't_' + crypto.randomUUID(),
        attempt: 1,
        q: question,
        a: '',
        st: 'pending',
        at: now(),
        updatedAt: now(),
        model: state.settings.model,
        effort: state.settings.effort || undefined,
        tools: [],
      };
      d.turns.push(turn);
    }

    const reqModel = turn.model;
    const reqEffort = turn.effort || '';

    if (state.lesson === lesson) renderDoubt(lesson, d);

    try {
      const saved = await save(lesson, {
        sourceText: opts.sourceText,
        forDoubtUid: d.uid,
        forDoubtId: d.id,
        snapshotUrl: opts.snapshotUrl,
        snapshotTitle: opts.snapshotTitle,
      });
      if (!saved.ok) throw saved.error || new Error('Save failed');
    } catch (e) {
      turn.st = 'interrupted';
      turn.err = `Couldn't save before asking: ${e.message}`;
      turn.updatedAt = now();
      askingDoubts.delete(lockKey);
      if (state.lesson === lesson) renderDoubt(lesson, d);
      showBanner(`Couldn't save: ${e.message}`);
      return;
    }

    // After save() completes, d.id may have been remapped cleanly if another window added a doubt.
    state.live[`${lesson.id}/${d.id}`] = { perms: [] };
    if (!state.port) {
      turn.st = 'interrupted';
      turn.err = state.helperError || 'No helper connected.';
      turn.updatedAt = now();
      askingDoubts.delete(lockKey);
      if (state.lesson === lesson) renderDoubt(lesson, d);
      return;
    }

    // Use the explicitly captured lesson, doubt, and turn — never state.lesson.
    post('ask', {
      lessonId: lesson.id,
      doubtId: d.id,
      turnId: turn.id,
      attempt: turn.attempt,
      question: turn.q,
      source: lesson.source,
      snapshotFile: d.snapshotFile || null,
      path: pathOf(lesson, d),
      anchor: d.anchor,
      history,
      model: reqModel,
      effort: reqEffort,
    });
    askingDoubts.delete(lockKey);
  }

  function onAnswerEvent(m) {
    if (m.ev === 'limits') { state.limits = m; renderStatus(); return; }
    const lesson = cache.get(m.lessonId);
    const d = lesson?.doubts.find((x) => x.id === m.doubtId);
    if (!d) return;
    const turn = m.turnId
      ? d.turns.find((t) => t.id === m.turnId)
      : d.turns[d.turns.length - 1];
    if (!turn) return;
    // Ignore stale events from an older retry attempt or already-finished turn.
    if (m.attempt != null && Number(turn.attempt || 1) !== Number(m.attempt)) return;
    if (isTerminalState(turn.st)) return;

    const shown = lesson === state.lesson;
    const lk = `${m.lessonId}/${d.id}`;
    const live = state.live[lk] || (state.live[lk] = { perms: [] });
    switch (m.ev) {
      case 'start':
        turn.st = 'streaming';
        turn.warm = m.warm;
        turn.updatedAt = now();
        break;
      case 'first':
        turn.firstTextMs = m.ms;
        break;
      case 'text':
        turn.a += m.text;
        turn.updatedAt = now();
        if (shown) scheduleAnswer(lesson, d, turn);
        return;
      case 'tool':
        turn.tools.push({ name: m.name, input: m.input });
        turn.updatedAt = now();
        break;
      case 'tool_error':
        (turn.toolErrors ||= []).push(m.message);
        turn.updatedAt = now();
        break;
      case 'permission':
        live.perms.push({ ...m, lessonId: lesson.id, doubtId: d.id, turnId: turn.id });
        break;
      case 'done':
        Object.assign(turn, {
          a: m.text || turn.a,
          st: m.stopped ? 'stopped' : 'done',
          timing: m.timing,
          usage: m.usage,
          model: m.model || turn.model,
          tools: m.tools || turn.tools,
          updatedAt: now(),
        });
        live.perms = live.perms.filter((p) => p.turnId !== turn.id);
        void save(lesson).catch((e) => showBanner(`Couldn't save: ${e.message}`));
        break;
      case 'error':
        Object.assign(turn, {
          st: 'error',
          err: m.message + (m.stderr ? `\n\n${m.stderr}` : ''),
          a: m.text || turn.a,
          timing: m.timing,
          updatedAt: now(),
        });
        live.perms = live.perms.filter((p) => p.turnId !== turn.id);
        void save(lesson).catch((e) => showBanner(`Couldn't save: ${e.message}`));
        break;
    }
    if (shown) renderDoubt(lesson, d);
  }

  // ---------- rendering ----------
  function md(s) {
    return DOMPurify.sanitize(marked.parse(s || '', { gfm: true, breaks: false }));
  }
  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  const secs = (ms) => (ms == null ? '–' : (ms / 1000).toFixed(1) + ' s');

  function renderHeader() {
    const t = state.tab;
    $('#pageTitle').textContent = t ? (t.title || t.url) : '';
    $('#pageTitle').title = t ? t.url : '';
  }

  function renderStatus() {
    const el = $('#helperStatus');
    if (state.helper) {
      el.className = 'status ok';
      el.textContent = `Helper ready · claude ${state.helper.claudeVersion || '?'}${state.helper.configFound ? ' (pinned)' : ''}`;
      $('#helperDetails').textContent = [
        `node: ${state.helper.node} (${state.helper.nodePath})`,
        `claude: ${state.helper.claudePath}`,
        `Lessons: ${state.helper.root}`,
        state.lesson ? `This Lesson: ${state.helper.root}/${state.lesson.id}` : '',
      ].filter(Boolean).join('\n');
      if (!state.helper.configFound) showBanner('The helper is running without its config, so it uses whatever `claude` is on PATH. Run the install script.', 'info');
    } else if (state.helperError) {
      el.className = 'status bad';
      el.textContent = 'Helper not connected';
      showBanner(state.helperError, 'error', [{ label: 'Reconnect', onClick: () => connect() }]);
    }
    const L = $('#limits');
    if (state.limits && state.limits.utilization != null) {
      const pct = Math.round(state.limits.utilization * 100);
      const kind = { seven_day: '7-day', five_hour: '5-hour' }[state.limits.window] || state.limits.window || '';
      L.hidden = false;
      L.textContent = `Plan ${kind} use: ${pct}%`;
      L.className = 'limits' + (pct >= 75 ? ' warn' : '');
      L.title = state.limits.resetsAt ? `Resets ${new Date(state.limits.resetsAt * 1000).toLocaleString()}` : '';
    } else L.hidden = true;
  }

  function showBanner(text, kind, actions = []) {
    const b = $('#banner');
    b.textContent = '';
    const msg = document.createElement('div');
    msg.textContent = text;
    b.appendChild(msg);
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'banner-actions';
      for (const act of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'small';
        btn.textContent = act.label;
        btn.addEventListener('click', () => act.onClick());
        row.appendChild(btn);
      }
      b.appendChild(row);
    }
    b.className = 'banner' + (kind && kind !== 'error' ? ' ' + kind : '');
    b.hidden = false;
  }
  function hideBanner() { $('#banner').hidden = true; }

  function render() {
    renderHeader();
    renderStatus();
    renderDraftAt($('#draftSlot'), state.draft && !state.draft.parentId ? state.draft : null, state.lesson);
    const list = $('#doubts');
    list.textContent = '';
    const lesson = state.lesson;
    const roots = (lesson?.doubts || []).filter((d) => !d.parent).slice().reverse(); // newest first
    for (const d of roots) list.appendChild(buildDoubt(lesson, d));
    const empty = !roots.length && !state.draft && !state.loadError;
    $('#empty').hidden = !empty;
    if (empty) renderRecent();
    renderMissing();
    paintPanelHighlights();
  }

  function renderDraftAt(slot, draft, lesson) {
    slot.textContent = '';
    if (!draft) return;
    const f = $('#tplDraft').content.firstElementChild.cloneNode(true);
    const targetLesson = draft.lesson || (draft.lessonId ? cache.get(draft.lessonId) : lesson);
    const parent = draft.parentId && targetLesson ? byId(targetLesson, draft.parentId) : null;
    const nextSeq = (parent ? kidsOf(targetLesson, parent.id) : (targetLesson?.doubts || []).filter((d) => !d.parent)).length + 1;
    $('.label', f).textContent = parent ? `${labelOf(targetLesson, parent)}.${nextSeq}` : String(nextSeq);
    $('.hint', f).textContent = parent ? `About doubt ${labelOf(targetLesson, parent)}'s answer` : (draft.source?.title || state.tab?.title || '');
    $('.quote', f).textContent = draft.anchor.quote;
    const para = draft.anchor.paragraph || '';
    if (para && para !== draft.anchor.quote) {
      const i = para.indexOf(draft.anchor.quote);
      $('.paratext', f).innerHTML = i >= 0 ? esc(para.slice(0, i)) + '<mark>' + esc(draft.anchor.quote) + '</mark>' + esc(para.slice(i + draft.anchor.quote.length)) : esc(para);
    } else $('.para', f).remove();
    const ta = $('textarea', f);
    ta.value = draft.text || '';
    ta.addEventListener('input', () => { draft.text = ta.value; });
    const submit = (q) => {
      if (draft.submitting) return;
      q = (q || '').trim() || 'Explain this passage.';
      askNew(draft, q);
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(ta.value); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(ta.value); }
      if (e.key === 'Escape') cancel();
    });
    f.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => submit(b.dataset.q)));
    const cancel = () => {
      if (draftsByTab.get(draft.tabId) === draft) draftsByTab.delete(draft.tabId);
      if (state.draft === draft) state.draft = null;
      if (!parent) pushMarks({ clearPending: true });
      render();
    };
    $('.cancel', f).addEventListener('click', cancel);
    if (draft.submitting) f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    slot.appendChild(f);
  }

  function buildDoubt(lesson, d) {
    const el = $('#tplDoubt').content.firstElementChild.cloneNode(true);
    el.dataset.id = d.id;
    $('.label', el).textContent = labelOf(lesson, d);
    $('.quote', el).textContent = d.anchor.quote;
    const head = $('.dhead', el);
    head.addEventListener('click', () => {
      if (!d.parent && state.tab) chrome.tabs.sendMessage(state.tab.id, { type: 'scrollTo', doubtId: d.id }).catch(() => {});
      else if (d.parent) focusDoubt(d.parent);
    });
    // Saved original paragraph disclosure, shown whenever the passage is no longer on the page
    // (for example after an AI answer is regenerated).
    if (!d.parent && d.anchor?.paragraph && d.anchor.paragraph !== d.anchor.quote) {
      const det = document.createElement('details');
      det.className = 'saved-ctx';
      det.hidden = !state.missing.has(d.id);
      const sum = document.createElement('summary');
      sum.textContent = 'Saved passage context';
      const p = document.createElement('p');
      p.textContent = d.anchor.paragraph;
      det.append(sum, p);
      head.insertAdjacentElement('afterend', det);
    }

    const f = $('.followup', el);
    const ta = $('textarea', f);
    const send = () => {
      // Guard Enter as well as button click so pressing Enter while streaming never hijacks a Turn.
      if (isDoubtBusy(d) || askingDoubts.has(`${lesson.id}/${d.uid || d.id}`)) return;
      const q = ta.value.trim();
      if (!q) return;
      ta.value = '';
      askTurn(lesson, d, q);
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    $('.stop', el).addEventListener('click', () => {
      const active = (d.turns || []).find((t) => t.st === 'pending' || t.st === 'streaming');
      post('stop', { lessonId: lesson.id, doubtId: d.id, turnId: active?.id });
    });
    fillDoubt(lesson, el, d);
    const kids = $('.kids', el);
    for (const k of kidsOf(lesson, d.id)) kids.appendChild(buildDoubt(lesson, k));
    if (state.draft && state.draft.parentId === d.id && (!state.draft.lessonId || state.draft.lessonId === lesson.id)) {
      const slot = document.createElement('div');
      slot.className = 'draftslot';
      kids.appendChild(slot);
      renderDraftAt(slot, state.draft, lesson);
    }
    return el;
  }

  function fillDoubt(lesson, el, d) {
    const turns = $('.turns', el);
    turns.textContent = '';
    (d.turns || []).forEach((t, i) => turns.appendChild(buildTurn(lesson, d, t, i)));
    const busy = isDoubtBusy(d);
    $('.stop', el).hidden = !busy;
    $('.followup button[type=submit]', el).disabled = busy;
    const perms = $('.perms', el);
    perms.textContent = '';
    for (const p of state.live[`${lesson.id}/${d.id}`]?.perms || []) perms.appendChild(buildPerm(lesson, d, p));
  }

  function buildTurn(lesson, d, t, i) {
    const div = document.createElement('div');
    div.className = 'turn';
    div.dataset.turn = i;
    if (t.id) div.dataset.turnId = t.id;
    const q = document.createElement('div');
    q.className = 'q';
    q.textContent = t.q;
    const a = document.createElement('div');
    a.className = 'a';
    a.dataset.doubt = d.id;
    a.dataset.turn = i;
    if (t.id) a.dataset.turnId = t.id;
    a.innerHTML = md(t.a);
    a.querySelectorAll('a[href]').forEach((x) => { x.target = '_blank'; x.rel = 'noopener'; });
    div.append(q, a);
    if (t.tools?.length) {
      const tl = document.createElement('div');
      tl.className = 'tools';
      for (const x of t.tools) {
        const line = document.createElement('div');
        line.textContent = toolLine(x);
        tl.appendChild(line);
      }
      div.appendChild(tl);
    }
    if (t.err) {
      const e = document.createElement('div');
      e.className = 'err';
      e.textContent = t.err;
      div.appendChild(e);
    }
    if ((t.st === 'interrupted' || t.st === 'error') && !isDoubtBusy(d)) {
      const act = document.createElement('div');
      act.className = 'turn-actions';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'small retry';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => askTurn(lesson, d, t.q, { retryTurn: t }));
      act.appendChild(retry);
      div.appendChild(act);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    const bits = [];
    if (t.st === 'pending') bits.push('Starting claude…');
    if (t.st === 'stopped') bits.push('Stopped');
    if (t.st === 'interrupted') bits.push('Interrupted');
    if (t.firstTextMs != null || t.timing) bits.push(`first words ${secs(t.timing?.firstTextMs ?? t.firstTextMs)} (${(t.timing?.warm ?? t.warm) ? 'warm process' : 'new process'})`);
    if (t.timing?.totalMs) bits.push(`done in ${secs(t.timing.totalMs)}`);
    if (t.usage) bits.push(`${(t.usage.input / 1000).toFixed(1)}k in · ${t.usage.output} out`);
    if (t.model && t.st !== 'pending') bits.push(String(t.model).replace(/^claude-/, ''));
    for (const b of bits) { const s = document.createElement('span'); s.textContent = b; meta.appendChild(s); }
    div.appendChild(meta);
    return div;
  }

  function toolLine(x) {
    const i = x.input || {};
    if (x.name === 'WebSearch') return `Searched the web: ${i.query}`;
    if (x.name === 'WebFetch') return `Opened ${i.url}`;
    if (x.name === 'Read') return `Read ${String(i.file_path || '').split('/').pop()}`;
    if (x.name === 'Grep') return `Searched files for ${i.pattern}`;
    if (x.name === 'Glob') return `Listed files ${i.pattern}`;
    return `${x.name}`;
  }

  function buildPerm(lesson, d, p) {
    const box = document.createElement('div');
    box.className = 'perm';
    const what = p.tool === 'WebFetch' ? `open ${p.input?.url}` : p.tool === 'WebSearch' ? `search the web for "${p.input?.query}"` : `use ${p.tool}: ${p.description || JSON.stringify(p.input)}`;
    box.innerHTML = `<div>The tutor wants to ${esc(p.tool === 'WebFetch' ? 'open a page' : 'use a tool')}. Page text can contain hidden instructions, so check it's what you expect.</div><div class="what"></div><div class="btns"><button type="button" class="primary small allow">Allow once</button><button type="button" class="small deny">Deny</button></div>`;
    $('.what', box).textContent = what;
    const targetLessonId = p.lessonId || lesson.id;
    const targetDoubtId = p.doubtId || d.id;
    const targetTurnId = p.turnId || null;
    const answer = (allow) => {
      post('permission.reply', { lessonId: targetLessonId, doubtId: targetDoubtId, turnId: targetTurnId, requestId: p.requestId, allow });
      const live = state.live[`${targetLessonId}/${targetDoubtId}`];
      if (live) live.perms = live.perms.filter((x) => x.requestId !== p.requestId);
      box.remove();
    };
    $('.allow', box).addEventListener('click', () => answer(true));
    $('.deny', box).addEventListener('click', () => answer(false));
    return box;
  }

  function renderDoubt(lesson, d) {
    if (lesson !== state.lesson) return;
    const el = document.querySelector(`.doubt[data-id="${d.id}"]`);
    if (!el) return render();
    fillDoubt(lesson, el, d);
    paintPanelHighlights();
  }

  // Re-rendering markdown on every token is fine at this size; once per frame is enough.
  // Keyed by lessonId/doubtId/turnId so a tab switch never updates a different Lesson's DOM.
  const dirty = new Map();
  let raf = 0;
  function scheduleAnswer(lesson, d, turn) {
    dirty.set(`${lesson.id}/${d.id}/${turn.id || ''}`, { lesson, doubt: d, turn });
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const { lesson: l, doubt: dd, turn: tt } of dirty.values()) {
        if (l !== state.lesson) continue;
        const sel = tt.id
          ? `.doubt[data-id="${dd.id}"] > .turns > .turn[data-turn-id="${tt.id}"] > .a`
          : `.doubt[data-id="${dd.id}"] > .turns > .turn:last-child > .a`;
        const el = document.querySelector(sel);
        if (el) { el.innerHTML = md(tt.a); }
      }
      dirty.clear();
    });
  }

  function renderMissing() {
    document.querySelectorAll('.doubt').forEach((el) => {
      const isMissing = state.missing.has(el.dataset.id);
      const m = $('.missing', el);
      if (m) m.hidden = !isMissing;
      const ctx = el.querySelector(':scope > .saved-ctx');
      if (ctx) ctx.hidden = !isMissing;
    });
  }

  function focusDoubt(id, flash = true) {
    const el = document.querySelector(`.doubt[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  }

  // Marks inside the panel: a nested doubt's passage in its parent's answer.
  const hlAnchor = typeof Highlight === 'function' ? new Highlight() : null;
  const hlPending = typeof Highlight === 'function' ? new Highlight() : null;
  if (hlAnchor && hlPending && CSS?.highlights) {
    CSS.highlights.set('ds-anchor', hlAnchor);
    CSS.highlights.set('ds-pending', hlPending);
  }
  function paintPanelHighlights() {
    if (!hlAnchor || !hlPending) return;
    hlAnchor.clear(); hlPending.clear();
    const mark = (parentId, anchor, hl) => {
      const box = document.querySelector(`.doubt[data-id="${parentId}"] > .turns`);
      if (!box) return;
      const want = anchor.turn != null ? box.querySelector(`.a[data-turn="${anchor.turn}"]`) : null;
      for (const a of want ? [want] : box.querySelectorAll('.a')) {
        const r = T.findQuote(T.pageIndex(a), anchor.quote, anchor.prefix);
        if (r) { hl.add(r); return; }
      }
    };
    for (const d of state.lesson?.doubts || []) if (d.parent) mark(d.parent, d.anchor, hlAnchor);
    if (state.draft?.parentId) mark(state.draft.parentId, state.draft.anchor, hlPending);
  }

  // Nested doubts: Alt+click a sentence in an answer, or select text in one.
  function answerTarget(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return el?.closest('.turn .a');
  }
  function startNested(found, aEl) {
    if (!found || !aEl || !aEl.dataset.doubt || !state.lesson || !state.tab) return;
    const anchor = { ...found.anchor, turn: Number(aEl.dataset.turn) };
    const draft = {
      id: crypto.randomUUID(),
      parentId: aEl.dataset.doubt,
      lessonId: state.lesson.id,
      lesson: state.lesson,
      anchor,
      tabId: state.tab.id,
      source: { url: state.tab.url, title: state.tab.title },
      sourceKey: state.tab.sourceKey,
      sourceText: null,
      text: '',
      submitting: false,
    };
    draftsByTab.set(state.tab.id, draft);
    state.draft = draft;
    render();
    const ta = document.querySelector('.draftslot textarea');
    ta?.focus();
    ta?.closest('.draft')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  document.addEventListener('click', (e) => {
    if (!e.altKey) return;
    const aEl = answerTarget(e.target);
    if (!aEl) return;
    e.preventDefault();
    const sel = T.anchorFromSelection();
    startNested(sel && answerTarget(sel.range.startContainer) === aEl ? sel : T.anchorAtPoint(e.clientX, e.clientY), aEl);
  }, true);

  const selAsk = $('#selAsk');
  document.addEventListener('selectionchange', () => {
    const s = document.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) { selAsk.hidden = true; return; }
    const r = s.getRangeAt(0);
    const aEl = answerTarget(r.startContainer);
    if (!aEl || answerTarget(r.endContainer) !== aEl || !T.norm(r.toString())) { selAsk.hidden = true; return; }
    const rect = r.getBoundingClientRect();
    selAsk.hidden = false;
    selAsk.style.top = Math.min(window.innerHeight - 36, rect.bottom + 6) + 'px';
    selAsk.style.left = Math.max(8, Math.min(window.innerWidth - 120, rect.left)) + 'px';
  });
  selAsk.addEventListener('mousedown', (e) => e.preventDefault());
  $('button', selAsk).addEventListener('click', () => {
    const found = T.anchorFromSelection();
    const aEl = found && answerTarget(found.range.startContainer);
    selAsk.hidden = true;
    document.getSelection()?.removeAllRanges();
    startNested(found, aEl);
  });

  async function renderRecent() {
    const box = $('#recent');
    if (!state.port) { box.textContent = ''; return; }
    try {
      const { lessons } = await call('lesson.list', { limit: 12 });
      box.textContent = '';
      if (!lessons.length) return;
      const h = document.createElement('h3');
      h.textContent = 'Recent Lessons';
      const list = document.createElement('div');
      list.className = 'recent';
      for (const l of lessons) {
        const a = document.createElement('a');
        a.href = l.url || '#';
        a.innerHTML = `${esc(l.title)} <small>· ${l.doubts} doubt${l.doubts === 1 ? '' : 's'}</small>`;
        a.addEventListener('click', (e) => { e.preventDefault(); if (l.url) chrome.tabs.create({ url: l.url, windowId: state.windowId }); });
        list.appendChild(a);
      }
      box.append(h, list);
    } catch {}
  }

  // ---------- settings ----------
  async function loadSettings() {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      if (settings) Object.assign(state.settings, settings);
    } catch {}
    $('#model').value = state.settings.model;
    $('#effort').value = state.settings.effort;
    const saveSettings = () => {
      state.settings.model = $('#model').value;
      state.settings.effort = $('#effort').value;
      chrome.storage.local.set({ settings: state.settings }).catch(() => {});
    };
    $('#model').addEventListener('change', saveSettings);
    $('#effort').addEventListener('change', saveSettings);
  }

  // Chrome sometimes leaves a suggested shortcut unassigned (a clash, or an unpacked load).
  async function checkShortcut() {
    try {
      const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'ask-selection');
      const key = cmd?.shortcut || '';
      $('#shortcutHint').hidden = !!key;
      $('#shortcutText').innerHTML = key ? `press <kbd>${esc(key)}</kbd>` : 'use the shortcut';
    } catch {}
  }
  $('#shortcutLink').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts', windowId: state.windowId }); });
  window.addEventListener('focus', checkShortcut);

  // ---------- start ----------
  (async () => {
    const w = await chrome.windows.getCurrent();
    state.windowId = w.id;
    await loadSettings();
    checkShortcut();
    connect();
    await syncActiveTab();
    const { pendingCapture } = await chrome.storage.session.get('pendingCapture');
    if (pendingCapture && Date.now() - pendingCapture.at < 20000) onCapture(pendingCapture);
    window.__ds = state; // for the tests
  })();
})();
