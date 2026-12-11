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

  const normalizeMode = (m) => (m === 'btw' ? 'btw' : (m === 'thread' ? 'thread' : 'full'));

  function parseBtwPrefix(raw) {
    const text = String(raw || '').trim();
    const m = /^\/btw(?:\s+([\s\S]*))?$/i.exec(text);
    if (!m) return { isBtw: false, cleaned: text };
    return { isBtw: true, cleaned: String(m[1] || '').trim() };
  }

  function generateShortTitle(question, anchor) {
    let s = String(question || '').trim();
    s = s.replace(/^\/btw\b\s*/i, '');
    s = s.replace(/\[[A-Z_]+(?::[^\]]*)?\]/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    s = s.replace(/^[\s\-—:]+/, '').replace(/[\s\-—:.,;]+$/, '').trim();
    if (!s) {
      const fallback = String(anchor?.label || anchor?.quote || '').replace(/\s+/g, ' ').trim();
      s = fallback || 'Untitled doubt';
    }
    const maxLen = 46;
    if (s.length <= maxLen) return s;
    const cut = s.slice(0, maxLen - 1);
    const lastSpace = cut.lastIndexOf(' ');
    const trimmed = (lastSpace >= 18 ? cut.slice(0, lastSpace) : cut).replace(/[\s\-—:.,;]+$/, '');
    return trimmed + '…';
  }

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

  const defaultModeForDoubt = (d) => {
    if (d?.kind === 'btw') return 'btw';
    const turns = d?.turns || [];
    if (d?.promotedAt) {
      for (let i = turns.length - 1; i >= 0; i--) {
        const t = turns[i];
        if (t?.mode && t.mode !== 'btw' && (!t.at || t.at >= d.promotedAt)) {
          return normalizeMode(t.mode);
        }
      }
      return 'full';
    }
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]?.mode && turns[i].mode !== 'btw') return normalizeMode(turns[i].mode);
    }
    return 'full';
  };

  function createCoordinator(env) {
    const S = env.sourceUrl || globalThis.DSSourceUrl;
    const normUrl = (u) => (S ? S.normalizeSourceUrl(u) : String(u || ''));
    const undoDurationMs = Math.max(50, Number(env.undoDurationMs || 10_000));

    const state = {
      port: null,
      helper: null,
      helperError: null,
      limits: null,
      preferences: '',
      preferencesPath: '',
      settings: { model: 'claude-sonnet-5-5', effort: '', alwaysSidePanel: false, panelLayout: 'references', doubtLogTokenBudget: 70000, crossLessonReading: true, subagents: false, sandboxedBash: false, packageInstalls: false, internetInBash: false, autoFold: true, newestFirst: false, clearSelectionOnType: true, factCheckLevel: 'Notice', askFactCheckLevel: true, watchListerModel: 'haiku', watchJudgeModel: '', watchMaxClaims: 12, watchMaxMarks: 3 },
    };

    const cache = new Map();                // lessonId -> Lesson
    const sourceLessons = new Map();       // sourceKey -> newest-created-first Lesson summaries
    const cacheBySource = new Map();        // sourceKey -> Lesson
    const loadErrorBySource = new Map();    // sourceKey -> { sourceKey, url, message, code }
    const recoveredBySource = new Map();    // sourceKey -> boolean
    const lessonSetups = new Map();        // Source identity -> one non-blocking setup, independent of drafts
    let topicOptions = [];
    const inFlightLessons = new Map();      // sourceKey -> Promise<Lesson>
    const loadPromisesBySource = new Map(); // sourceKey -> Promise<Lesson | null>
    const saveChains = new Map();           // lessonId -> Promise
    const askingDoubts = new Set();         // `${lessonId}/${doubtUidOrId}`

    const tabs = new Map();                 // tabId -> { id, windowId, url, title, sourceKey }
    const sourceWarningBySource = new Map();
    const pagePicturesByTab = new Map();
    const newLessonInFlight = new Set();
    const pageTextByTab = new Map();        // tabId -> string (latest captured Source text)
    const aiAnswersByTab = new Map();       // tabId -> Array<{ answerId, answerIndex, label, excerpt, fullText }>
    const draftsByTab = new Map();          // tabId -> draft
    const doubtSurface = new Map();         // `${tabId}:${lessonId}:${doubtId}` -> { surface: 'inline'|'panel', reason }
    const followupDrafts = new Map();       // `${tabId}:${lessonId}:${doubtId}` -> { text, caret, mode }
    const missingByTab = new Map();         // tabId -> Set<doubtId>
    const foundByTabFrame = new Map();      // tabId -> Map<frameId, Set<doubtId>>
    const readingByTab = new Map();          // frame-local page order and reading position (UI only)
    const openState = new Map();            // `${tabId}:${lessonId}:${doubtId}` -> boolean (default true)
    const activeTabByGroup = new Map();     // `${tabId}:${lessonId}:${groupKey}` -> doubtId | '__draft__'
    const undoToastByLesson = new Map();    // lessonId -> UndoToastRecord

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
      if (m.type === 'watch' && m.lesson && cache.has(m.lesson.id)) { applyMergedLesson(cache.get(m.lesson.id), m.lesson); broadcastForLesson(m.lesson.id); }
      if (m.type === 'ev') onAnswerEvent(m);
    }

    // ---------- Lesson model ----------
    const byId = (lesson, id) => lesson?.doubts.find((d) => d.id === id) || null;
    const kidsOf = (lesson, id) => (lesson?.doubts || []).filter((d) => d.parent === id);

    function isDeletedInLesson(lesson, d) {
      const seen = new Set();
      for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
        seen.add(x.id);
        if (x.status === 'deleted') return true;
      }
      return false;
    }

    function isBtwInLesson(lesson, d) {
      const seen = new Set();
      for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
        seen.add(x.id);
        if (x.kind === 'btw') return true;
      }
      return false;
    }

    function nextSiblingSeq(lesson, parentId) {
      const pid = parentId || null;
      // Include deleted tombstones so sibling numbers never shift and deleted numbers are never reused.
      const siblings = (lesson?.doubts || []).filter(
        (x) => (x.parent || null) === pid && x.status !== 'held' && x.kind !== 'btw',
      );
      return siblings.reduce((m, x) => Math.max(m, Number(x.seq || 0)), 0) + 1;
    }

    function collectSubtree(lesson, rootId, { includeDeleted = false } = {}) {
      const root = byId(lesson, rootId);
      if (!root) return [];
      const out = [];
      const queue = [root];
      const seen = new Set();
      while (queue.length) {
        const cur = queue.shift();
        if (!cur || seen.has(cur.id)) continue;
        if (!includeDeleted && cur.status === 'deleted') continue;
        seen.add(cur.id);
        out.push(cur);
        for (const child of kidsOf(lesson, cur.id)) {
          if (!seen.has(child.id)) queue.push(child);
        }
      }
      return out;
    }

    function labelOf(lesson, d) {
      if (!d) return '';
      if (d.status === 'held') return d.kind === 'btw' ? 'btw (held)' : 'Held';
      if (d.kind === 'btw') {
        if (!d.parent) return 'btw';
        const parts = [];
        const seen = new Set();
        for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
          seen.add(x.id);
          parts.unshift(x.kind === 'btw' && !x.parent ? 'btw' : (x.seq != null ? x.seq : 'btw'));
        }
        return parts.join('.');
      }
      const parts = [];
      const seen = new Set();
      for (let x = d; x && !seen.has(x.id); x = x.parent ? byId(lesson, x.parent) : null) {
        seen.add(x.id);
        parts.unshift(x.seq != null ? x.seq : (x.kind === 'btw' ? 'btw' : '?'));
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

    function registerLesson(lesson, { selectSource = true } = {}) {
      if (!lesson) return null;
      for (const d of lesson.doubts || []) {
        if (!d.uid) d.uid = crypto.randomUUID();
        for (const t of d.turns || []) {
          if (!t.id) t.id = 't_' + crypto.randomUUID();
          if (!t.attempt) t.attempt = 1;
        }
      }
      cache.set(lesson.id, lesson);
      if (selectSource && lesson.source?.url) cacheBySource.set(normUrl(lesson.source.url), lesson);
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
      for (const key of ['factCheckLevel', 'factCheckUpdatedAt', 'factCheckSetupPending', 'dismissedFlags', 'watchScans']) {
        if (merged[key] !== undefined) target[key] = merged[key];
      }
      if (Array.isArray(merged.connectors)) target.connectors = merged.connectors;
      if (merged.connectorPrivate) target.connectorPrivate = true;
      target.updated = merged.updated || target.updated;
      if (Array.isArray(merged.snapshots)) target.snapshots = merged.snapshots;
      if (Array.isArray(merged.library)) target.library = merged.library;
      if (merged.libraryCounters && typeof merged.libraryCounters === 'object') target.libraryCounters = merged.libraryCounters;
      if (merged.privacy === 'private' || merged.privacy === 'public') target.privacy = merged.privacy;
      if (merged.topicId !== undefined && Number(merged.topicRev || 0) >= Number(target.topicRev || 0)) {
        target.topicId = merged.topicId;
        target.topicRev = merged.topicRev || 0;
        target.topicSetupDone = !!merged.topicSetupDone;
      }
      if (Array.isArray(merged.chatCitations)) target.chatCitations = merged.chatCitations;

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
          if (!cur.snapshotId && md.snapshotId) cur.snapshotId = md.snapshotId;
          if (!cur.snapshotFile && md.snapshotFile) cur.snapshotFile = md.snapshotFile;
          if (!cur.title && md.title) cur.title = md.title;
          // Picture Anchors: once the helper saved the PNG, drop the transient data URL for @pic-N.
          if (md.anchor?.picture?.handle && cur.anchor?.picture && !cur.anchor.picture.handle) cur.anchor = md.anchor;
          if (md.askedInChat) cur.askedInChat = true;
          if (!cur.kind && md.kind) cur.kind = md.kind;
          if (!cur.status && md.status) cur.status = md.status;
          const mdRev = Number(md.metaRev || 0);
          const curRev = Number(cur.metaRev || 0);
          const mdUp = String(md.updatedAt || '');
          const curUp = String(cur.updatedAt || '');
          if (mdRev > curRev || (mdRev === curRev && mdUp >= curUp)) {
            if (md.seq !== undefined) cur.seq = md.seq;
            if (md.status !== undefined) cur.status = md.status;
            if (md.kind !== undefined) cur.kind = md.kind;
            if (md.title !== undefined) cur.title = md.title;
            if (md.heldQuestion !== undefined) cur.heldQuestion = md.heldQuestion;
            if (md.heldMode !== undefined) cur.heldMode = md.heldMode;
            if (md.deletedAt !== undefined) cur.deletedAt = md.deletedAt;
            if (md.promotedAt !== undefined) cur.promotedAt = md.promotedAt;
            cur.metaRev = mdRev;
            if (md.updatedAt) cur.updatedAt = md.updatedAt;
          } else if (cur.seq === undefined && md.seq !== undefined) {
            cur.seq = md.seq;
          }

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
                const prevLogSeq = ct.logSeq;
                const prevTraceFile = ct.traceFile;
                Object.assign(ct, mt);
                if (ct.logSeq == null && prevLogSeq != null) ct.logSeq = prevLogSeq;
                if (!ct.traceFile && prevTraceFile) ct.traceFile = prevTraceFile;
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
      // Preserve newly created local doubts that have not yet been returned by an in-flight save.
      const seenUids = new Set(nextDoubts.map((d) => d.uid).filter(Boolean));
      const seenIds = new Set(nextDoubts.map((d) => d.id).filter(Boolean));
      for (const cur of target.doubts || []) {
        const already = (cur.uid && seenUids.has(cur.uid)) || (!cur.uid && seenIds.has(cur.id));
        if (!already) nextDoubts.push(cur);
      }
      target.doubts = nextDoubts;
      return target;
    }

    function rememberSourceLesson(lesson) {
      if (!lesson?.source?.url) return;
      const sk = normUrl(lesson.source.url);
      const entries = (sourceLessons.get(sk) || []).filter(l => l.id !== lesson.id);
      entries.push({ id: lesson.id, title: lesson.title, url: lesson.source.url, created: lesson.created, updated: lesson.updated });
      entries.sort((a, b) => String(b.created).localeCompare(String(a.created)) || b.id.localeCompare(a.id));
      sourceLessons.set(sk, entries);
    }

    function save(lesson, opts = {}) {
      if (!lesson) return Promise.resolve({ ok: false, error: new Error('No lesson') });
      const prev = saveChains.get(lesson.id) || Promise.resolve();
      const run = prev.catch(() => {}).then(async () => {
        const res = await call('lesson.save', {
          lesson,
          sourceText: typeof opts.sourceText === 'string' ? opts.sourceText : null,
          sourceAsset: opts.sourceAsset || null,
          sourcePictures: opts.sourceText ? (opts.sourcePictures || []) : [],
          forDoubtUid: opts.forDoubtUid || null,
          forDoubtId: opts.forDoubtId || null,
          snapshotUrl: opts.snapshotUrl || lesson.source?.url || null,
          snapshotTitle: opts.snapshotTitle || lesson.source?.title || null,
        });
        if (res.warning) sourceWarningBySource.set(normUrl(lesson.source?.url), res.warning);
        if (res.lesson) {
          applyMergedLesson(lesson, res.lesson, res.idRemap || {});
          rememberSourceLesson(lesson);
        }
        return { ok: true, res };
      });
      saveChains.set(lesson.id, run.catch(() => {}));
      return run;
    }

    async function prepareLessonFromOrigin(tabId, originLink, { forceNew = false, token } = {}) {
      const tab = tabs.get(tabId);
      if (!tab || !originLink?.lessonId || !originLink?.doubtUid || (!forceNew && cacheBySource.has(tab.sourceKey))) return { ok: false };
      const parent = cache.get(originLink.lessonId) || (await call('lesson.load', { id: originLink.lessonId })).lesson;
      if (!parent) return { ok: false };
      if (forceNew) cacheBySource.delete(tab.sourceKey);
      lessonSetups.delete(tab.sourceKey);
      const setup = beginLessonSetup({ url: tab.url, title: tab.title, originLink: { lessonId: parent.id, doubtUid: originLink.doubtUid } }, tab.sourceKey,
        { inherited: true, topicId: parent.topicId, forceNew });
      if (token) setup.originToken = token;
      broadcastTab(tabId); broadcastPanels(tabId);
      return { ok: true };
    }

    async function prepareHandoffOrigin(tabId, url) {
      const origin = await handoff?.peekOrigin(tabId, url);
      if (!origin) return false;
      const sk = normUrl(url);
      if (lessonSetups.get(sk)?.originToken !== origin.token) {
        await loadPromisesBySource.get(sk)?.catch(() => {});
        await prepareLessonFromOrigin(tabId, origin.originLink, { forceNew: true, token: origin.token });
      }
      return true;
    }

    async function loadLessonForTab(tabId, url, { force = false } = {}) {
      if (await prepareHandoffOrigin(tabId, url)) return null;
      const sk = normUrl(url);
      if (!/^https?:|^file:/.test(url || '')) return null;
      if (lessonSetups.get(sk)?.forceNew && !lessonSetups.get(sk)?.lessonId) return null;
      if (!force && cacheBySource.has(sk) && !loadErrorBySource.has(sk)) {
        return cacheBySource.get(sk);
      }
      if (loadPromisesBySource.has(sk) && !force) {
        return loadPromisesBySource.get(sk);
      }
      const p = (async () => {
        try {
          const [r, listing] = await Promise.all([call('lesson.find', { url }), call('lesson.forSource', { url })]);
          sourceLessons.set(sk, listing.lessons || []);
          loadErrorBySource.delete(sk);
          recoveredBySource.set(sk, !!r.recoveredFromBackup);
          let l = r.lesson;
          if (l) {
            const cached = cache.get(l.id);
            l = cached ? applyMergedLesson(cached, l) : registerLesson(l);
            cacheBySource.set(sk, l); // A saved reader may have cached it without selecting a live Source.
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

    function beginLessonSetup(source, sk = normUrl(source.url), options = {}) {
      if (lessonSetups.has(sk)) return lessonSetups.get(sk);
      const setup = { id: crypto.randomUUID(), source: { ...source }, sourceKey: sk,
        topicId: options.topicId ?? null, pending: !options.inherited, done: false, visible: true,
        forceNew: !!options.forceNew, lessonId: null, factCheckLevel: state.settings.factCheckLevel || 'Notice', factCheckDone: state.settings.askFactCheckLevel === false };
      lessonSetups.set(sk, setup);
      void call('topics.list').then(r => { topicOptions = r.topics || []; broadcastPanels(); }).catch(() => {});
      if (options.inherited) return setup;
      // Do not await this path from capture, typing, first ask, or reader initialization.
      void call('topics.suggest', { source, inheritFromLessonId: options.inheritFromLessonId }).then(async r => {
        if (lessonSetups.get(sk) !== setup || setup.done) return;
        setup.topicId = r.topicId || null;
        if (setup.lessonId) {
          const lesson = cache.get(setup.lessonId);
          if (lesson) {
            await save(lesson);
            if (lessonSetups.get(sk) !== setup || setup.done) return;
            const result = await call('topics.assign', { lessonId: lesson.id, topicId: setup.topicId,
              automatic: true, expectedRev: Number(lesson.topicRev || 0) });
            applyMergedLesson(lesson, result.lesson);
            setup.topicId = result.lesson.topicId || null;
            if (result.lesson.topicSetupDone) setup.done = true;
          }
        }
      }).catch(() => {}).finally(() => {
        setup.pending = false;
        for (const [tid, tab] of tabs) if (tab.sourceKey === sk) broadcastTab(tid);
        broadcastPanels();
      });
      return setup;
    }

    async function chooseSetupFactCheck(msg) {
      const tab = tabs.get(msg.tabId);
      const setup = tab && lessonSetups.get(tab.sourceKey);
      if (!setup || setup.id !== msg.setupId || !['Off', 'Notice', 'Check', 'Watch'].includes(msg.level)) return { ok: false };
      setup.factCheckLevel = msg.level;
      setup.factCheckDone = true;
      const lesson = await ensureLesson(setup.source, tab.sourceKey);
      lesson.factCheckLevel = msg.level;
      await save(lesson);
      const res = await call('factCheck.setLevel', { lessonId: lesson.id, level: msg.level });
      applyMergedLesson(lesson, res.lesson);
      broadcastForLesson(lesson.id);
      return { ok: true };
    }

    async function chooseLessonTopic(msg, skip = false) {
      const tab = tabs.get(msg.tabId);
      const setup = tab && lessonSetups.get(tab.sourceKey);
      if (!setup || setup.id !== msg.setupId) return { ok: false, error: 'This new-Lesson card is no longer active.' };
      const previous = { done: setup.done, topicId: setup.topicId };
      if (skip) setup.factCheckDone = true;
      setup.done = true; // Fence the pending guess synchronously, before any I/O.
      if (!skip) setup.topicId = msg.topicId || null;
      try {
        const lesson = await ensureLesson(setup.source, tab.sourceKey);
        await save(lesson);
        const result = await call('topics.assign', { lessonId: lesson.id, topicId: setup.topicId });
        applyMergedLesson(lesson, result.lesson);
        broadcastForLesson(lesson.id);
        return { ok: true, lesson };
      } catch (e) {
        Object.assign(setup, previous);
        broadcastPanels();
        return { ok: false, error: e.message };
      }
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
        let setup = lessonSetups.get(sk);
        const existingRes = setup?.forceNew ? {} : await call('lesson.find', { url: source.url });
        if (existingRes.lesson) {
          const cached = cache.get(existingRes.lesson.id);
          return cached ? applyMergedLesson(cached, existingRes.lesson) : registerLesson(existingRes.lesson);
        }
        setup ||= beginLessonSetup(source, sk);
        const { id } = await call('lesson.newId', { source, unique: !!setup.forceNew });
        setup.lessonId = id;
        await handoff?.bound(setup.originToken);
        return registerLesson({
          v: 2,
          id,
          title: source.title || source.url,
          topicId: setup.topicId, topicRev: 1, topicSetupDone: setup.done,
          created: now(),
          updated: now(),
          source: { ...setup.source, ...source, firstCaptured: now() },
          factCheckLevel: setup.factCheckLevel || state.settings.factCheckLevel || 'Notice',
          factCheckSetupPending: !setup.factCheckDone,
          dismissedFlags: [],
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

    function buildActiveTabsForTab(tabId, lessonId) {
      const out = {};
      if (!lessonId) return out;
      const prefix = `${tabId}:${lessonId}:`;
      for (const [k, v] of activeTabByGroup.entries()) {
        if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
      }
      return out;
    }

    function serializeUndoToast(toast) {
      if (!toast) return null;
      return {
        id: toast.id,
        lessonId: toast.lessonId,
        rootDoubtId: toast.rootDoubtId,
        label: toast.label,
        title: toast.title,
        count: toast.count,
        isBtwClose: !!toast.isBtwClose,
        createdAt: toast.createdAt,
        expiresAt: toast.expiresAt,
      };
    }

    function buildSurfacesForTab(tabId, lesson) {
      const out = {};
      if (!lesson) return out;
      for (const d of lesson.doubts || []) {
        if (!d.parent && d.status !== 'deleted' && d.status !== 'held') out[d.id] = getSurfaceForDoubt(tabId, lesson, d);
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
        sourceLessons: sourceLessons.get(sk) || [],
        sourceCaptureWarning: sourceWarningBySource.get(sk) || null,
        lessonSetup: lessonSetups.has(sk) ? { ...lessonSetups.get(sk), source: undefined } : null,
        topics: topicOptions,
        draft: validDraft,
        surfaces: buildSurfacesForTab(tabId, lesson),
        followupDrafts: buildFollowupDraftsForTab(tabId, lesson?.id),
        openState: buildOpenMapForTab(tabId, lesson?.id),
        activeTabs: buildActiveTabsForTab(tabId, lesson?.id),
        undoToast: lesson ? serializeUndoToast(undoToastByLesson.get(lesson.id)) : null,
        aiAnswers: aiAnswersByTab.get(tabId) || [],
        missing,
        readingOrder: [...(readingByTab.get(tabId)?.values() || [])].flatMap((frame) => frame.order || []),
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
        tab: null, lesson: null, draft: null, surfaces: {}, followupDrafts: {}, openState: {}, activeTabs: {},
        undoToast: null, aiAnswers: [],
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
      // Extension-page reader subscriptions are independent of the live Source tab.
      const lesson = cache.get(lessonId);
      if (lesson) env.sendToPanels({ type: 'ds.savedLessonState', lesson });
      for (const tid of tabsForLesson(lessonId)) broadcastTab(tid);
      broadcastPanels();
    }

    // ---------- Asking & Turn lifecycle ----------
    function createDraftForTab(tabId, opts) {
      const tab = tabs.get(tabId);
      const canonicalPageUrl = opts.source?.url || tab?.url || '';
      const canonicalTitle = opts.source?.title || tab?.title || canonicalPageUrl;
      const sk = opts.sourceKey || normUrl(canonicalPageUrl);
      const parentLesson = opts.parentId ? (cache.get(opts.lessonId) || cacheBySource.get(sk)) : null;
      const parentDoubt = (parentLesson && opts.parentId) ? byId(parentLesson, opts.parentId) : null;
      const inheritedBtw = opts.kind === 'btw' || opts.mode === 'btw' || (parentDoubt && isBtwInLesson(parentLesson, parentDoubt));
      const inheritedMode = inheritedBtw
        ? 'btw'
        : (opts.mode ? normalizeMode(opts.mode) : (parentDoubt ? defaultModeForDoubt(parentDoubt) : 'full'));
      const usePanel = state.settings.alwaysSidePanel || opts.surface === 'panel';
      const draft = {
        id: crypto.randomUUID(),
        tabId,
        frameId: opts.frameId ?? 0,
        parentId: opts.parentId || null,
        lessonId: opts.lessonId || parentLesson?.id || null,
        anchor: opts.anchor,
        groupKey: opts.groupKey || passageKeyOf(opts.anchor),
        source: { ...opts.source, url: canonicalPageUrl, title: canonicalTitle },
        sourceKey: sk,
        sourceText: typeof opts.pageText === 'string' ? opts.pageText : (pageTextByTab.get(tabId) || ''),
        sourcePictures: opts.sourcePictures || pagePicturesByTab.get(tabId) || [],
        snapshotId: opts.snapshotId || (!opts.parentId ? [...(cacheBySource.get(sk)?.snapshots || [])].reverse().find(s => ['chat-full', 't3-full'].includes(s.captureKind))?.id : null) || null,
        text: typeof opts.text === 'string' ? opts.text : '',
        caret: null,
        kind: inheritedBtw ? 'btw' : 'normal',
        mode: inheritedMode,
        surface: usePanel ? 'panel' : 'inline',
        fallbackReason: state.settings.alwaysSidePanel ? 'setting' : (opts.fallbackReason || null),
        submitting: false,
      };
      draftsByTab.set(tabId, draft);
      if (!cacheBySource.has(sk)) beginLessonSetup(draft.source, sk);
      const activeLesson = parentLesson || cacheBySource.get(sk);
      if (activeLesson && !draft.parentId && draft.groupKey) {
        activeTabByGroup.set(`${tabId}:${activeLesson.id}:${draft.groupKey}`, '__draft__');
      }
      broadcastTab(tabId);
      broadcastPanels(tabId);
      return { ok: true, draft, usePanel };
    }

    async function finishWholeCapture(msg, opts) {
      const tab = tabs.get(msg.tabId);
      if (!opts.parentId && !Array.isArray(msg.sourcePictures) && /^https:\/\/(gemini|aistudio)\.google\.com\//.test(tab?.url || '') && env.captureLazySource) {
        const capture = await env.captureLazySource(msg.tabId);
        if (capture?.text) {
          opts.pageText = capture.text + '\n\n' + (capture.pictures || []).map(p => `[Picture: ${p.alt || 'Source picture'}] ${p.url}`).join('\n');
          opts.sourcePictures = capture.pictures || [];
          pageTextByTab.set(msg.tabId, opts.pageText); pagePicturesByTab.set(msg.tabId, opts.sourcePictures);
        }
      }
      if (!opts.parentId) await prepareHandoffOrigin(msg.tabId, opts.source?.url);
      const result = await createDraftForTab(msg.tabId, opts);
      if (!result.ok || !msg.type.includes('checkWhole')) return result;
      draftsByTab.get(msg.tabId).checkWhole = true;
      return askDraft(msg.tabId, 'Check this whole answer or page. Report every material claim.');
    }

    async function askDraft(tabId, question, explicitMode = null, explicitKind = null) {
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

      const setup = lessonSetups.get(sk);
      if (setup?.lessonId === lesson.id) setup.visible = false;
      const parent = draft.parentId ? byId(lesson, draft.parentId) : null;
      const rawQuestion = String(question ?? draft.text ?? '').trim();
      const parsed = parseBtwPrefix(rawQuestion);
      const isBtw = explicitKind === 'btw'
        || explicitMode === 'btw'
        || draft.kind === 'btw'
        || draft.mode === 'btw'
        || parsed.isBtw
        || (parent ? isBtwInLesson(lesson, parent) : false);
      const qText = parsed.cleaned || (isBtw ? 'Quick question.' : 'Explain this passage.');
      const kind = isBtw ? 'btw' : 'normal';
      const seq = isBtw ? null : nextSiblingSeq(lesson, parent ? parent.id : null);
      const d = {
        id: 'd' + (++lesson.counter),
        uid: crypto.randomUUID(),
        parent: parent ? parent.id : null,
        seq,
        status: 'active',
        kind,
        title: generateShortTitle(qText, draft.anchor),
        frameId: draft.frameId ?? 0,
        anchor: draft.anchor,
        checkWhole: !!draft.checkWhole,
        snapshotId: isBtw ? null : (parent ? (parent.snapshotId || null) : draft.snapshotId),
        snapshotFile: isBtw ? null : (parent ? (parent.snapshotFile || null) : lesson.snapshots?.find((s) => s.id === draft.snapshotId)?.file || null),
        created: now(),
        updatedAt: now(),
        metaRev: 1,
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
        activeTabByGroup.set(`${tabId}:${lesson.id}:${passageKeyOf(d.anchor)}`, d.id);
      } else {
        openState.set(`${tabId}:${lesson.id}:${d.id}`, true);
      }

      if (draftsByTab.get(tabId) === draft) draftsByTab.delete(tabId);
      broadcastForLesson(lesson.id);

      const mode = isBtw
        ? 'btw'
        : normalizeMode(explicitMode || draft.mode || (parent ? defaultModeForDoubt(parent) : 'full'));
      await askTurn(lesson, d, qText, {
        mode,
        sourceText: (!parent && !isBtw && !draft.snapshotId) ? draft.sourceText : null,
        sourcePictures: draft.sourcePictures,
        snapshotUrl: draft.source?.url || lesson.source?.url,
        snapshotTitle: draft.source?.title || lesson.source?.title,
      });
      return { ok: true, lessonId: lesson.id, doubtId: d.id };
    }

    async function holdDraft(tabId, question, explicitMode = null, explicitKind = null) {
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

      const setup = lessonSetups.get(sk);
      if (setup?.lessonId === lesson.id) setup.visible = false;
      const parent = draft.parentId ? byId(lesson, draft.parentId) : null;
      const rawQuestion = String(question ?? draft.text ?? '').trim();
      const parsed = parseBtwPrefix(rawQuestion);
      const isBtw = explicitKind === 'btw'
        || explicitMode === 'btw'
        || draft.kind === 'btw'
        || draft.mode === 'btw'
        || parsed.isBtw
        || (parent ? isBtwInLesson(lesson, parent) : false);
      const qText = parsed.cleaned || 'Explain this passage.';
      const kind = isBtw ? 'btw' : 'normal';
      const heldMode = isBtw
        ? 'btw'
        : normalizeMode(explicitMode || draft.mode || (parent ? defaultModeForDoubt(parent) : 'full'));

      const d = {
        id: 'd' + (++lesson.counter),
        uid: crypto.randomUUID(),
        parent: parent ? parent.id : null,
        seq: null,
        status: 'held',
        kind,
        title: generateShortTitle(qText, draft.anchor),
        heldQuestion: qText,
        heldMode,
        frameId: draft.frameId ?? 0,
        anchor: draft.anchor,
        snapshotId: parent ? (parent.snapshotId || null) : draft.snapshotId,
        snapshotFile: parent ? (parent.snapshotFile || null) : lesson.snapshots?.find((s) => s.id === draft.snapshotId)?.file || null,
        created: now(),
        updatedAt: now(),
        metaRev: 1,
        turns: [],
      };
      lesson.doubts.push(d);
      if (draftsByTab.get(tabId) === draft) draftsByTab.delete(tabId);

      try {
        await save(lesson, {
          sourceText: (!parent && !isBtw && !draft.snapshotId) ? draft.sourceText : null,
          sourcePictures: draft.sourcePictures,
          forDoubtUid: d.uid,
          forDoubtId: d.id,
          snapshotUrl: draft.source?.url || lesson.source?.url,
          snapshotTitle: draft.source?.title || lesson.source?.title,
        });
      } catch (e) {
        broadcastForLesson(lesson.id);
        return { ok: false, error: e.message };
      }

      broadcastForLesson(lesson.id);
      return { ok: true, lessonId: lesson.id, doubtId: d.id };
    }

    async function editHeld(lessonId, doubtId, question, mode = null) {
      const lesson = cache.get(lessonId);
      const d = byId(lesson, doubtId);
      if (!lesson || !d || d.status !== 'held') return { ok: false };
      const rawQ = String(question ?? d.heldQuestion ?? '').trim();
      const parsed = parseBtwPrefix(rawQ);
      const isBtw = parsed.isBtw || mode === 'btw' || (mode == null && d.kind === 'btw');
      const cleaned = parsed.cleaned || d.heldQuestion || 'Explain this passage.';
      d.kind = isBtw ? 'btw' : 'normal';
      d.heldQuestion = cleaned;
      d.heldMode = isBtw ? 'btw' : normalizeMode(mode || (d.heldMode === 'btw' ? 'full' : d.heldMode) || 'full');
      d.title = generateShortTitle(cleaned, d.anchor);
      d.metaRev = Number(d.metaRev || 0) + 1;
      d.updatedAt = now();
      await save(lesson);
      broadcastForLesson(lesson.id);
      return { ok: true, doubtId: d.id };
    }

    async function dropHeld(lessonId, doubtId) {
      const lesson = cache.get(lessonId);
      const d = byId(lesson, doubtId);
      if (!lesson || !d || d.status !== 'held') return { ok: false };
      d.status = 'deleted';
      d.deletedAt = now();
      d.metaRev = Number(d.metaRev || 0) + 1;
      d.updatedAt = now();
      await save(lesson);
      broadcastForLesson(lesson.id);
      return { ok: true, doubtId: d.id };
    }

    async function sendHeld(tabId, lessonId, doubtId, opts = {}) {
      const lesson = cache.get(lessonId);
      const d = byId(lesson, doubtId);
      if (!lesson || !d || d.status !== 'held') return { ok: false };
      const rawQ = String(opts.question !== undefined ? opts.question : (d.heldQuestion || '')).trim();
      const parsed = parseBtwPrefix(rawQ);
      const parent = d.parent ? byId(lesson, d.parent) : null;
      const isBtw = d.kind === 'btw'
        || parsed.isBtw
        || opts.mode === 'btw'
        || d.heldMode === 'btw'
        || (parent ? isBtwInLesson(lesson, parent) : false);
      const qText = parsed.cleaned || (isBtw ? 'Quick question.' : 'Explain this passage.');
      const mode = isBtw ? 'btw' : normalizeMode(opts.mode || (d.heldMode === 'btw' ? 'full' : d.heldMode) || 'full');

      d.kind = isBtw ? 'btw' : 'normal';
      d.status = 'active';
      d.seq = isBtw ? null : nextSiblingSeq(lesson, d.parent || null);
      d.title = generateShortTitle(qText, d.anchor);
      d.heldQuestion = '';
      d.metaRev = Number(d.metaRev || 0) + 1;
      d.updatedAt = now();

      if (tabId != null) {
        if (!parent) {
          doubtSurface.set(`${tabId}:${lesson.id}:${d.id}`, {
            surface: state.settings.alwaysSidePanel ? 'panel' : (opts.surface || 'inline'),
            reason: state.settings.alwaysSidePanel ? 'setting' : null,
          });
          openState.set(`${tabId}:${lesson.id}:${d.id}`, true);
          activeTabByGroup.set(`${tabId}:${lesson.id}:${passageKeyOf(d.anchor)}`, d.id);
        } else {
          openState.set(`${tabId}:${lesson.id}:${d.id}`, true);
        }
      }

      broadcastForLesson(lesson.id);
      // Context is built at send time inside helper from current lesson.json + preferences.md.
      const fallbackSourceText = (!parent && !isBtw && !d.snapshotFile && tabId != null)
        ? (pageTextByTab.get(tabId) || null)
        : null;
      return askTurn(lesson, d, qText, {
        mode,
        sourceText: fallbackSourceText,
        sourcePictures: pagePicturesByTab.get(tabId) || [],
        snapshotUrl: lesson.source?.url,
        snapshotTitle: lesson.source?.title,
      });
    }

    async function sendAllHeld(tabId, lessonId) {
      const lesson = cache.get(lessonId);
      if (!lesson) return { ok: false };
      const held = (lesson.doubts || []).filter((d) => d.status === 'held');
      const sentIds = [];
      for (const d of held) {
        const res = await sendHeld(tabId, lessonId, d.id);
        if (res.ok) sentIds.push(d.id);
      }
      return { ok: true, sentIds };
    }

    async function deleteSubtree(lessonId, doubtId, { isBtwClose = false } = {}) {
      const lesson = cache.get(lessonId);
      const root = byId(lesson, doubtId);
      if (!lesson || !root || root.status === 'deleted') return { ok: false };
      const subtree = collectSubtree(lesson, root.id, { includeDeleted: false });
      if (!subtree.length) return { ok: false };

      const prevSnapshots = subtree.map((x) => ({
        id: x.id,
        status: x.status || 'active',
        deletedAt: x.deletedAt || null,
        metaRev: Number(x.metaRev || 0),
      }));
      const rootLabel = labelOf(lesson, root);
      const rootTitle = root.title || generateShortTitle(root.turns?.[0]?.q || root.heldQuestion, root.anchor);
      const deletedSet = new Set(subtree.map((x) => x.id));
      const ts = now();

      for (const x of subtree) {
        const active = (x.turns || []).find((t) => t.st === 'pending' || t.st === 'streaming');
        if (active) {
          post('stop', { lessonId: lesson.id, doubtId: x.id, turnId: active.id });
        }
        post('forget', { lessonId: lesson.id, doubtId: x.id });
        for (const [reqId, p] of pendingApprovals.entries()) {
          if (p.lessonId === lesson.id && p.doubtId === x.id) pendingApprovals.delete(reqId);
        }
        x.status = 'deleted';
        x.deletedAt = ts;
        x.metaRev = Number(x.metaRev || 0) + 1;
        x.updatedAt = ts;
      }

      // Cancel any active draft whose parent was deleted.
      for (const [tid, draft] of draftsByTab.entries()) {
        if (draft.lessonId === lesson.id && draft.parentId && deletedSet.has(draft.parentId)) {
          draftsByTab.delete(tid);
        }
      }

      const prevToast = undoToastByLesson.get(lesson.id);
      if (prevToast?.timer) clearTimeout(prevToast.timer);

      const toast = {
        id: crypto.randomUUID(),
        lessonId: lesson.id,
        rootDoubtId: root.id,
        label: rootLabel,
        title: rootTitle,
        count: subtree.length,
        isBtwClose: !!isBtwClose,
        prevSnapshots,
        createdAt: Date.now(),
        expiresAt: Date.now() + undoDurationMs,
        timer: null,
      };
      toast.timer = setTimeout(() => {
        if (undoToastByLesson.get(lesson.id)?.id === toast.id) {
          undoToastByLesson.delete(lesson.id);
          broadcastForLesson(lesson.id);
        }
      }, undoDurationMs);
      if (typeof toast.timer?.unref === 'function') toast.timer.unref();
      undoToastByLesson.set(lesson.id, toast);

      broadcastForLesson(lesson.id);
      await save(lesson);
      broadcastForLesson(lesson.id);
      return { ok: true, deletedIds: [...deletedSet], undoId: toast.id };
    }

    async function undoDelete(lessonId, undoId = null) {
      const toast = undoToastByLesson.get(lessonId);
      const lesson = cache.get(lessonId);
      if (!toast || !lesson) return { ok: false };
      if (undoId && toast.id !== undoId) return { ok: false };
      if (toast.timer) clearTimeout(toast.timer);
      undoToastByLesson.delete(lessonId);

      const ts = now();
      const restoredIds = [];
      for (const snap of toast.prevSnapshots) {
        const x = byId(lesson, snap.id);
        if (!x) continue;
        x.status = snap.status || 'active';
        x.deletedAt = snap.deletedAt || null;
        x.metaRev = Number(x.metaRev || 0) + 1;
        x.updatedAt = ts;
        restoredIds.push(x.id);
      }

      await save(lesson);
      broadcastForLesson(lesson.id);
      return { ok: true, restoredIds };
    }

    function dismissUndo(lessonId, undoId = null) {
      const toast = undoToastByLesson.get(lessonId);
      if (!toast) return { ok: false };
      if (undoId && toast.id !== undoId) return { ok: false };
      if (toast.timer) clearTimeout(toast.timer);
      undoToastByLesson.delete(lessonId);
      broadcastForLesson(lessonId);
      return { ok: true };
    }

    async function keepBtw(lessonId, doubtId, tabId = null) {
      const lesson = cache.get(lessonId);
      let target = byId(lesson, doubtId);
      if (!lesson || !target || target.status === 'deleted') return { ok: false };
      // Walk up to the highest /btw ancestor so promoting a subtree promotes the whole /btw thread cleanly.
      while (target.parent) {
        const p = byId(lesson, target.parent);
        if (p && p.kind === 'btw' && p.status !== 'deleted') target = p;
        else break;
      }
      if (target.kind !== 'btw') return { ok: false };

      const subtree = collectSubtree(lesson, target.id, { includeDeleted: false });
      const ts = now();
      const latestSnap = (lesson.snapshots && lesson.snapshots.length)
        ? lesson.snapshots[lesson.snapshots.length - 1]
        : null;

      for (const node of subtree) {
        node.kind = 'normal';
        node.seq = nextSiblingSeq(lesson, node.parent || null);
        node.promotedAt = ts;
        node.metaRev = Number(node.metaRev || 0) + 1;
        node.updatedAt = ts;
        if (!node.snapshotId && latestSnap) {
          node.snapshotId = latestSnap.id;
          node.snapshotFile = latestSnap.file;
        }
        // Reset warm /btw backend process so subsequent Follow-ups run with Full context + full tools.
        post('forget', { lessonId: lesson.id, doubtId: node.id });
        // Reset any pending follow-up draft mode from 'btw' to 'full'.
        for (const [k, v] of followupDrafts.entries()) {
          if (k.endsWith(`:${lesson.id}:${node.id}`) && v?.mode === 'btw') {
            followupDrafts.set(k, { ...v, mode: 'full' });
          }
        }
      }

      // Append completed turns in chronological order to the end of the Doubt log with fresh monotonic logSeq.
      const completedTurns = [];
      for (const node of subtree) {
        for (const t of node.turns || []) {
          if ((t.st === 'done' || t.st === 'stopped') && t.a && t.logSeq == null) {
            completedTurns.push(t);
          }
        }
      }
      completedTurns.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      for (const t of completedTurns) {
        lesson.logSeqCounter = Number(lesson.logSeqCounter || 0) + 1;
        t.logSeq = lesson.logSeqCounter;
      }

      const needSourceCapture = !latestSnap && tabId != null && pageTextByTab.get(tabId);
      await save(lesson, {
        sourceText: needSourceCapture ? pageTextByTab.get(tabId) : null,
        sourcePictures: pagePicturesByTab.get(tabId) || [],
        forDoubtUid: target.uid,
        forDoubtId: target.id,
        snapshotUrl: lesson.source?.url,
        snapshotTitle: lesson.source?.title,
      });

      // Ensure child nodes inherit bound snapshot if newly created on save.
      if (target.snapshotFile) {
        for (const node of subtree) {
          if (!node.snapshotFile) {
            node.snapshotId = target.snapshotId;
            node.snapshotFile = target.snapshotFile;
          }
        }
      }

      broadcastForLesson(lesson.id);
      return { ok: true, doubtId: target.id, seq: target.seq, label: labelOf(lesson, target) };
    }

    async function askTurn(lesson, d, question, opts = {}) {
      if (!lesson || !d) return { ok: false };
      const lockKey = `${lesson.id}/${d.uid || d.id}`;
      if (isDoubtBusy(d) || askingDoubts.has(lockKey)) return { ok: false, busy: true };
      askingDoubts.add(lockKey);

      const isBtw = d.kind === 'btw' || isBtwInLesson(lesson, d);
      const retryTurn = opts.retryTurn || null;
      const history = (d.turns || [])
        .filter((t) => t !== retryTurn && (t.st === 'done' || t.st === 'stopped') && t.a)
        .map(({ q, a }) => ({ q, a }));

      let turn;
      if (retryTurn) {
        turn = retryTurn;
        turn.id = turn.id || ('t_' + crypto.randomUUID());
        turn.attempt = Number(turn.attempt || 1) + 1;
        turn.mode = isBtw ? 'btw' : normalizeMode(opts.mode || turn.mode || defaultModeForDoubt(d));
        turn.st = 'pending';
        turn.a = '';
        turn.factChecks = [];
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
        let logSeq = null;
        if (!isBtw) {
          lesson.logSeqCounter = Number(lesson.logSeqCounter || 0) + 1;
          logSeq = lesson.logSeqCounter;
        }
        turn = {
          id: 't_' + crypto.randomUUID(),
          attempt: 1,
          logSeq,
          mode: isBtw ? 'btw' : normalizeMode(opts.mode || defaultModeForDoubt(d)),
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

      if (!d.title) {
        d.title = generateShortTitle(turn.q, d.anchor);
      }

      broadcastForLesson(lesson.id);

      try {
        const saved = await save(lesson, {
          sourceText: isBtw ? null : opts.sourceText,
          sourcePictures: opts.sourcePictures || [],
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
        kind: isBtw ? 'btw' : 'normal',
        factCheckLevel: turn.factCheckLevel || lesson.factCheckLevel || 'Notice',
        doubtLogTokenBudget: Number(state.settings.doubtLogTokenBudget || 70000),
        crossLessonReading: state.settings.crossLessonReading !== false,
        sandboxedBash: state.settings.sandboxedBash === true,
        packageInstalls: state.settings.packageInstalls === true,
        internetInBash: state.settings.internetInBash === true,
        subagents: !isBtw && state.settings.subagents === true,
        watchSettings: { ...state.settings },
        question: turn.q,
        source: isBtw ? null : lesson.source,
        snapshotFile: isBtw ? null : (d.snapshotFile || null),
        path: isBtw ? (d.parent ? pathOf(lesson, d) : []) : pathOf(lesson, d),
        anchor: isBtw ? null : d.anchor,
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
            privacyWarning: m.privacyWarning || '',
            toolUseId: m.toolUseId, parentToolUseId: m.parentToolUseId, agentId: m.agentId,
          });
          break;
        case 'done':
          Object.assign(turn, {
            a: m.text ?? turn.a,
            factChecks: m.factChecks || [],
            takeaway: m.takeaway || turn.takeaway || '',
            sources: Array.isArray(m.sources) && m.sources.length ? m.sources : turn.sources,
            st: m.stopped ? 'stopped' : 'done',
            timing: m.timing,
            usage: m.usage,
            model: m.model || turn.model,
            tools: m.tools || turn.tools,
            traceFile: m.traceFile || turn.traceFile,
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
            traceFile: m.traceFile || turn.traceFile,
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
        const previousSetup = prev && lessonSetups.get(prev.sourceKey);
        if (previousSetup?.lessonId) previousSetup.visible = false;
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
      void handoff?.removeTab(tabId).catch(() => {});
      tabs.delete(tabId);
      pageTextByTab.delete(tabId);
      pagePicturesByTab.delete(tabId);
      aiAnswersByTab.delete(tabId);
      readingByTab.delete(tabId);
      draftsByTab.delete(tabId);
      missingByTab.delete(tabId);
      foundByTabFrame.delete(tabId);
      const prefix = `${tabId}:`;
      for (const k of [...doubtSurface.keys()]) if (k.startsWith(prefix)) doubtSurface.delete(k);
      for (const k of [...followupDrafts.keys()]) if (k.startsWith(prefix)) followupDrafts.delete(k);
      for (const k of [...openState.keys()]) if (k.startsWith(prefix)) openState.delete(k);
      for (const k of [...activeTabByGroup.keys()]) if (k.startsWith(prefix)) activeTabByGroup.delete(k);
    }

    const handoff = globalThis.DSHandOff?.createService({
      getTab: id => tabs.get(id), getLesson: id => cacheBySource.get(tabs.get(id)?.sourceKey),
      save, broadcast: broadcastForLesson, draftChat: env.draftChat, openChatTab: env.openChatTab,
      loadOrigins: env.loadHandoffOrigins, saveOrigins: env.saveHandoffOrigins,
    });

    // ---------- Message router (strict sender trust boundary) ----------
    async function handleMessage(msg, sender = {}) {
      const fromPanel = env.isPanelSender(sender);
      const senderTabId = sender?.tab?.id ?? null;
      const senderFrameId = sender?.frameId ?? 0;

      if (handoff && ((fromPanel && msg.type === 'panel.handoff') || (senderTabId != null && msg.type === 'cs.handoff'))) {
        return handoff.handle(msg, fromPanel ? (msg.tabId ?? env.getActiveTabId?.()) : senderTabId);
      }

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

      // Saved readers may study/ask, but never receive or answer tool approvals.
      if (String(msg.type).startsWith('lessonReader.')) {
        if (!fromPanel && !env.isLessonReaderSender?.(sender)) return { ok: false, error: 'Open the extension-owned Lesson reader.' };
        try {
          if (msg.type === 'lessonReader.revision' || msg.type === 'lessonReader.writeSummary') {
            return { ok: true, ...await call(msg.type.endsWith('writeSummary') ? 'revision.write' : 'revision.get',
              msg.topicId !== undefined ? { topicId: msg.topicId } : { lessonId: msg.lessonId }) };
          }
          const opened = await call('archive.open', { lessonId: msg.lessonId,
            doubtId: msg.type === 'lessonReader.open' ? msg.doubtId : null,
            turnId: msg.type === 'lessonReader.open' ? msg.turnId : null, snapshotFile: msg.snapshotFile });
          let lesson = cache.get(opened.lesson.id);
          if (lesson) applyMergedLesson(lesson, opened.lesson);
          else { lesson = opened.lesson; cache.set(lesson.id, lesson); }
          if (msg.type === 'lessonReader.open') return { ok: true, ...opened, lesson };
          if (msg.type === 'lessonReader.dismissFlag') {
            const res = await call('factCheck.dismiss', { lessonId: lesson.id, quoteHash: msg.quoteHash });
            applyMergedLesson(lesson, res.lesson); broadcastForLesson(lesson.id); return { ok: true };
          }
          const allowed = d => {
            const seen = new Set();
            for (let cur = d; cur && !seen.has(cur.id); cur = byId(lesson, cur.parent)) {
              seen.add(cur.id);
              if (cur.status === 'deleted' || cur.status === 'held' || cur.kind === 'btw') return false;
            }
            return !!d;
          };
          if (msg.type === 'lessonReader.stop') {
            const d = byId(lesson, msg.doubtId);
            const active = d?.turns?.find(t => t.st === 'pending' || t.st === 'streaming');
            if (!allowed(d) || !active) return { ok: false };
            post('stop', { lessonId: lesson.id, doubtId: d.id, turnId: active.id });
            return { ok: true };
          }
          if (!String(msg.question || '').trim()) return { ok: false, error: 'Write a question first.' };
          if (msg.type === 'lessonReader.followup') {
            const d = byId(lesson, msg.doubtId);
            if (!allowed(d)) return { ok: false, error: 'Saved Doubt no longer exists.' };
            return askTurn(lesson, d, msg.question, { mode: normalizeMode(msg.mode) });
          }
          if (msg.type !== 'lessonReader.ask') return { ok: false };
          const parent = msg.parentId ? byId(lesson, msg.parentId) : null;
          if (msg.parentId && !allowed(parent)) return { ok: false, error: 'Saved parent Doubt no longer exists.' };
          const snapshot = lesson.snapshots?.find(s => s.file === (parent?.snapshotFile || msg.snapshotFile)) || (!msg.snapshotFile && lesson.snapshots?.[0]);
          if (!snapshot) return { ok: false, error: 'Choose a saved Source snapshot.' };
          const d = { id: 'd' + (++lesson.counter), uid: crypto.randomUUID(), parent: parent?.id || null,
            seq: nextSiblingSeq(lesson, parent?.id || null), status: 'active', kind: 'normal',
            anchor: msg.anchor || { kind: 'whole-source', quote: lesson.source?.title || lesson.title },
            snapshotId: snapshot.id, snapshotFile: snapshot.file, frameId: 0,
            title: generateShortTitle(msg.question, msg.anchor), created: now(), updatedAt: now(), metaRev: 1, turns: [] };
          lesson.doubts.push(d);
          const result = await askTurn(lesson, d, String(msg.question).trim(), { mode: normalizeMode(msg.mode) });
          return { ...result, doubtId: d.id, lessonId: lesson.id };
        } catch (e) { return { ok: false, error: e.message }; }
      }

      if ((fromPanel && ['panel.setFactCheckLevel', 'panel.dismissFlag'].includes(msg.type)) || (msg.type === 'cs.dismissFlag' && sender.tab)) {
        const lesson = cache.get(msg.lessonId);
        if (!lesson || (!fromPanel && tabs.get(sender.tab.id)?.sourceKey !== normUrl(lesson.source?.url))) return { ok: false };
        const res = await call(msg.type.endsWith('setFactCheckLevel') ? 'factCheck.setLevel' : 'factCheck.dismiss', {
          lessonId: lesson.id, level: msg.level, quoteHash: msg.quoteHash,
        });
        applyMergedLesson(lesson, res.lesson);
        broadcastForLesson(lesson.id);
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
            const tab = tabs.get(tid);
            if (tab && /^https?:|^file:/.test(tab.url || '') && !cacheBySource.has(tab.sourceKey) && !loadErrorBySource.has(tab.sourceKey)) {
              beginLessonSetup({ url: tab.url, title: tab.title }, tab.sourceKey);
            }
            return { ok: true, payload: tid != null ? buildTabPayload(tid, { forPanel: true }) : null };
          }
          case 'panel.reconnect':
            connect();
            return { ok: true };
          case 'panel.topics': {
            try {
              const allowed = ['list', 'create', 'rename', 'reorder', 'delete', 'assign'];
              if (!allowed.includes(msg.action)) return { ok: false };
              const { type, action, ...args } = msg;
              const result = await call('topics.' + action, args);
              topicOptions = (await call('topics.list')).topics || [];
              if (result.lesson) {
                const target = cache.get(result.lesson.id);
                if (target) applyMergedLesson(target, result.lesson);
              }
              if (msg.action === 'delete') {
                for (const lesson of cache.values()) if (lesson.topicId === msg.id) {
                  const r = await call('lesson.load', { id: lesson.id });
                  applyMergedLesson(lesson, r.lesson);
                }
                for (const setup of lessonSetups.values()) if (setup.topicId === msg.id) setup.topicId = null;
              }
              for (const tid of tabs.keys()) broadcastTab(tid);
              broadcastPanels();
              return { ok: true, ...result, topics: topicOptions };
            } catch (e) { return { ok: false, error: e.message }; }
          }
          case 'panel.chooseSetupFactCheck': return chooseSetupFactCheck(msg);
          case 'panel.chooseTopic': return chooseLessonTopic(msg);
          case 'panel.skipLessonSetup': return chooseLessonTopic(msg, true);
          case 'panel.archiveSearch':
            return call('archive.search', { query: msg.query, ...(msg.topicId !== undefined ? { topicId: msg.topicId } : {}), offset: msg.offset, limit: msg.limit })
              .then(r => ({ ok: true, ...r }), e => ({ ok: false, error: e.message }));
          case 'panel.openSavedLesson': {
            let doubtId = msg.doubtId;
            if (msg.doubtUid) {
              const { lesson } = await call('lesson.load', { id: msg.lessonId });
              doubtId = lesson?.doubts?.find(d => d.uid === msg.doubtUid)?.id;
              if (!doubtId) return { ok: false, error: 'The originating Doubt is no longer available.' };
            }
            return call('archive.open', { lessonId: msg.lessonId, doubtId, turnId: msg.turnId, snapshotFile: msg.snapshotFile })
              .then(r => ({ ok: true, ...r }), e => ({ ok: false, error: e.message }));
          }
          // Ticket 09 can reuse this hook for its Source switcher; ticket 15 can
          // pass source.originLink when capture opens an extension-owned Deep dive.
          case 'panel.prepareLessonFromOrigin': return prepareLessonFromOrigin(msg.tabId, msg.originLink);
          case 'panel.newLessonOnSource': {
            const tab = tabs.get(msg.tabId);
            const parent = cache.get(msg.fromLessonId) || cacheBySource.get(tab?.sourceKey);
            if (!tab || !parent || newLessonInFlight.has(tab.sourceKey) || cacheBySource.get(tab.sourceKey)?.id !== parent.id || normUrl(parent.source?.url) !== tab.sourceKey) return { ok: false };
            newLessonInFlight.add(tab.sourceKey);
            try {
              await save(parent);
              lessonSetups.delete(tab.sourceKey);
              cacheBySource.delete(tab.sourceKey);
              draftsByTab.delete(msg.tabId);
              beginLessonSetup({ ...parent.source, title: tab.title }, tab.sourceKey,
                { forceNew: true, inherited: true, topicId: parent.topicId });
              const lesson = await ensureLesson({ ...parent.source, title: tab.title }, tab.sourceKey);
              await save(lesson);
              broadcastTab(msg.tabId); broadcastPanels(msg.tabId);
              return { ok: true, lessonId: lesson.id };
            } finally { newLessonInFlight.delete(tab.sourceKey); }
          }
          case 'panel.selectSourceLesson': {
            const tab = tabs.get(msg.tabId);
            if (!tab) return { ok: false };
            const result = await call('lesson.load', { id: msg.lessonId });
            if (!result.lesson || normUrl(result.lesson.source?.url) !== tab.sourceKey) return { ok: false };
            const old = cacheBySource.get(tab.sourceKey);
            if (old) await save(old);
            const lesson = cache.get(result.lesson.id);
            if (lesson) applyMergedLesson(lesson, result.lesson);
            else cache.set(result.lesson.id, result.lesson);
            cacheBySource.set(tab.sourceKey, lesson || result.lesson);
            lessonSetups.delete(tab.sourceKey);
            for (const [id, t] of tabs) if (t.sourceKey === tab.sourceKey) { draftsByTab.delete(id); broadcastTab(id); }
            broadcastPanels();
            return { ok: true, lessonId: result.lesson.id };
          }
          case 'panel.loadFullChat':
          case 'panel.addAnotherChat': {
            const tab = tabs.get(msg.tabId);
            if (!tab) return { ok: false };
            const sk = tab.sourceKey;
            try {
              const lesson = await ensureLesson({ url: tab.url, title: tab.title }, sk);
              await save(lesson);
              const additional = msg.type === 'panel.addAnotherChat';
              let result;
              if (!additional && /^(?:https?:\/\/)app\.t3\.codes\//.test(tab.url)) {
                result = await call('chat.captureT3', { lessonId: lesson.id });
                if (tabs.get(msg.tabId)?.sourceKey === sk) pageTextByTab.set(msg.tabId, result.text);
              } else {
                if (!env.captureChat) throw new Error('Reload the extension to enable full Chat capture.');
                const capture = await env.captureChat(msg.tabId, additional ? msg.url : tab.url);
                if (!capture?.text) throw new Error('Could not load the Chat. Keep studying the page snapshot.');
                result = await call('chat.save', { lessonId: lesson.id, capture, additional });
                if (!additional && tabs.get(msg.tabId)?.sourceKey === sk) pageTextByTab.set(msg.tabId, capture.text);
              }
              applyMergedLesson(lesson, result.lesson); rememberSourceLesson(lesson);
              if (!additional) {
                const draft = draftsByTab.get(msg.tabId);
                if (draft && !draft.parentId && draft.sourceKey === sk && cacheBySource.get(sk)?.id === lesson.id) draft.snapshotId = result.snapshot?.id || draft.snapshotId;
              }
              // The user may have switched Lessons while the API was running. Only its
              // originating Lesson receives the capture; no selection is changed here.
              broadcastForLesson(lesson.id);
              return { ok: true, warning: result.warning || null, item: result.item || null };
            } catch (e) { return { ok: false, error: e.message }; }
          }
          case 'panel.listLessons':
            return call('lesson.list', { limit: msg.limit || 12 }).then((r) => ({ ok: true, lessons: r.lessons }), (e) => ({ ok: false, error: e.message }));
          case 'panel.clearSelection':
            if (state.settings.clearSelectionOnType !== false) env.sendToTab(msg.tabId, { type:'ds.clearSelection' });
            return { ok:true };
          case 'panel.jumpDoubt':
            env.sendToTab(msg.tabId, { type:'ds.jumpDoubt', doubtId:msg.doubtId });
            return { ok:true };
          case 'panel.sourceEnd':
            env.sendToTab(msg.tabId, { type:'ds.sourceEnd' });
            return { ok:true };
          case 'panel.toggleOpen': {
            const lesson = cache.get(msg.lessonId);
            if (!byId(lesson, msg.doubtId)) return { ok:false };
            openState.set(`${msg.tabId}:${msg.lessonId}:${msg.doubtId}`, !!msg.open);
            broadcastTab(msg.tabId); broadcastPanels(msg.tabId);
            return { ok:true };
          }
          case 'panel.updateSettings': {
            const prevAlways = !!state.settings.alwaysSidePanel;
            Object.assign(state.settings, msg.settings || {});
            if (!['Off', 'Notice', 'Check', 'Watch'].includes(state.settings.factCheckLevel)) state.settings.factCheckLevel = 'Notice';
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
          case 'panel.getDiagnostics':
            return call('diagnostics.get').then(r => ({ ...r, ok: true }), e => ({ ok: false, error: e.message }));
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
              let changed = false;
              if (msg.kind !== undefined) {
                d.kind = msg.kind === 'btw' ? 'btw' : 'normal';
                if (d.kind === 'btw') d.mode = 'btw';
                else if (d.mode === 'btw') d.mode = 'full';
                changed = true;
              }
              if (msg.mode !== undefined) {
                d.mode = normalizeMode(msg.mode);
                d.kind = d.mode === 'btw' ? 'btw' : 'normal';
                changed = true;
              }
              if (changed) {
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
            return askDraft(msg.tabId, msg.question, msg.mode, msg.kind);
          case 'panel.holdDraft':
            return holdDraft(msg.tabId, msg.question, msg.mode, msg.kind);
          case 'panel.editHeld':
            return editHeld(msg.lessonId, msg.doubtId, msg.question, msg.mode);
          case 'panel.dropHeld':
            return dropHeld(msg.lessonId, msg.doubtId);
          case 'panel.sendHeld':
            return sendHeld(msg.tabId, msg.lessonId, msg.doubtId, { question: msg.question, mode: msg.mode, surface: msg.surface });
          case 'panel.sendAllHeld':
            return sendAllHeld(msg.tabId, msg.lessonId);
          case 'panel.deleteDoubt':
            return deleteSubtree(msg.lessonId, msg.doubtId, { isBtwClose: false });
          case 'panel.closeBtw':
            return deleteSubtree(msg.lessonId, msg.doubtId, { isBtwClose: true });
          case 'panel.undoDelete':
            return undoDelete(msg.lessonId, msg.undoId);
          case 'panel.dismissUndo':
            return dismissUndo(msg.lessonId, msg.undoId);
          case 'panel.keepBtw':
            return keepBtw(msg.lessonId, msg.doubtId, msg.tabId);
          case 'panel.startBtwDraft': {
            const tab = tabs.get(msg.tabId);
            if (!tab) return { ok: false };
            const anchor = msg.anchor || {
              kind: 'whole-source',
              quote: '',
              label: 'Standalone /btw',
              paragraph: '',
            };
            return createDraftForTab(msg.tabId, {
              anchor,
              parentId: msg.parentId || null,
              lessonId: msg.lessonId || null,
              surface: msg.surface || 'panel',
              kind: 'btw',
              mode: 'btw',
              source: { url: tab.url, title: tab.title },
              sourceKey: tab.sourceKey,
              pageText: '',
            });
          }
          case 'panel.checkWholeSource':
          case 'panel.captureWholeSource': {
            const tab = tabs.get(msg.tabId);
            if (!tab) return { ok: false };
            const anchor = {
              kind: 'whole-source',
              quote: tab.title || tab.url,
              label: 'Whole Source',
              paragraph: '',
            };
            return finishWholeCapture(msg, {
              anchor,
              surface: msg.surface || (state.settings.alwaysSidePanel ? 'panel' : 'inline'),
              source: { url: tab.url, title: tab.title },
              sourceKey: tab.sourceKey,
              pageText: pageTextByTab.get(msg.tabId) || '',
            });
          }
          case 'panel.checkWholeAnswer':
          case 'panel.captureWholeAnswer': {
            const tab = tabs.get(msg.tabId);
            if (!tab) return { ok: false };
            if (msg.parentId && msg.lessonId) {
              const lesson = cache.get(msg.lessonId);
              const parent = byId(lesson, msg.parentId);
              if (!lesson || !parent) return { ok: false };
              const turn = msg.turnId
                ? (parent.turns || []).find((t) => t.id === msg.turnId)
                : [...(parent.turns || [])].reverse().find((t) => t.a);
              const fullText = String(turn?.a || '').trim();
              const excerpt = fullText.replace(/\s+/g, ' ').slice(0, 120) || 'Whole Tutor answer';
              const anchor = {
                kind: 'whole-answer',
                quote: excerpt,
                paragraph: fullText,
                label: `Whole Tutor answer (Doubt ${labelOf(lesson, parent)})`,
                answerId: turn?.id || parent.id,
              };
              return finishWholeCapture(msg, {
                anchor,
                parentId: parent.id,
                lessonId: lesson.id,
                surface: msg.surface || 'panel',
                source: { url: tab.url, title: tab.title },
                sourceKey: tab.sourceKey,
                pageText: null,
              });
            }
            const answers = aiAnswersByTab.get(msg.tabId) || [];
            const chosen = msg.answerId != null
              ? answers.find((a) => String(a.answerId) === String(msg.answerId))
              : (msg.answerIndex != null ? answers[Number(msg.answerIndex)] : answers[answers.length - 1]);
            const anchor = msg.anchor || (chosen ? {
              kind: 'whole-answer',
              quote: chosen.excerpt,
              paragraph: chosen.fullText,
              label: chosen.label || `Whole answer #${(chosen.answerIndex ?? 0) + 1}`,
              answerId: chosen.answerId,
              answerIndex: chosen.answerIndex,
            } : null);
            if (!anchor) return { ok: false, error: 'No AI answer found on this page.' };
            return finishWholeCapture(msg, {
              anchor,
              surface: msg.surface || (state.settings.alwaysSidePanel ? 'panel' : 'inline'),
              source: { url: tab.url, title: tab.title },
              sourceKey: tab.sourceKey,
              pageText: pageTextByTab.get(msg.tabId) || '',
            });
          }
          case 'panel.nestedDraft': {
            const lesson = cache.get(msg.lessonId);
            const tab = tabs.get(msg.tabId);
            if (!lesson || !tab) return { ok: false };
            return createDraftForTab(msg.tabId, {
              anchor: msg.anchor,
              parentId: msg.parentId,
              lessonId: lesson.id,
              surface: 'panel',
              source: { url: tab.url, title: tab.title },
              sourceKey: tab.sourceKey,
              pageText: null,
            });
          }
          case 'panel.askFollowup': {
            const lesson = cache.get(msg.lessonId);
            const d = byId(lesson, msg.doubtId);
            if (!lesson || !d) return { ok: false };
            const fKey = `${msg.tabId}:${lesson.id}:${d.id}`;
            const prevDraft = followupDrafts.get(fKey);
            followupDrafts.delete(fKey);
            const mode = d.kind === 'btw'
              ? 'btw'
              : normalizeMode(msg.mode || prevDraft?.mode || defaultModeForDoubt(d));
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
          case 'panel.setConnectors': {
            try {
              const r = await call('connectors.set', { lessonId: msg.lessonId, connectors: msg.connectors });
              const lesson = cache.get(msg.lessonId);
              if (lesson) applyMergedLesson(lesson, r.lesson);
              broadcastForLesson(msg.lessonId);
              return { ok: true, lesson: r.lesson };
            } catch (e) { return { ok: false, error: e.message }; }
          }
          case 'panel.attachLibraryItem': {
            try {
              const r = await call('library.attach', {
                lessonId: msg.lessonId,
                item: msg.item,
                largeFileThresholdBytes: msg.largeFileThresholdBytes,
              });
              if (r.lesson) {
                const cached = cache.get(r.lesson.id);
                if (cached) applyMergedLesson(cached, r.lesson);
                else registerLesson(r.lesson, { selectSource: false });
                broadcastForLesson(r.lesson.id);
              }
              return { ok: true, item: r.item, lesson: r.lesson, privacy: r.privacy };
            } catch (e) {
              return { ok: false, code: e.code || undefined, error: e.message };
            }
          }
          case 'panel.removeLibraryItem': {
            try {
              const r = await call('library.remove', { lessonId: msg.lessonId, handle: msg.handle });
              if (r.lesson) {
                const cached = cache.get(r.lesson.id);
                if (cached) applyMergedLesson(cached, r.lesson);
                else registerLesson(r.lesson, { selectSource: false });
                broadcastForLesson(r.lesson.id);
              }
              return { ok: true, removed: r.removed, lesson: r.lesson, privacy: r.privacy };
            } catch (e) {
              return { ok: false, error: e.message };
            }
          }
          case 'panel.renameLibraryItem': {
            try {
              const r = await call('library.rename', { lessonId: msg.lessonId, handle: msg.handle, title: msg.title });
              if (r.lesson) {
                const cached = cache.get(r.lesson.id);
                if (cached) applyMergedLesson(cached, r.lesson);
                else registerLesson(r.lesson, { selectSource: false });
                broadcastForLesson(r.lesson.id);
              }
              return { ok: true, item: r.item, lesson: r.lesson };
            } catch (e) {
              return { ok: false, error: e.message };
            }
          }
          case 'panel.listLibrary': {
            try {
              const r = await call('library.list', { lessonId: msg.lessonId });
              return { ok: true, library: r.library, privacy: r.privacy, crossLessons: r.crossLessons };
            } catch (e) {
              return { ok: false, error: e.message };
            }
          }
          case 'panel.getTrace': {
            try {
              const r = await call('trace.get', {
                lessonId: msg.lessonId,
                traceFile: msg.traceFile || null,
                turnId: msg.turnId || null,
                attempt: msg.attempt || 1,
              });
              return { ok: true, trace: r.trace };
            } catch (e) {
              return { ok: false, error: e.message };
            }
          }
          case 'panel.githubRead': {
            try {
              const r = await call('github.read', {
                action: msg.action,
                repo: msg.repo,
                filePath: msg.filePath,
                dirPath: msg.dirPath,
                ref: msg.ref,
                number: msg.number,
                query: msg.query,
                turnId: msg.turnId || null,
              });
              return { ok: true, ...r };
            } catch (e) {
              return { ok: false, code: e.code || undefined, error: e.message };
            }
          }
        }
      }

      // Content-script actions (always bound to sender.tab.id, never able to forge another tab or approve tools)
      if (senderTabId == null) return { ok: false };

      switch (msg.type) {
        case 'cs.watchScan': {
          const tab = tabs.get(senderTabId);
          const lesson = tab && cacheBySource.get(tab.sourceKey);
          if (senderFrameId !== 0 || !lesson || lesson.id !== msg.lessonId || lesson.factCheckLevel !== 'Watch') return { ok: false };
          if (!['article', 'chat', 'pdf'].includes(msg.kind) || (msg.kind === 'pdf' && !sender.reader)) return { ok: false };
          const text = typeof msg.pageText === 'string' ? msg.pageText : pageTextByTab.get(senderTabId);
          let snapshotId = sender.reader ? msg.snapshotId : null;
          if (!snapshotId && text) {
            const saved = await save(lesson, { sourceText: text, sourcePictures: pagePicturesByTab.get(senderTabId) || [] });
            snapshotId = saved.res?.snapshot?.id;
          }
          if (!snapshotId) return { ok: false };
          const res = await call('watch.scan', { lessonId: lesson.id, kind: msg.kind, snapshotId,
            responseId: msg.responseId, text: msg.text, anchor: msg.anchor, sourceOffset: sender.reader ? msg.sourceOffset : undefined, settings: { ...state.settings } });
          if (res.lesson) applyMergedLesson(lesson, res.lesson);
          broadcastForLesson(lesson.id);
          return { ok: true };
        }
        case 'cs.readingPosition': {
          const tab = tabs.get(senderTabId);
          const lesson = tab && cacheBySource.get(tab.sourceKey);
          const ids = new Set((lesson?.doubts || []).filter((d) => d.status !== 'deleted').map((d) => d.id));
          let frames = readingByTab.get(senderTabId);
          if (!frames) { frames = new Map(); readingByTab.set(senderTabId, frames); }
          const prev = frames.get(senderFrameId) || {};
          const order = Array.isArray(msg.order) ? [...new Set(msg.order.filter((id) => ids.has(id)))].slice(0, 10000) : prev.order;
          frames.set(senderFrameId, { order });
          env.sendToPanels({ type:'ds.readingPosition', tabId:senderTabId, lessonId:lesson?.id,
            order:[...frames.values()].flatMap((frame) => frame.order || []), doubtId:ids.has(msg.doubtId) ? msg.doubtId : null });
          return { ok:true };
        }
        case 'cs.chooseSetupFactCheck': return chooseSetupFactCheck({ ...msg, tabId: senderTabId });
        case 'cs.chooseTopic': return chooseLessonTopic({ ...msg, tabId: senderTabId });
        case 'cs.skipLessonSetup': return chooseLessonTopic({ ...msg, tabId: senderTabId }, true);
        case 'cs.readerLoad': {
          if (!sender.reader) return { ok: false };
          const source = { url: sender.tab.url, title: sender.tab.title };
          setTabInfo(senderTabId, { ...source, windowId: sender.tab.windowId });
          const lesson = await ensureLesson(source);
          const result = await call('lesson.readerAsset', { id: lesson.id, format: msg.format });
          return { ok: true, asset: result.asset || null };
        }
        case 'cs.readerSnapshot': {
          if (!sender.reader) return { ok: false };
          const lesson = await ensureLesson({ url: sender.tab.url, title: msg.title || sender.tab.title });
          const result = await save(lesson, { sourceText: msg.pageText, sourceAsset: msg.asset });
          pageTextByTab.set(senderTabId, msg.pageText);
          return { ok: true, snapshot: result.res.snapshot };
        }
        case 'cs.ready': {
          const tabUrl = sender.tab.url || msg.url || '';
          const tabTitle = sender.tab.title || msg.title || '';
          if (senderFrameId === 0 && typeof msg.pageText === 'string' && msg.pageText) {
            pageTextByTab.set(senderTabId, msg.pageText);
          }
          if (senderFrameId === 0 && Array.isArray(msg.aiAnswers)) {
            aiAnswersByTab.set(senderTabId, msg.aiAnswers);
          }
          setTabInfo(senderTabId, { url: tabUrl, title: tabTitle, windowId: sender.tab.windowId });
          await loadLessonForTab(senderTabId, tabUrl);
          return { ok: true, frameId: senderFrameId, payload: buildTabPayload(senderTabId, { forPanel: false }) };
        }
        case 'cs.aiAnswers': {
          if (senderFrameId === 0) {
            if (Array.isArray(msg.aiAnswers)) aiAnswersByTab.set(senderTabId, msg.aiAnswers);
            if (typeof msg.pageText === 'string' && msg.pageText) pageTextByTab.set(senderTabId, msg.pageText);
            broadcastPanels(senderTabId);
          }
          return { ok: true };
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
        case 'cs.checkWhole':
        case 'cs.capture': {
          if (senderFrameId === 0 && Array.isArray(msg.sourcePictures)) pagePicturesByTab.set(senderTabId, msg.sourcePictures);
          // Use the top-level tab URL for nested srcdoc / about:blank frames so artifacts belong to the tab's Lesson.
          const isFallbackFrame = !msg.source?.url || /^about:(srcdoc|blank)/i.test(msg.source.url);
          const canonicalPageUrl = (senderFrameId !== 0 || isFallbackFrame)
            ? (sender.tab.url || msg.source?.url || '')
            : (msg.source?.url || sender.tab.url || '');
          const canonicalTitle = (senderFrameId !== 0 || isFallbackFrame)
            ? (sender.tab.title || msg.source?.title || canonicalPageUrl)
            : (msg.source?.title || sender.tab.title || canonicalPageUrl);
          const sk = normUrl(canonicalPageUrl);
          if (senderFrameId === 0 && typeof msg.pageText === 'string' && msg.pageText) {
            pageTextByTab.set(senderTabId, msg.pageText);
          }
          setTabInfo(senderTabId, { url: canonicalPageUrl, title: canonicalTitle, windowId: sender.tab.windowId });
          return finishWholeCapture({ ...msg, tabId: senderTabId, type: msg.type === 'cs.checkWhole' ? 'checkWhole' : msg.type }, {
            snapshotId: sender.reader ? msg.snapshotId : null,
            frameId: senderFrameId,
            parentId: msg.parentId || null,
            lessonId: msg.lessonId || null,
            anchor: msg.anchor,
            groupKey: msg.groupKey,
            source: { url: canonicalPageUrl, title: canonicalTitle },
            sourceKey: sk,
            pageText: msg.pageText || '',
            sourcePictures: msg.sourcePictures,
            mode: msg.mode,
            kind: msg.kind,
            surface: msg.surface,
            fallbackReason: msg.fallbackReason,
          });
        }
        case 'cs.newDoubtOnLine': {
          const lesson = cache.get(msg.lessonId);
          const refDoubt = byId(lesson, msg.doubtId);
          const tab = tabs.get(senderTabId);
          if (!lesson || !refDoubt || !tab) return { ok: false };
          const anchor = refDoubt.anchor;
          const groupKey = msg.groupKey || passageKeyOf(anchor);
          return createDraftForTab(senderTabId, {
            snapshotId: sender.reader ? msg.snapshotId : null,
            frameId: senderFrameId,
            parentId: null,
            lessonId: lesson.id,
            anchor,
            groupKey,
            source: { url: tab.url, title: tab.title },
            sourceKey: tab.sourceKey,
            pageText: msg.pageText || pageTextByTab.get(senderTabId) || '',
            surface: state.settings.alwaysSidePanel ? 'panel' : 'inline',
          });
        }
        case 'cs.selectGroupTab': {
          if (msg.lessonId && msg.groupKey && msg.tabValue) {
            activeTabByGroup.set(`${senderTabId}:${msg.lessonId}:${msg.groupKey}`, msg.tabValue);
            if (msg.tabValue !== '__draft__') {
              openState.set(`${senderTabId}:${msg.lessonId}:${msg.tabValue}`, true);
            }
            broadcastTab(senderTabId);
          }
          return { ok: true };
        }
        case 'cs.draftUpdate': {
          const d = draftsByTab.get(senderTabId);
          if (d && (!msg.draftId || d.id === msg.draftId)) {
            if (typeof msg.text === 'string') d.text = msg.text;
            if (msg.caret !== undefined) d.caret = msg.caret;
            let changed = false;
            if (msg.kind !== undefined) {
              d.kind = msg.kind === 'btw' ? 'btw' : 'normal';
              if (d.kind === 'btw') d.mode = 'btw';
              else if (d.mode === 'btw') d.mode = 'full';
              changed = true;
            }
            if (msg.mode !== undefined) {
              d.mode = normalizeMode(msg.mode);
              d.kind = d.mode === 'btw' ? 'btw' : 'normal';
              changed = true;
            }
            if (changed) {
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
          if (d && msg.kind !== undefined) d.kind = msg.kind === 'btw' ? 'btw' : 'normal';
          return askDraft(senderTabId, msg.question ?? msg.text, msg.mode, msg.kind);
        }
        case 'cs.holdDraft': {
          const d = draftsByTab.get(senderTabId);
          if (d && typeof msg.text === 'string') d.text = msg.text;
          if (d && msg.mode !== undefined) d.mode = normalizeMode(msg.mode);
          if (d && msg.kind !== undefined) d.kind = msg.kind === 'btw' ? 'btw' : 'normal';
          return holdDraft(senderTabId, msg.question ?? msg.text, msg.mode, msg.kind);
        }
        case 'cs.deleteDoubt':
          return deleteSubtree(msg.lessonId, msg.doubtId, { isBtwClose: false });
        case 'cs.closeBtw':
          return deleteSubtree(msg.lessonId, msg.doubtId, { isBtwClose: true });
        case 'cs.undoDelete':
          return undoDelete(msg.lessonId, msg.undoId);
        case 'cs.dismissUndo':
          return dismissUndo(msg.lessonId, msg.undoId);
        case 'cs.keepBtw':
          return keepBtw(msg.lessonId, msg.doubtId, senderTabId);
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
          const mode = d.kind === 'btw'
            ? 'btw'
            : normalizeMode(msg.mode || prev?.mode || defaultModeForDoubt(d));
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
            broadcastPanels(senderTabId);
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
              if (d.parent) continue;
              if (d.status === 'deleted' || d.status === 'held') continue;
              if (d.anchor?.kind === 'whole-source') continue;
              if (d.kind === 'btw' && (!d.anchor?.quote || d.anchor?.kind === 'whole-source')) continue;
              if (!unionFound.has(d.id)) nextMissing.add(d.id);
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
        case 'cs.focusHeld': {
          broadcastPanels(senderTabId);
          env.sendToPanels({ type: 'ds.focusHeld', tabId: senderTabId, doubtId: msg.doubtId });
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
      broadcastForLesson,
      callHelper: call,
    };
  }

  globalThis.DSCoordinator = { createCoordinator, generateShortTitle, passageKeyOf, parseBtwPrefix };
})();
