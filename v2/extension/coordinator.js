// Authoritative Doubt Stack v2 extension coordinator.
// Runs inside background.js (and directly inside offline browser tests).
// Owns:
//   - Native messaging connection + bidirectional chunking (<1 MB frame ceiling)
//   - Authoritative Lesson, Doubt, Turn, and Draft state (never trusted from host DOM)
//   - Seamless inline <-> side-panel surface routing without losing drafts or streaming Turns
//   - Strict extension-owned tool approval enforcement (only panel.html can resolve permissions;
//     content scripts never receive requestId and cannot grant approvals)
// Defines globalThis.DSCoordinator.
(() => {
  if (globalThis.DSCoordinator) return;

  const HOST = 'com.doubtstack.helper';
  const CHUNK_TARGET_BYTES = 450 * 1024;
  const encoder = new TextEncoder();
  const utf8Len = (s) => encoder.encode(s).length;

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

  const isDoubtBusy = (d) => !!(d && (d.turns || []).some((t) => t.st === 'pending' || t.st === 'streaming'));
  const isTerminalState = (st) => st === 'done' || st === 'stopped' || st === 'error' || st === 'interrupted';
  const now = () => new Date().toISOString();

  const normalizeMode = (m) => (m === 'thread' ? 'thread' : 'full');
  const defaultModeForDoubt = (d) => {
    const turns = d?.turns || [];
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]?.mode) return normalizeMode(turns[i].mode);
    }
    return 'full';
  };

  function createCoordinator(env) {
    const S = env.sourceUrl || globalThis.DSSourceUrl;
    const normUrl = (u) => (S ? S.normalizeSourceUrl(u) : String(u || ''));

    const state = {
      port: null,
      helper: null,
      helperError: null,
      limits: null,
      preferences: '',
      preferencesPath: '',
      settings: { model: 'claude-sonnet-5-5', effort: '', alwaysSidePanel: false, doubtLogTokenBudget: 70000 },
    };

    const cache = new Map();                // lessonId -> Lesson
    const cacheBySource = new Map();        // sourceKey -> Lesson
    const loadErrorBySource = new Map();    // sourceKey -> { sourceKey, url, message, code }
    const recoveredBySource = new Map();    // sourceKey -> boolean
    const inFlightLessons = new Map();      // sourceKey -> Promise<Lesson>
    const loadPromisesBySource = new Map(); // sourceKey -> Promise<Lesson | null>
    const saveChains = new Map();           // lessonId -> Promise
    const askingDoubts = new Set();         // `${lessonId}/${doubtUidOrId}`

    const tabs = new Map();                 // tabId -> { id, windowId, url, title, sourceKey }
    const draftsByTab = new Map();          // tabId -> draft
    const doubtSurface = new Map();         // `${tabId}:${lessonId}:${doubtId}` -> { surface: 'inline'|'panel', reason }
    const followupDrafts = new Map();       // `${tabId}:${lessonId}:${doubtId}` -> { text, caret }
    const missingByTab = new Map();         // tabId -> Set<doubtId>
    const foundByTabFrame = new Map();      // tabId -> Map<frameId, Set<doubtId>>
    const openState = new Map();            // `${tabId}:${lessonId}:${doubtId}` -> boolean (default true)

    // Authoritative pending approvals: requestId -> { requestId, lessonId, doubtId, turnId, attempt, tool, input, description }
    const pendingApprovals = new Map();

    // Native chunking + request/response
    const chunkBuffers = new Map();
    let reqSeq = 0;
    const waiting = new Map();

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

    function helperDown(err) {
      state.helper = null;
      state.helperError = /not found/i.test(err)
        ? 'The helper isn\'t installed. In a terminal, run: bash v2/helper/install.sh — then reconnect.'
        : /forbidden/i.test(err)
          ? 'The helper refused this extension. Re-run the install script; the extension ID may have changed.'
          : `The helper stopped: ${err} Reconnect to restart it.`;
      broadcastPanels();
      for (const tabId of tabs.keys()) broadcastTab(tabId);
    }

    function connect() {
      if (state.port) return;
      try {
        state.port = env.connectNative(HOST);
      } catch (e) {
        helperDown(e.message);
        return;
      }
      const port = state.port;
      port.onMessage.addListener(onHelperMessage);
      port.onDisconnect.addListener(() => {
        if (state.port !== port) return;
        const err = env.getLastError?.() || 'The helper closed.';
        state.port = null;
        chunkBuffers.clear();
        for (const [, w] of waiting) w.reject(new Error(err));
        waiting.clear();
        pendingApprovals.clear();
        for (const lesson of cache.values()) {
          for (const d of lesson.doubts || []) {
            for (const t of d.turns || []) {
              if (t.st === 'pending' || t.st === 'streaming') {
                t.st = 'interrupted';
                t.err = `Lost the helper: ${err} Reconnect and retry this question.`;
                t.updatedAt = now();
              }
            }
          }
        }
        helperDown(err);
      });
      const wasDown = !!state.helperError;
      call('hello').then((h) => {
        state.helper = h;
        state.helperError = null;
        if (h.preferencesPath) state.preferencesPath = h.preferencesPath;
        void call('preferences.get').then((p) => {
          state.preferences = String(p.content || '');
          if (p.path) state.preferencesPath = p.path;
          broadcastPanels();
        }).catch(() => {});
        if (wasDown) {
          for (const [tabId, tab] of tabs.entries()) {
            void loadLessonForTab(tabId, tab.url, { force: true });
          }
        }
        broadcastPanels();
        for (const tabId of tabs.keys()) broadcastTab(tabId);
      }).catch(() => {});
    }

    function call(type, payload = {}) {
      if (!state.port) connect();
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
      if (!state.port) connect();
      try { postPortMessage({ type, ...payload }); } catch {}
    }

    function onHelperMessage(rawMsg) {
      let m;
      try { m = reassembleChunk(rawMsg); } catch { return; }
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

    // ---------- Lesson model ----------
    const byId = (lesson, id) => lesson?.doubts.find((d) => d.id === id) || null;
    const kidsOf = (lesson, id) => (lesson?.doubts || []).filter((d) => d.parent === id);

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

    function applyMergedLesson(target, merged, idRemap = {}) {
      if (!target || !merged) return target;
      target.counter = Math.max(Number(target.counter || 0), Number(merged.counter || 0));
      if (merged.logSeqCounter != null || target.logSeqCounter != null) {
        target.logSeqCounter = Math.max(Number(target.logSeqCounter || 0), Number(merged.logSeqCounter || 0));
      }
      if (Array.isArray(merged.collapsedLogEntries)) {
        target.collapsedLogEntries = [...new Set([...(target.collapsedLogEntries || []), ...merged.collapsedLogEntries])];
      }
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
          cur.id = md.id;
          cur.uid = md.uid || cur.uid || crypto.randomUUID();
          cur.parent = md.parent;
          cur.seq = md.seq;
          if (!cur.snapshotId && md.snapshotId) cur.snapshotId = md.snapshotId;
          if (!cur.snapshotFile && md.snapshotFile) cur.snapshotFile = md.snapshotFile;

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
        }
        return { ok: true, res };
      });
      saveChains.set(lesson.id, run.catch(() => {}));
      return run;
    }

    async function loadLessonForTab(tabId, url, { force = false } = {}) {
      const sk = normUrl(url);
      if (!/^https?:|^file:/.test(url || '')) return null;
      if (!force && cacheBySource.has(sk) && !loadErrorBySource.has(sk)) {
        return cacheBySource.get(sk);
      }
      if (loadPromisesBySource.has(sk) && !force) {
        return loadPromisesBySource.get(sk);
      }
      const p = (async () => {
        try {
          const r = await call('lesson.find', { url });
          loadErrorBySource.delete(sk);
          recoveredBySource.set(sk, !!r.recoveredFromBackup);
          let l = r.lesson;
          if (l) {
            const cached = cache.get(l.id);
            l = cached ? applyMergedLesson(cached, l) : registerLesson(l);
          }
          return l;
        } catch (e) {
          loadErrorBySource.set(sk, { sourceKey: sk, url, message: e.message, code: e.code || null });
          return null;
        } finally {
          if (loadPromisesBySource.get(sk) === p) loadPromisesBySource.delete(sk);
          broadcastTab(tabId);
          broadcastPanels();
        }
      })();
      loadPromisesBySource.set(sk, p);
      return p;
    }

    async function ensureLesson(source, sourceKey) {
      const sk = sourceKey || normUrl(source.url);
      if (loadErrorBySource.has(sk)) {
        const err = loadErrorBySource.get(sk);
        throw new Error(err.message || 'Existing Lesson failed to load. Retry loading before asking.');
      }
      if (loadPromisesBySource.has(sk)) {
        const found = await loadPromisesBySource.get(sk).catch(() => null);
        if (found) return found;
        if (loadErrorBySource.has(sk)) throw new Error(loadErrorBySource.get(sk).message);
      }
      if (cacheBySource.has(sk)) return cacheBySource.get(sk);
      if (inFlightLessons.has(sk)) return inFlightLessons.get(sk);

      const p = (async () => {
        const existingRes = await call('lesson.find', { url: source.url });
        if (existingRes.lesson) {
          const cached = cache.get(existingRes.lesson.id);
          return cached ? applyMergedLesson(cached, existingRes.lesson) : registerLesson(existingRes.lesson);
        }
        const { id } = await call('lesson.newId', { source });
        return registerLesson({
          v: 2,
          id,
          title: source.title || source.url,
          created: now(),
          updated: now(),
          source: { url: source.url, title: source.title, firstCaptured: now() },
          snapshots: [],
          counter: 0,
          doubts: [],
        });
      })();
      inFlightLessons.set(sk, p);
      try {
        return await p;
      } finally {
        if (inFlightLessons.get(sk) === p) inFlightLessons.delete(sk);
      }
    }

    // ---------- Surface & view state builders ----------
    function rootOf(lesson, d) {
      let x = d;
      const seen = new Set();
      while (x && x.parent && !seen.has(x.id)) {
        seen.add(x.id);
        x = byId(lesson, x.parent);
      }
      return x || d;
    }

    function getSurfaceForDoubt(tabId, lesson, d) {
      if (state.settings.alwaysSidePanel) return { surface: 'panel', reason: 'setting' };
      const root = rootOf(lesson, d);
      const rec = doubtSurface.get(`${tabId}:${lesson.id}:${root.id}`);
      if (rec) return rec;
      return { surface: 'inline', reason: null };
    }

    function buildApprovalsForPanel(lessonId) {
      const out = [];
      for (const p of pendingApprovals.values()) {
        if (!lessonId || p.lessonId === lessonId) out.push({ ...p });
      }
      return out;
    }

    // Content scripts NEVER receive requestId — only a redacted notice directing to the side panel.
    function buildApprovalNoticesForContent(lessonId) {
      const notices = {};
      if (!lessonId) return notices;
      for (const p of pendingApprovals.values()) {
        if (p.lessonId !== lessonId) continue;
        notices[p.doubtId] = {
          count: (notices[p.doubtId]?.count || 0) + 1,
          tool: p.tool,
          url: p.tool === 'WebFetch' ? p.input?.url : undefined,
        };
      }
      return notices;
    }

    function buildFollowupDraftsForTab(tabId, lessonId) {
      const out = {};
      if (!lessonId) return out;
      const prefix = `${tabId}:${lessonId}:`;
      for (const [k, v] of followupDrafts.entries()) {
        if (k.startsWith(prefix)) out[k.slice(prefix.length)] = { ...v };
      }
      return out;
    }

    function buildOpenMapForTab(tabId, lessonId) {
      const out = {};
      if (!lessonId) return out;
      const prefix = `${tabId}:${lessonId}:`;
      for (const [k, v] of openState.entries()) {
        if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
      }
      return out;
    }

    function buildSurfacesForTab(tabId, lesson) {
      const out = {};
      if (!lesson) return out;
      for (const d of lesson.doubts || []) {
        if (!d.parent) out[d.id] = getSurfaceForDoubt(tabId, lesson, d);
      }
      return out;
    }

    function buildTabPayload(tabId, { forPanel = false } = {}) {
      const tab = tabs.get(tabId) || null;
      const sk = tab?.sourceKey || '';
      const lesson = sk ? (cacheBySource.get(sk) || null) : null;
      const draft = draftsByTab.get(tabId) || null;
      const validDraft = draft && draft.sourceKey === sk ? { ...draft } : null;
      if (validDraft && state.settings.alwaysSidePanel) {
        validDraft.surface = 'panel';
        validDraft.fallbackReason = 'setting';
      }
      const missing = [...(missingByTab.get(tabId) || [])];
      const base = {
        tab,
        lesson,
        draft: validDraft,
        surfaces: buildSurfacesForTab(tabId, lesson),
        followupDrafts: buildFollowupDraftsForTab(tabId, lesson?.id),
        openState: buildOpenMapForTab(tabId, lesson?.id),
        missing,
        settings: { ...state.settings },
        helper: state.helper,
        helperError: state.helperError,
        limits: state.limits,
        loadError: sk ? (loadErrorBySource.get(sk) || null) : null,
        recoveredFromBackup: sk ? !!recoveredBySource.get(sk) : false,
      };
      if (forPanel) {
        base.approvals = buildApprovalsForPanel(lesson?.id);
        base.preferences = state.preferences;
        base.preferencesPath = state.preferencesPath;
      } else {
        // Redacted: no requestId ever sent to page content scripts.
        base.approvalNotices = buildApprovalNoticesForContent(lesson?.id);
      }
      return base;
    }

    function tabsForLesson(lessonId) {
      const lesson = cache.get(lessonId);
      if (!lesson?.source?.url) return [];
      const sk = normUrl(lesson.source.url);
      const out = [];
      for (const [tabId, tab] of tabs.entries()) {
        if (tab.sourceKey === sk) out.push(tabId);
      }
      return out;
    }

    function broadcastTab(tabId) {
      if (!tabs.has(tabId)) return;
      const payload = buildTabPayload(tabId, { forPanel: false });
      env.sendToTab(tabId, { type: 'ds.tabState', payload });
    }

    function broadcastPanels(targetTabId = null) {
      const tabId = targetTabId ?? env.getActiveTabId?.();
      const payload = tabId != null ? buildTabPayload(tabId, { forPanel: true }) : {
        tab: null, lesson: null, draft: null, surfaces: {}, followupDrafts: {}, openState: {},
        missing: [], settings: { ...state.settings }, helper: state.helper, helperError: state.helperError,
        limits: state.limits, loadError: null, recoveredFromBackup: false, approvals: [],
        preferences: state.preferences, preferencesPath: state.preferencesPath,
      };
      env.sendToPanels({ type: 'ds.panelState', tabId, payload });
    }

    function broadcastLessonDelta(lessonId, doubtId, turnId, text) {
      const tids = tabsForLesson(lessonId);
      for (const tid of tids) {
        env.sendToTab(tid, { type: 'ds.textDelta', lessonId, doubtId, turnId, text });
      }
      env.sendToPanels({ type: 'ds.textDelta', lessonId, doubtId, turnId, text });
    }

    function broadcastForLesson(lessonId) {
      for (const tid of tabsForLesson(lessonId)) broadcastTab(tid);
      broadcastPanels();
    }

    // ---------- Asking & Turn lifecycle ----------
    async function askDraft(tabId, question, explicitMode = null) {
      const draft = draftsByTab.get(tabId);
      if (!draft || draft.submitting) return { ok: false, busy: true };
      const sk = draft.sourceKey;
      if (!draft.parentId && loadErrorBySource.has(sk)) {
        return { ok: false, error: loadErrorBySource.get(sk).message };
      }
      draft.submitting = true;
      broadcastTab(tabId);
      broadcastPanels(tabId);

      let lesson;
      try {
        lesson = draft.parentId
          ? (cache.get(draft.lessonId) || cacheBySource.get(sk))
          : await ensureLesson(draft.source, sk);
        if (!lesson) throw new Error('The Lesson for this doubt is no longer loaded.');
      } catch (e) {
        draft.submitting = false;
        broadcastTab(tabId);
        broadcastPanels(tabId);
        return { ok: false, error: e.message };
      }

      const parent = draft.parentId ? byId(lesson, draft.parentId) : null;
      const seq = (parent ? kidsOf(lesson, parent.id) : lesson.doubts.filter((d) => !d.parent)).length + 1;
      const d = {
        id: 'd' + (++lesson.counter),
        uid: crypto.randomUUID(),
        parent: parent ? parent.id : null,
        seq,
        frameId: draft.frameId ?? 0,
        anchor: draft.anchor,
        snapshotId: parent ? (parent.snapshotId || null) : null,
        snapshotFile: parent ? (parent.snapshotFile || null) : null,
        created: now(),
        turns: [],
      };
      lesson.doubts.push(d);

      // Carry the draft's surface (inline vs panel fallback) directly onto the new root Doubt!
      if (!parent) {
        doubtSurface.set(`${tabId}:${lesson.id}:${d.id}`, {
          surface: state.settings.alwaysSidePanel ? 'panel' : (draft.surface || 'inline'),
          reason: state.settings.alwaysSidePanel ? 'setting' : (draft.fallbackReason || null),
        });
        openState.set(`${tabId}:${lesson.id}:${d.id}`, true);
      } else {
        openState.set(`${tabId}:${lesson.id}:${d.id}`, true);
      }

      if (draftsByTab.get(tabId) === draft) draftsByTab.delete(tabId);
      broadcastForLesson(lesson.id);

      const qText = String(question || draft.text || '').trim() || 'Explain this passage.';
      const mode = normalizeMode(explicitMode || draft.mode || (parent ? defaultModeForDoubt(parent) : 'full'));
      await askTurn(lesson, d, qText, {
        mode,
        sourceText: !parent ? draft.sourceText : null,
        snapshotUrl: draft.source?.url || lesson.source?.url,
        snapshotTitle: draft.source?.title || lesson.source?.title,
      });
      return { ok: true, lessonId: lesson.id, doubtId: d.id };
    }

    async function askTurn(lesson, d, question, opts = {}) {
      if (!lesson || !d) return { ok: false };
      const lockKey = `${lesson.id}/${d.uid || d.id}`;
      if (isDoubtBusy(d) || askingDoubts.has(lockKey)) return { ok: false, busy: true };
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
        turn.mode = normalizeMode(opts.mode || turn.mode || defaultModeForDoubt(d));
        turn.st = 'pending';
        turn.a = '';
        turn.takeaway = undefined;
        turn.sources = undefined;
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
        lesson.logSeqCounter = Number(lesson.logSeqCounter || 0) + 1;
        turn = {
          id: 't_' + crypto.randomUUID(),
          attempt: 1,
          logSeq: lesson.logSeqCounter,
          mode: normalizeMode(opts.mode || defaultModeForDoubt(d)),
          factCheckLevel: opts.factCheckLevel || lesson.factCheckLevel || 'Notice',
          q: question,
          a: '',
          takeaway: '',
          st: 'pending',
          at: now(),
          updatedAt: now(),
          model: state.settings.model,
          effort: state.settings.effort || undefined,
          tools: [],
        };
        d.turns.push(turn);
      }

      broadcastForLesson(lesson.id);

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
        broadcastForLesson(lesson.id);
        return { ok: false, error: e.message };
      }

      if (!state.port) connect();
      if (!state.port) {
        turn.st = 'interrupted';
        turn.err = state.helperError || 'No helper connected.';
        turn.updatedAt = now();
        askingDoubts.delete(lockKey);
        broadcastForLesson(lesson.id);
        return { ok: false, error: turn.err };
      }

      post('ask', {
        lessonId: lesson.id,
        doubtId: d.id,
        turnId: turn.id,
        attempt: turn.attempt,
        mode: turn.mode,
        factCheckLevel: turn.factCheckLevel || lesson.factCheckLevel || 'Notice',
        doubtLogTokenBudget: Number(state.settings.doubtLogTokenBudget || 70000),
        question: turn.q,
        source: lesson.source,
        snapshotFile: d.snapshotFile || null,
        path: pathOf(lesson, d),
        anchor: d.anchor,
        history,
        model: turn.model,
        effort: turn.effort || '',
      });
      askingDoubts.delete(lockKey);
      return { ok: true, turnId: turn.id };
    }

    function onAnswerEvent(m) {
      if (m.ev === 'limits') {
        state.limits = m;
        broadcastPanels();
        return;
      }
      const lesson = cache.get(m.lessonId);
      const d = lesson?.doubts.find((x) => x.id === m.doubtId);
      if (!d) return;
      const turn = m.turnId
        ? d.turns.find((t) => t.id === m.turnId)
        : d.turns[d.turns.length - 1];
      if (!turn) return;
      if (m.attempt != null && Number(turn.attempt || 1) !== Number(m.attempt)) return;
      if (isTerminalState(turn.st)) return;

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
          broadcastLessonDelta(lesson.id, d.id, turn.id, turn.a);
          return;
        case 'tool':
          (turn.tools ||= []).push({ name: m.name, input: m.input });
          turn.updatedAt = now();
          break;
        case 'tool_error':
          (turn.toolErrors ||= []).push(m.message);
          turn.updatedAt = now();
          break;
        case 'permission':
          pendingApprovals.set(m.requestId, {
            requestId: m.requestId,
            lessonId: lesson.id,
            doubtId: d.id,
            turnId: turn.id,
            attempt: turn.attempt,
            tool: m.tool,
            input: m.input,
            description: m.description,
          });
          break;
        case 'done':
          Object.assign(turn, {
            a: m.text || turn.a,
            takeaway: m.takeaway || turn.takeaway || '',
            sources: Array.isArray(m.sources) && m.sources.length ? m.sources : turn.sources,
            st: m.stopped ? 'stopped' : 'done',
            timing: m.timing,
            usage: m.usage,
            model: m.model || turn.model,
            tools: m.tools || turn.tools,
            updatedAt: now(),
          });
          for (const [reqId, p] of pendingApprovals.entries()) {
            if (p.turnId === turn.id) pendingApprovals.delete(reqId);
          }
          void save(lesson).then(() => broadcastForLesson(lesson.id)).catch(() => {});
          break;
        case 'error':
          Object.assign(turn, {
            st: 'error',
            err: m.message + (m.stderr ? `\n\n${m.stderr}` : ''),
            a: m.text || turn.a,
            timing: m.timing,
            updatedAt: now(),
          });
          for (const [reqId, p] of pendingApprovals.entries()) {
            if (p.turnId === turn.id) pendingApprovals.delete(reqId);
          }
          void save(lesson).then(() => broadcastForLesson(lesson.id)).catch(() => {});
          break;
      }
      broadcastForLesson(lesson.id);
    }

    // ---------- Tab & navigation tracking ----------
    function setTabInfo(tabId, { url, title, windowId } = {}) {
      const prev = tabs.get(tabId);
      const nextUrl = url ?? prev?.url ?? '';
      const nextTitle = title ?? prev?.title ?? '';
      const nextWin = windowId ?? prev?.windowId ?? 1;
      const nextSk = normUrl(nextUrl);
      const sourceChanged = !prev || prev.sourceKey !== nextSk;

      tabs.set(tabId, { id: tabId, windowId: nextWin, url: nextUrl, title: nextTitle, sourceKey: nextSk });
      if (sourceChanged) {
        // Navigating a tab to a different Source clears its previous draft & missing set.
        const d = draftsByTab.get(tabId);
        if (d && d.sourceKey !== nextSk) draftsByTab.delete(tabId);
        missingByTab.delete(tabId);
        foundByTabFrame.delete(tabId);
        void loadLessonForTab(tabId, nextUrl);
      }
      broadcastTab(tabId);
      broadcastPanels();
    }

    function removeTab(tabId) {
      tabs.delete(tabId);
      draftsByTab.delete(tabId);
      missingByTab.delete(tabId);
      foundByTabFrame.delete(tabId);
      const prefix = `${tabId}:`;
      for (const k of [...doubtSurface.keys()]) if (k.startsWith(prefix)) doubtSurface.delete(k);
      for (const k of [...followupDrafts.keys()]) if (k.startsWith(prefix)) followupDrafts.delete(k);
      for (const k of [...openState.keys()]) if (k.startsWith(prefix)) openState.delete(k);
    }

    // ---------- Message router (strict sender trust boundary) ----------
    async function handleMessage(msg, sender = {}) {
      const fromPanel = env.isPanelSender(sender);
      const senderTabId = sender?.tab?.id ?? null;
      const senderFrameId = sender?.frameId ?? 0;

      // STRICT SECURITY BOUNDARY: only extension-owned panel.html can reply to tool approvals!
      if (msg.type === 'permission.reply') {
        if (!fromPanel) {
          return { ok: false, rejected: true, error: 'Tool approvals must come from extension-owned side panel UI.' };
        }
        const entry = pendingApprovals.get(msg.requestId);
        if (!entry) return { ok: false, error: 'Unknown or expired approval request.' };
        if (msg.turnId && entry.turnId !== msg.turnId) return { ok: false, error: 'Mismatched turnId.' };
        if (msg.lessonId && entry.lessonId !== msg.lessonId) return { ok: false, error: 'Mismatched lessonId.' };
        if (msg.doubtId && entry.doubtId !== msg.doubtId) return { ok: false, error: 'Mismatched doubtId.' };
        pendingApprovals.delete(msg.requestId);
        post('permission.reply', {
          lessonId: entry.lessonId,
          doubtId: entry.doubtId,
          turnId: entry.turnId,
          requestId: entry.requestId,
          allow: !!msg.allow,
        });
        broadcastForLesson(entry.lessonId);
        return { ok: true };
      }

      // Panel-only administrative actions
      if (fromPanel) {
        switch (msg.type) {
          case 'panel.getState': {
            const tid = msg.tabId ?? env.getActiveTabId?.();
            if (tid != null && msg.tabInfo) {
              setTabInfo(tid, msg.tabInfo);
              await loadLessonForTab(tid, msg.tabInfo.url, { force: !!msg.force });
            } else if (tid != null && tabs.has(tid) && msg.force) {
              await loadLessonForTab(tid, tabs.get(tid).url, { force: true });
            }
            return { ok: true, payload: tid != null ? buildTabPayload(tid, { forPanel: true }) : null };
          }
          case 'panel.reconnect':
            connect();
            return { ok: true };
          case 'panel.listLessons':
            return call('lesson.list', { limit: msg.limit || 12 }).then((r) => ({ ok: true, lessons: r.lessons }), (e) => ({ ok: false, error: e.message }));
          case 'panel.updateSettings': {
            const prevAlways = !!state.settings.alwaysSidePanel;
            Object.assign(state.settings, msg.settings || {});
            await env.saveSettings?.({ ...state.settings });
            if (!prevAlways && state.settings.alwaysSidePanel) {
              // Move active inline drafts to panel seamlessly.
              for (const draft of draftsByTab.values()) {
                draft.surface = 'panel';
                draft.fallbackReason = 'setting';
              }
            }
            for (const tid of tabs.keys()) broadcastTab(tid);
            broadcastPanels();
            return { ok: true, settings: { ...state.settings } };
          }
          case 'panel.showInline': {
            const tid = msg.tabId;
            const lesson = cache.get(msg.lessonId);
            if (!lesson) return { ok: false };
            const d = byId(lesson, msg.doubtId);
            if (!d) return { ok: false };
            const root = rootOf(lesson, d);
            doubtSurface.set(`${tid}:${lesson.id}:${root.id}`, { surface: 'inline', reason: null });
            openState.set(`${tid}:${lesson.id}:${root.id}`, true);
            broadcastTab(tid);
            broadcastPanels(tid);
            return { ok: true };
          }
          case 'panel.getPreferences':
            return call('preferences.get').then((r) => {
              state.preferences = String(r.content || '');
              if (r.path) state.preferencesPath = r.path;
              return { ok: true, content: state.preferences, path: state.preferencesPath };
            }, (e) => ({ ok: false, error: e.message }));
          case 'panel.savePreferences':
            return call('preferences.save', { content: String(msg.content ?? '') }).then((r) => {
              state.preferences = String(r.content || '');
              if (r.path) state.preferencesPath = r.path;
              broadcastPanels();
              return { ok: true, content: state.preferences, path: state.preferencesPath };
            }, (e) => ({ ok: false, error: e.message }));
          case 'panel.draftUpdate': {
            const d = draftsByTab.get(msg.tabId);
            if (d && (!msg.draftId || d.id === msg.draftId)) {
              if (typeof msg.text === 'string') d.text = msg.text;
              if (msg.caret !== undefined) d.caret = msg.caret;
              if (msg.mode !== undefined) {
                d.mode = normalizeMode(msg.mode);
                broadcastTab(msg.tabId);
                broadcastPanels(msg.tabId);
              }
            }
            return { ok: true };
          }
          case 'panel.draftCancel': {
            const d = draftsByTab.get(msg.tabId);
            if (d && (!msg.draftId || d.id === msg.draftId)) {
              draftsByTab.delete(msg.tabId);
              broadcastTab(msg.tabId);
              broadcastPanels(msg.tabId);
            }
            return { ok: true };
          }
          case 'panel.askDraft':
            return askDraft(msg.tabId, msg.question, msg.mode);
          case 'panel.nestedDraft': {
            const lesson = cache.get(msg.lessonId);
            const tab = tabs.get(msg.tabId);
            if (!lesson || !tab) return { ok: false };
            const parent = msg.parentId ? byId(lesson, msg.parentId) : null;
            const draft = {
              id: crypto.randomUUID(),
              tabId: msg.tabId,
              frameId: 0,
              parentId: msg.parentId,
              lessonId: lesson.id,
              anchor: msg.anchor,
              source: { url: tab.url, title: tab.title },
              sourceKey: tab.sourceKey,
              sourceText: null,
              text: '',
              caret: null,
              mode: parent ? defaultModeForDoubt(parent) : 'full',
              surface: 'panel',
              fallbackReason: null,
              submitting: false,
            };
            draftsByTab.set(msg.tabId, draft);
            broadcastTab(msg.tabId);
            broadcastPanels(msg.tabId);
            return { ok: true, draft };
          }
          case 'panel.askFollowup': {
            const lesson = cache.get(msg.lessonId);
            const d = byId(lesson, msg.doubtId);
            if (!lesson || !d) return { ok: false };
            const fKey = `${msg.tabId}:${lesson.id}:${d.id}`;
            const prevDraft = followupDrafts.get(fKey);
            followupDrafts.delete(fKey);
            const mode = normalizeMode(msg.mode || prevDraft?.mode || defaultModeForDoubt(d));
            return askTurn(lesson, d, msg.question, { mode });
          }
          case 'panel.followupDraftUpdate': {
            if (msg.tabId != null && msg.lessonId && msg.doubtId) {
              const fKey = `${msg.tabId}:${msg.lessonId}:${msg.doubtId}`;
              const prev = followupDrafts.get(fKey) || {};
              const next = {
                text: typeof msg.text === 'string' ? msg.text : (prev.text || ''),
                caret: msg.caret !== undefined ? msg.caret : (prev.caret || null),
                mode: msg.mode !== undefined ? normalizeMode(msg.mode) : prev.mode,
              };
              followupDrafts.set(fKey, next);
              if (msg.mode !== undefined) {
                broadcastTab(msg.tabId);
                broadcastPanels(msg.tabId);
              }
            }
            return { ok: true };
          }
          case 'panel.retryTurn': {
            const lesson = cache.get(msg.lessonId);
            const d = byId(lesson, msg.doubtId);
            const t = d?.turns?.find((x) => x.id === msg.turnId);
            if (!lesson || !d || !t) return { ok: false };
            return askTurn(lesson, d, t.q, { retryTurn: t });
          }
          case 'panel.stopTurn': {
            const lesson = cache.get(msg.lessonId);
            const d = byId(lesson, msg.doubtId);
            const active = (d?.turns || []).find((t) => t.st === 'pending' || t.st === 'streaming');
            if (!lesson || !d || !active) return { ok: false };
            post('stop', { lessonId: lesson.id, doubtId: d.id, turnId: active.id });
            return { ok: true };
          }
        }
      }

      // Content-script actions (always bound to sender.tab.id, never able to forge another tab or approve tools)
      if (senderTabId == null) return { ok: false };

      switch (msg.type) {
        case 'cs.ready': {
          const tabUrl = sender.tab.url || msg.url || '';
          const tabTitle = sender.tab.title || msg.title || '';
          setTabInfo(senderTabId, { url: tabUrl, title: tabTitle, windowId: sender.tab.windowId });
          await loadLessonForTab(senderTabId, tabUrl);
          return { ok: true, frameId: senderFrameId, payload: buildTabPayload(senderTabId, { forPanel: false }) };
        }
        case 'cs.navigated': {
          // Only top-frame navigation changes the tab's canonical Source URL.
          if (senderFrameId === 0) {
            const tabUrl = msg.url || sender.tab.url || '';
            const tabTitle = msg.title || sender.tab.title || '';
            setTabInfo(senderTabId, { url: tabUrl, title: tabTitle, windowId: sender.tab.windowId });
          }
          return { ok: true };
        }
        case 'cs.capture': {
          // Use the top-level tab URL for nested srcdoc / about:blank frames so artifacts belong to the tab's Lesson.
          const isFallbackFrame = !msg.source?.url || /^about:(srcdoc|blank)/i.test(msg.source.url);
          const canonicalPageUrl = (senderFrameId !== 0 || isFallbackFrame)
            ? (sender.tab.url || msg.source?.url || '')
            : (msg.source?.url || sender.tab.url || '');
          const canonicalTitle = (senderFrameId !== 0 || isFallbackFrame)
            ? (sender.tab.title || msg.source?.title || canonicalPageUrl)
            : (msg.source?.title || sender.tab.title || canonicalPageUrl);
          const sk = normUrl(canonicalPageUrl);
          setTabInfo(senderTabId, { url: canonicalPageUrl, title: canonicalTitle, windowId: sender.tab.windowId });

          const usePanel = state.settings.alwaysSidePanel || msg.surface === 'panel';
          const parentLesson = msg.parentId ? (cache.get(msg.lessonId) || cacheBySource.get(sk)) : null;
          const parentDoubt = (parentLesson && msg.parentId) ? byId(parentLesson, msg.parentId) : null;
          const inheritedMode = msg.mode
            ? normalizeMode(msg.mode)
            : (parentDoubt ? defaultModeForDoubt(parentDoubt) : 'full');
          const draft = {
            id: crypto.randomUUID(),
            tabId: senderTabId,
            frameId: senderFrameId,
            parentId: msg.parentId || null,
            lessonId: msg.lessonId || null,
            anchor: msg.anchor,
            source: { url: canonicalPageUrl, title: canonicalTitle },
            sourceKey: sk,
            sourceText: msg.pageText || '',
            text: '',
            caret: null,
            mode: inheritedMode,
            surface: usePanel ? 'panel' : 'inline',
            fallbackReason: state.settings.alwaysSidePanel ? 'setting' : (msg.fallbackReason || null),
            submitting: false,
          };
          draftsByTab.set(senderTabId, draft);
          broadcastTab(senderTabId);
          broadcastPanels(senderTabId);
          return { ok: true, draft, usePanel };
        }
        case 'cs.draftUpdate': {
          const d = draftsByTab.get(senderTabId);
          if (d && (!msg.draftId || d.id === msg.draftId)) {
            if (typeof msg.text === 'string') d.text = msg.text;
            if (msg.caret !== undefined) d.caret = msg.caret;
            if (msg.mode !== undefined) {
              d.mode = normalizeMode(msg.mode);
              broadcastTab(senderTabId);
              broadcastPanels(senderTabId);
            }
          }
          return { ok: true };
        }
        case 'cs.draftCancel': {
          const d = draftsByTab.get(senderTabId);
          if (d && (!msg.draftId || d.id === msg.draftId)) {
            draftsByTab.delete(senderTabId);
            broadcastTab(senderTabId);
            broadcastPanels(senderTabId);
          }
          return { ok: true };
        }
        case 'cs.askDraft': {
          const d = draftsByTab.get(senderTabId);
          if (d && typeof msg.text === 'string') d.text = msg.text;
          if (d && msg.mode !== undefined) d.mode = normalizeMode(msg.mode);
          return askDraft(senderTabId, msg.question ?? msg.text, msg.mode);
        }
        case 'cs.followupDraftUpdate': {
          if (msg.lessonId && msg.doubtId) {
            const fKey = `${senderTabId}:${msg.lessonId}:${msg.doubtId}`;
            const prev = followupDrafts.get(fKey) || {};
            followupDrafts.set(fKey, {
              text: typeof msg.text === 'string' ? msg.text : (prev.text || ''),
              caret: msg.caret !== undefined ? msg.caret : (prev.caret || null),
              mode: msg.mode !== undefined ? normalizeMode(msg.mode) : prev.mode,
            });
            if (msg.mode !== undefined) {
              broadcastTab(senderTabId);
              broadcastPanels(senderTabId);
            }
          }
          return { ok: true };
        }
        case 'cs.askFollowup': {
          const lesson = cache.get(msg.lessonId);
          const d = byId(lesson, msg.doubtId);
          if (!lesson || !d) return { ok: false };
          const fKey = `${senderTabId}:${lesson.id}:${d.id}`;
          const prev = followupDrafts.get(fKey);
          followupDrafts.delete(fKey);
          const mode = normalizeMode(msg.mode || prev?.mode || defaultModeForDoubt(d));
          return askTurn(lesson, d, msg.question, { mode });
        }
        case 'cs.retryTurn': {
          const lesson = cache.get(msg.lessonId);
          const d = byId(lesson, msg.doubtId);
          const t = d?.turns?.find((x) => x.id === msg.turnId);
          if (!lesson || !d || !t) return { ok: false };
          return askTurn(lesson, d, t.q, { retryTurn: t });
        }
        case 'cs.stopTurn': {
          const lesson = cache.get(msg.lessonId);
          const d = byId(lesson, msg.doubtId);
          const active = (d?.turns || []).find((t) => t.st === 'pending' || t.st === 'streaming');
          if (!lesson || !d || !active) return { ok: false };
          post('stop', { lessonId: lesson.id, doubtId: d.id, turnId: active.id });
          return { ok: true };
        }
        case 'cs.toggleOpen': {
          if (msg.lessonId && msg.doubtId) {
            const k = `${senderTabId}:${msg.lessonId}:${msg.doubtId}`;
            const cur = openState.has(k) ? openState.get(k) : true;
            openState.set(k, msg.open !== undefined ? !!msg.open : !cur);
            broadcastTab(senderTabId);
          }
          return { ok: true };
        }
        case 'cs.fallbackToPanel': {
          if (msg.target === 'draft') {
            const d = draftsByTab.get(senderTabId);
            if (d) {
              if (typeof msg.draftText === 'string') d.text = msg.draftText;
              if (msg.caret !== undefined) d.caret = msg.caret;
              d.surface = 'panel';
              d.fallbackReason = msg.reason || 'fallback';
            }
          }
          if (msg.lessonId && msg.doubtId) {
            const lesson = cache.get(msg.lessonId);
            const d = byId(lesson, msg.doubtId);
            if (lesson && d) {
              const root = rootOf(lesson, d);
              doubtSurface.set(`${senderTabId}:${lesson.id}:${root.id}`, {
                surface: 'panel',
                reason: msg.reason || 'fallback',
              });
              if (typeof msg.followupText === 'string') {
                followupDrafts.set(`${senderTabId}:${lesson.id}:${d.id}`, {
                  text: msg.followupText,
                  caret: msg.followupCaret || null,
                });
              }
              if (msg.draftText !== undefined) {
                const draft = draftsByTab.get(senderTabId);
                if (draft && draft.lessonId === lesson.id) {
                  draft.text = msg.draftText;
                  if (msg.caret !== undefined) draft.caret = msg.caret;
                  draft.surface = 'panel';
                  draft.fallbackReason = msg.reason || 'fallback';
                }
              }
            }
          }
          broadcastTab(senderTabId);
          broadcastPanels(senderTabId);
          return { ok: true };
        }
        case 'cs.marksStatus': {
          const tab = tabs.get(senderTabId);
          if (!tab) return { ok: true };
          let byFrame = foundByTabFrame.get(senderTabId);
          if (!byFrame) {
            byFrame = new Map();
            foundByTabFrame.set(senderTabId, byFrame);
          }
          byFrame.set(senderFrameId, new Set(msg.found || []));

          const unionFound = new Set();
          for (const s of byFrame.values()) for (const id of s) unionFound.add(id);

          const prevMissing = missingByTab.get(senderTabId) || new Set();
          const lesson = cacheBySource.get(tab.sourceKey);
          const nextMissing = new Set();
          if (lesson) {
            for (const d of lesson.doubts || []) {
              if (!d.parent && !unionFound.has(d.id)) nextMissing.add(d.id);
            }
          } else {
            for (const id of msg.missing || []) {
              if (!unionFound.has(id)) nextMissing.add(id);
            }
          }
          missingByTab.set(senderTabId, nextMissing);

          if (lesson) {
            // Unmounted passage -> automatically surface in panel while preserving active draft/stream.
            for (const did of nextMissing) {
              const key = `${senderTabId}:${lesson.id}:${did}`;
              const cur = doubtSurface.get(key);
              if (!cur || cur.surface === 'inline') {
                doubtSurface.set(key, { surface: 'panel', reason: 'unmounted' });
              }
            }
            // Passage scrolled back (virtualized row remounted) -> restore inline cleanly if it was parked for 'unmounted' only!
            for (const did of prevMissing) {
              if (!nextMissing.has(did)) {
                const key = `${senderTabId}:${lesson.id}:${did}`;
                const cur = doubtSurface.get(key);
                if (cur && cur.surface === 'panel' && cur.reason === 'unmounted' && !state.settings.alwaysSidePanel) {
                  doubtSurface.set(key, { surface: 'inline', reason: null });
                }
              }
            }
          }
          broadcastTab(senderTabId);
          broadcastPanels(senderTabId);
          return { ok: true };
        }
        case 'cs.markClicked': {
          broadcastPanels(senderTabId);
          env.sendToPanels({ type: 'ds.focusDoubt', tabId: senderTabId, doubtId: msg.doubtId });
          return { ok: true };
        }
      }
      return { ok: false };
    }

    async function init() {
      const saved = await env.loadSettings?.();
      if (saved && typeof saved === 'object') {
        Object.assign(state.settings, saved);
      }
      connect();
    }

    return {
      init,
      connect,
      state,
      cache,
      cacheBySource,
      draftsByTab,
      pendingApprovals,
      setTabInfo,
      removeTab,
      loadLessonForTab,
      buildTabPayload,
      handleMessage,
      broadcastTab,
      broadcastPanels,
    };
  }

  globalThis.DSCoordinator = { createCoordinator };
})();
