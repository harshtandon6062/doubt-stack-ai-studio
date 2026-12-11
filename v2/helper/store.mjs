// Doubt Stack v2 Lesson store. Lessons are folders under the root (default ~/DoubtStack):
//   <root>/<lessonId>/lesson.json          the Lesson: source, snapshots, doubts, turns
//   <root>/<lessonId>/lesson.json.bak      rolling backup of the last valid lesson.json
//   <root>/<lessonId>/source.txt           the original captured page text (never clobbered)
//   <root>/<lessonId>/snapshots/snap-*.txt immutable captured page snapshots per content hash
//
// Saves acquire an inter-process lock (<lessonDir>/.lock) with dead-PID & stale-age recovery,
// perform a structural merge with disk so two Chrome windows editing the same Lesson preserve
// both sets of changes, and write atomically via temp file + fsync + rename.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeSourceUrl, sourceKey } from './source-url.mjs';
import { classifyLessonPrivacy } from './privacy.mjs';
import { mergeLibrary } from './pictures.mjs';

export { normalizeSourceUrl, sourceKey };

const ID_RE = /^[a-z0-9][a-z0-9-]{0,115}$/;
const LOCK_STALE_MS = 15_000;
const LOCK_TIMEOUT_MS = 10_000;

export class LessonCorruptError extends Error {
  constructor(lessonId, filePath, cause) {
    super(`Saved Lesson "${lessonId}" could not be read (${cause?.message || 'corrupt JSON'}). Your file at ${filePath} was left untouched.`);
    this.name = 'LessonCorruptError';
    this.code = 'LESSON_CORRUPT';
    this.lessonId = lessonId;
    this.filePath = filePath;
    this.cause = cause;
  }
}

function slug(s) {
  return String(s || 'lesson').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'lesson';
}

export function snapshotIdOf(text) {
  return 'snap-' + crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, 12);
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function isValidLesson(obj) {
  return !!(obj && typeof obj === 'object' && !Array.isArray(obj) && typeof obj.id === 'string' && Array.isArray(obj.doubts));
}

export function turnStateRank(st) {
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

function pickBetterTurn(a, b) {
  let chosen;
  const attA = Number(a.attempt || 1);
  const attB = Number(b.attempt || 1);
  if (attB !== attA) chosen = attB > attA ? clone(b) : clone(a);
  else {
    const rankA = turnStateRank(a.st);
    const rankB = turnStateRank(b.st);
    if (rankB !== rankA) chosen = rankB > rankA ? clone(b) : clone(a);
    else {
      const lenA = String(a.a || '').length;
      const lenB = String(b.a || '').length;
      if (lenB !== lenA) chosen = lenB > lenA ? clone(b) : clone(a);
      else {
        const toolsA = (a.tools || []).length;
        const toolsB = (b.tools || []).length;
        if (toolsB !== toolsA) chosen = toolsB > toolsA ? clone(b) : clone(a);
        else {
          const tsA = String(a.updatedAt || a.at || '');
          const tsB = String(b.updatedAt || b.at || '');
          chosen = tsB > tsA ? clone(b) : clone(a);
        }
      }
    }
  }
  if (chosen.logSeq == null && (a.logSeq != null || b.logSeq != null)) {
    chosen.logSeq = b.logSeq ?? a.logSeq;
  }
  if (!chosen.traceFile && (a.traceFile || b.traceFile)) {
    chosen.traceFile = b.traceFile || a.traceFile;
  }
  return chosen;
}

function mergeTurns(diskTurns = [], incTurns = []) {
  const out = diskTurns.map((t) => clone(t));
  const indexById = new Map();
  out.forEach((t, i) => { if (t.id) indexById.set(t.id, i); });

  incTurns.forEach((inc, idx) => {
    let hit = -1;
    if (inc.id && indexById.has(inc.id)) {
      hit = indexById.get(inc.id);
    } else if (!inc.id && idx < out.length && !out[idx].id && out[idx].q === inc.q) {
      hit = idx;
    }
    if (hit >= 0) {
      out[hit] = pickBetterTurn(out[hit], inc);
      if (out[hit].id) indexById.set(out[hit].id, hit);
    } else {
      const copy = clone(inc);
      const pos = out.length;
      out.push(copy);
      if (copy.id) indexById.set(copy.id, pos);
    }
  });
  return out;
}

function mergeSnapshots(diskSnaps = [], incSnaps = []) {
  const map = new Map();
  for (const s of [...diskSnaps, ...incSnaps]) {
    if (!s || !s.id) continue;
    if (!map.has(s.id)) map.set(s.id, clone(s));
  }
  return [...map.values()];
}

function parseDoubtNum(id) {
  const m = /^d(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : 0;
}

function mergeLibraryItems(diskItems = [], incItems = []) {
  const out = mergeLibrary(diskItems, incItems);
  const byHandle = new Map(out.map((e) => [String(e.handle).toLowerCase(), e]));
  for (const inc of Array.isArray(incItems) ? incItems : []) {
    if (!inc || typeof inc.handle !== 'string') continue;
    const cur = byHandle.get(inc.handle.toLowerCase());
    if (!cur) continue;
    const curTs = String(cur.updatedAt || cur.attachedAt || '');
    const incTs = String(inc.updatedAt || inc.attachedAt || '');
    if (incTs && incTs > curTs && !inc.titleUpdatedAt && !cur.titleUpdatedAt) {
      Object.assign(cur, clone(inc));
    }
  }
  return out;
}

function mergeLibraryCounters(diskCounters = {}, incCounters = {}) {
  const out = { ...(diskCounters && typeof diskCounters === 'object' ? diskCounters : {}) };
  for (const [k, v] of Object.entries(incCounters && typeof incCounters === 'object' ? incCounters : {})) {
    out[k] = Math.max(Number(out[k] || 0), Number(v || 0));
  }
  return out;
}

// Lossless structural merge of two copies of the same Lesson (e.g. from two Chrome windows).
export function mergeLessons(diskLesson, incomingLesson) {
  if (!diskLesson) {
    const copy = clone(incomingLesson);
    copy.doubts = (copy.doubts || []).map((d) => ({ ...d, uid: d.uid || crypto.randomUUID() }));
    copy.snapshots = mergeSnapshots([], copy.snapshots || []);
    copy.privacy = classifyLessonPrivacy(copy);
    return { lesson: copy, idRemap: {} };
  }

  const merged = clone(diskLesson);
  merged.doubts = (merged.doubts || []).map((d) => ({ ...d, uid: d.uid || crypto.randomUUID() }));
  merged.snapshots = mergeSnapshots(merged.snapshots || [], incomingLesson.snapshots || []);
  if (!merged.title && incomingLesson.title) merged.title = incomingLesson.title;
  if (!merged.source && incomingLesson.source) merged.source = clone(incomingLesson.source);
  // Only a newer helper-issued revision can change an assignment. Equal/older
  // checkpoints preserve the disk choice, including explicit No Topic.
  if (Number(incomingLesson.topicRev || 0) > Number(merged.topicRev || 0)) {
    merged.topicId = incomingLesson.topicId ?? null;
    merged.topicRev = incomingLesson.topicRev;
    merged.topicSetupDone = !!incomingLesson.topicSetupDone;
  }
  if (Array.isArray(merged.library) || Array.isArray(incomingLesson.library)) {
    merged.library = mergeLibraryItems(merged.library, incomingLesson.library);
  }
  if (merged.libraryCounters || incomingLesson.libraryCounters) {
    merged.libraryCounters = mergeLibraryCounters(merged.libraryCounters, incomingLesson.libraryCounters);
  }
  if (Array.isArray(merged.chatCitations) || Array.isArray(incomingLesson.chatCitations)) {
    merged.chatCitations = [...new Set([
      ...(Array.isArray(merged.chatCitations) ? merged.chatCitations : []),
      ...(Array.isArray(incomingLesson.chatCitations) ? incomingLesson.chatCitations : []),
    ])];
  }
  if (incomingLesson.factCheckLevel && (!merged.factCheckUpdatedAt || String(incomingLesson.factCheckUpdatedAt || '') > merged.factCheckUpdatedAt)) {
    merged.factCheckLevel = incomingLesson.factCheckLevel;
    merged.factCheckUpdatedAt = incomingLesson.factCheckUpdatedAt;
    merged.factCheckSetupPending = incomingLesson.factCheckSetupPending;
  }
  merged.dismissedFlags = [...new Map([...(merged.dismissedFlags || []), ...(incomingLesson.dismissedFlags || [])].map(f => [f.quoteHash, f])).values()];
  if (incomingLesson.created && (!merged.created || incomingLesson.created < merged.created)) merged.created = incomingLesson.created;
  if (Array.isArray(merged.collapsedLogEntries) || Array.isArray(incomingLesson.collapsedLogEntries)) {
    merged.collapsedLogEntries = [...new Set([
      ...(Array.isArray(merged.collapsedLogEntries) ? merged.collapsedLogEntries : []),
      ...(Array.isArray(incomingLesson.collapsedLogEntries) ? incomingLesson.collapsedLogEntries : []),
    ])];
  }
  if (merged.logSeqCounter != null || incomingLesson.logSeqCounter != null) {
    merged.logSeqCounter = Math.max(Number(merged.logSeqCounter || 0), Number(incomingLesson.logSeqCounter || 0));
  }

  let counter = Math.max(
    Number(merged.counter || 0),
    Number(incomingLesson.counter || 0),
    ...merged.doubts.map((d) => parseDoubtNum(d.id)),
  );

  const byUid = new Map();
  const byId = new Map();
  for (const d of merged.doubts) {
    if (d.uid) byUid.set(d.uid, d);
    byId.set(d.id, d);
  }

  const idRemap = {};
  const newDoubts = [];

  for (const incD of incomingLesson.doubts || []) {
    let target = incD.uid ? byUid.get(incD.uid) : null;
    if (!target && !incD.uid) {
      target = byId.get(incD.id) || null;
    } else if (!target && incD.uid) {
      const candidate = byId.get(incD.id);
      if (candidate && !candidate._hadUid && candidate.anchor?.quote === incD.anchor?.quote && candidate.created === incD.created) {
        target = candidate;
      }
    }

    if (target) {
      if (!target.uid) { target.uid = incD.uid || crypto.randomUUID(); byUid.set(target.uid, target); }
      if (!target.snapshotId && incD.snapshotId) target.snapshotId = incD.snapshotId;
      if (!target.snapshotFile && incD.snapshotFile) target.snapshotFile = incD.snapshotFile;
      if (!target.title && incD.title) target.title = incD.title;
      if (incD.askedInChat) target.askedInChat = true;
      if (!target.kind && incD.kind) target.kind = incD.kind;
      if (!target.status && incD.status) target.status = incD.status;

      const incRev = Number(incD.metaRev || 0);
      const tgtRev = Number(target.metaRev || 0);
      const incUp = String(incD.updatedAt || '');
      const tgtUp = String(target.updatedAt || '');
      if (incRev > tgtRev || (incRev === tgtRev && incUp > tgtUp)) {
        if (incD.status !== undefined) target.status = incD.status;
        if (incD.kind !== undefined) target.kind = incD.kind;
        if (incD.title !== undefined) target.title = incD.title;
        if (incD.seq !== undefined) target.seq = incD.seq;
        if (incD.heldQuestion !== undefined) target.heldQuestion = incD.heldQuestion;
        if (incD.heldMode !== undefined) target.heldMode = incD.heldMode;
        if (incD.deletedAt !== undefined) target.deletedAt = incD.deletedAt;
        if (incD.promotedAt !== undefined) target.promotedAt = incD.promotedAt;
        target.metaRev = incRev;
        if (incD.updatedAt) target.updatedAt = incD.updatedAt;
      }
      target.turns = mergeTurns(target.turns, incD.turns);
    } else {
      newDoubts.push(clone(incD));
    }
  }

  // Insert new doubts in parent-first order so child parent pointers remap cleanly.
  const remaining = [...newDoubts];
  const insertedUids = new Set();
  const maxPasses = remaining.length + 2;
  for (let pass = 0; pass < maxPasses && remaining.length; pass++) {
    for (let i = 0; i < remaining.length; ) {
      const incD = remaining[i];
      const remappedParent = incD.parent && idRemap[incD.parent] ? idRemap[incD.parent] : incD.parent;
      const parentReady = !remappedParent || byId.has(remappedParent) || pass === maxPasses - 1;
      if (!parentReady) { i++; continue; }
      remaining.splice(i, 1);

      incD.uid = incD.uid || crypto.randomUUID();
      if (insertedUids.has(incD.uid)) continue;
      insertedUids.add(incD.uid);

      incD.parent = remappedParent || null;
      const oldId = incD.id;
      if (!incD.id || byId.has(incD.id)) {
        let nextId;
        do { nextId = 'd' + (++counter); } while (byId.has(nextId));
        if (oldId && oldId !== nextId) idRemap[oldId] = nextId;
        incD.id = nextId;
      } else {
        counter = Math.max(counter, parseDoubtNum(incD.id));
      }

      const numbered = incD.status !== 'held' && incD.kind !== 'btw';
      if (numbered) {
        const siblings = merged.doubts.filter((x) => (x.parent || null) === (incD.parent || null) && x.status !== 'held' && x.kind !== 'btw');
        if (siblings.some((x) => x.seq === incD.seq) || !incD.seq) {
          incD.seq = siblings.reduce((m, x) => Math.max(m, Number(x.seq || 0)), 0) + 1;
        }
      }

      merged.doubts.push(incD);
      byId.set(incD.id, incD);
      byUid.set(incD.uid, incD);
    }
  }

  merged.counter = counter;
  merged.privacy = classifyLessonPrivacy(merged);
  return { lesson: merged, idRemap };
}

export function reconcileInterruptedTurns(lesson, isRunningFn = () => false) {
  if (!lesson || !Array.isArray(lesson.doubts)) return false;
  let changed = false;
  for (const d of lesson.doubts) {
    for (const t of d.turns || []) {
      if (t.st === 'pending' || t.st === 'streaming') {
        const running = isRunningFn(lesson.id, d.id, t.id, t.attempt || 1);
        if (!running) {
          t.st = 'interrupted';
          if (!t.err) {
            t.err = 'Interrupted before finishing (panel closed or helper restarted). You can retry this question.';
          }
          t.updatedAt = new Date().toISOString();
          changed = true;
        }
      }
    }
  }
  return changed;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createStore(root) {
  const dirOf = (id) => {
    if (!ID_RE.test(id)) throw new Error(`Bad lesson id: ${id}`);
    return path.join(root, id);
  };

  async function writeAtomic(file, data) {
    const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    let fh;
    try {
      fh = await fs.open(tmp, 'w');
      await fh.writeFile(data, 'utf8');
      await fh.sync();
    } finally {
      await fh?.close().catch(() => {});
    }
    await fs.rename(tmp, file);
  }

  async function withLock(dir, fn) {
    await fs.mkdir(dir, { recursive: true });
    const lockPath = path.join(dir, '.lock');
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    let acquired = false;
    while (!acquired) {
      try {
        const fh = await fs.open(lockPath, 'wx');
        try {
          await fh.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
        } finally {
          await fh.close().catch(() => {});
        }
        acquired = true;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try {
          const raw = await fs.readFile(lockPath, 'utf8');
          const info = JSON.parse(raw);
          const staleAge = Date.now() - Number(info.at || 0) > LOCK_STALE_MS;
          const deadOwner = info.pid && !pidAlive(info.pid);
          if (staleAge || deadOwner) {
            await fs.unlink(lockPath).catch(() => {});
            continue;
          }
        } catch {
          try {
            const st = await fs.stat(lockPath);
            if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
              await fs.unlink(lockPath).catch(() => {});
              continue;
            }
          } catch {}
        }
        if (Date.now() > deadline) {
          throw new Error(`Timed out waiting for Lesson lock at ${lockPath}`);
        }
        await sleep(15 + Math.floor(Math.random() * 25));
      }
    }
    try {
      return await fn();
    } finally {
      await fs.unlink(lockPath).catch(() => {});
    }
  }

  async function readJsonLesson(filePath) {
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return { exists: false, lesson: null };
      throw e;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { exists: true, corrupt: true, error: e };
    }
    if (!isValidLesson(parsed)) {
      return { exists: true, corrupt: true, error: new Error('Invalid lesson.json structure') };
    }
    return { exists: true, corrupt: false, lesson: parsed };
  }

  async function loadWithMeta(id) {
    const dir = dirOf(id);
    const mainFile = path.join(dir, 'lesson.json');
    const bakFile = path.join(dir, 'lesson.json.bak');
    const primary = await readJsonLesson(mainFile);
    if (primary.exists && !primary.corrupt) {
      return { lesson: primary.lesson, recoveredFromBackup: false, corruptPath: null };
    }
    if (!primary.exists) {
      const bak = await readJsonLesson(bakFile);
      if (bak.exists && !bak.corrupt) {
        return { lesson: bak.lesson, recoveredFromBackup: true, corruptPath: null };
      }
      return { lesson: null, recoveredFromBackup: false, corruptPath: null };
    }

    const bak = await readJsonLesson(bakFile);
    if (bak.exists && !bak.corrupt) {
      const corruptCopy = path.join(dir, `lesson.json.corrupt.${Date.now()}`);
      await fs.copyFile(mainFile, corruptCopy).catch(() => {});
      await writeAtomic(mainFile, JSON.stringify(bak.lesson, null, 2));
      return { lesson: bak.lesson, recoveredFromBackup: true, corruptPath: corruptCopy };
    }
    throw new LessonCorruptError(id, mainFile, primary.error);
  }

  async function load(id) {
    const res = await loadWithMeta(id);
    return res.lesson;
  }

  async function findBySourceWithMeta(url) {
    const key = sourceKey(url);
    let names = [];
    try { names = await fs.readdir(root); } catch { return { lesson: null, recoveredFromBackup: false, corruptPath: null }; }
    const hits = names.filter((n) => ID_RE.test(n) && n.endsWith('-' + key)).sort().reverse();
    if (!hits.length) return { lesson: null, recoveredFromBackup: false, corruptPath: null };

    let firstCorrupt = null;
    const valid = [];
    for (const hit of hits) {
      try {
        const res = await loadWithMeta(hit);
        if (res.lesson) valid.push(res);
      } catch (e) {
        if (e instanceof LessonCorruptError) firstCorrupt ||= e;
        else throw e;
      }
    }
    valid.sort((a, b) => String(b.lesson.created || b.lesson.source?.firstCaptured || b.lesson.updated || '').localeCompare(String(a.lesson.created || a.lesson.source?.firstCaptured || a.lesson.updated || '')) || b.lesson.id.localeCompare(a.lesson.id));
    if (valid.length) return valid[0];
    if (firstCorrupt) throw firstCorrupt;
    return { lesson: null, recoveredFromBackup: false, corruptPath: null };
  }

  async function findBySource(url) {
    const res = await findBySourceWithMeta(url);
    return res.lesson;
  }

  function newId(source, { unique = false } = {}) {
    const day = new Date().toISOString().slice(0, 10);
    return `${day}-${slug(source.title || source.url)}${unique ? '-' + crypto.randomUUID().slice(0, 8) : ''}-${sourceKey(source.url)}`;
  }

  async function ensureSnapshot(dir, lesson, sourceText, opts = {}) {
    if (typeof sourceText !== 'string' || (!sourceText.length && !opts.sourceAsset)) return null;
    const asset = opts.sourceAsset;
    let assetBytes = null;
    if (asset) {
      if (!['pdf', 'html'].includes(asset.type) || typeof asset.data !== 'string') throw new Error('Invalid reader Source copy.');
      assetBytes = Buffer.from(asset.data, 'base64');
      if (asset.type === 'pdf' && assetBytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF Source copy.');
    }
    const snapId = snapshotIdOf(asset ? `${sourceText}\0${asset.type}\0${crypto.createHash('sha256').update(assetBytes).digest('hex')}` : sourceText);
    const assetRel = asset ? `snapshots/${snapId}.${asset.type}` : null;
    const snapRel = `snapshots/${snapId}.txt`;
    const snapDir = path.join(dir, 'snapshots');
    const snapAbs = path.join(dir, snapRel);
    await fs.mkdir(snapDir, { recursive: true });
    if (assetRel) {
      try { await fs.access(path.join(dir, assetRel)); }
      catch { await writeAtomic(path.join(dir, assetRel), assetBytes); }
    }
    try {
      await fs.access(snapAbs);
    } catch {
      await writeAtomic(snapAbs, sourceText);
    }
    // Keep source.txt as the original captured Source text (never clobber on recapture).
    const sourceTxt = path.join(dir, 'source.txt');
    try {
      await fs.access(sourceTxt);
    } catch {
      await writeAtomic(sourceTxt, sourceText);
    }

    lesson.snapshots = Array.isArray(lesson.snapshots) ? lesson.snapshots : [];
    if (!lesson.snapshots.some((s) => s.id === snapId)) {
      lesson.snapshots.push({
        id: snapId,
        file: snapRel,
        capturedAt: opts.capturedAt || new Date().toISOString(),
        url: opts.url || lesson.source?.url || '',
        title: opts.title || lesson.source?.title || '',
        bytes: Buffer.byteLength(sourceText, 'utf8'),
        ...(opts.citations?.length ? { citations: [...new Set(opts.citations)] } : {}),
        ...(opts.captureKind ? { captureKind: opts.captureKind } : {}),
        ...(opts.sourcePictures?.length ? { pictures: opts.sourcePictures.map(p => {
          const picture = (lesson.library || []).find(i => i.kind === 'picture' && i.sourceUrl === p.url);
          return { url: p.url, alt: p.alt || '', ...(picture ? { file: picture.path, handle: picture.handle } : {}) };
        }) } : {}),
        ...(assetRel ? { assetFile: assetRel, assetType: asset.type } : {}),
      });
    }

    if (opts.captureKind) lesson.snapshots.find(s => s.id === snapId).captureKind = opts.captureKind;
    if (opts.citations?.length) {
      const saved = lesson.snapshots.find(s => s.id === snapId);
      saved.citations = [...new Set([...(saved.citations || []), ...opts.citations])];
    }

    if (asset) lesson.readerSnapshots = { ...lesson.readerSnapshots, [asset.type]: snapId };

    // Bind target Doubt to this immutable snapshot (if not already bound to an earlier one).
    if (opts.forDoubtUid || opts.forDoubtId) {
      const target = (lesson.doubts || []).find((d) =>
        (opts.forDoubtUid && d.uid === opts.forDoubtUid) || (opts.forDoubtId && d.id === opts.forDoubtId)
      );
      if (target && !target.snapshotFile) {
        target.snapshotId = snapId;
        target.snapshotFile = snapRel;
      }
    }
    return { id: snapId, file: snapRel };
  }

  async function saveWithResult(lesson, sourceText, opts = {}) {
    const dir = dirOf(lesson.id);
    return withLock(dir, async () => {
      const mainFile = path.join(dir, 'lesson.json');
      const bakFile = path.join(dir, 'lesson.json.bak');

      const existing = await loadWithMeta(lesson.id);
      // Optional hook run under the lock with disk state (e.g. persisting pending pictures).
      if (typeof opts.prepare === 'function') await opts.prepare(existing.lesson, lesson, dir);
      const { lesson: merged, idRemap } = mergeLessons(existing.lesson, lesson);

      if (existing.lesson) {
        try {
          const curRaw = await fs.readFile(mainFile, 'utf8');
          if (isValidLesson(JSON.parse(curRaw))) {
            await writeAtomic(bakFile, curRaw);
          }
        } catch {}
      }

      const snap = await ensureSnapshot(dir, merged, sourceText, opts);
      merged.updated = new Date().toISOString();
      await writeAtomic(mainFile, JSON.stringify(merged, null, 2));
      return { dir, lesson: merged, idRemap, snapshot: snap };
    });
  }

  async function save(lesson, sourceText, opts = {}) {
    const res = await saveWithResult(lesson, sourceText, opts);
    return res.dir;
  }

  async function patchTurn(lessonId, doubtId, turnId, patch, attempt = null) {
    const dir = dirOf(lessonId);
    return withLock(dir, async () => {
      const existing = await loadWithMeta(lessonId);
      if (!existing.lesson) return null;
      const lesson = existing.lesson;
      const d = lesson.doubts.find((x) => x.id === doubtId);
      if (!d) return null;
      const t = turnId ? d.turns.find((x) => x.id === turnId) : d.turns[d.turns.length - 1];
      if (!t) return null;
      if (attempt != null && Number(t.attempt || 1) > Number(attempt)) return null;
      if (patch.st && turnStateRank(t.st) >= 50 && turnStateRank(patch.st) < 50) return null;

      Object.assign(t, patch, { updatedAt: new Date().toISOString() });
      lesson.updated = new Date().toISOString();

      const mainFile = path.join(dir, 'lesson.json');
      const bakFile = path.join(dir, 'lesson.json.bak');
      try {
        const curRaw = await fs.readFile(mainFile, 'utf8');
        if (isValidLesson(JSON.parse(curRaw))) await writeAtomic(bakFile, curRaw);
      } catch {}
      await writeAtomic(mainFile, JSON.stringify(lesson, null, 2));
      return lesson;
    });
  }

  async function list(limit = 20) {
    let names = [];
    try { names = await fs.readdir(root); } catch { return []; }
    const out = [];
    for (const n of names) {
      if (!ID_RE.test(n)) continue;
      const l = await load(n).catch(() => null);
      if (l) {
        const byId = new Map((l.doubts || []).map((x) => [x.id, x]));
        const isExcluded = (d) => {
          const seen = new Set();
          for (let cur = d; cur && !seen.has(cur.id); cur = cur.parent ? byId.get(cur.parent) : null) {
            seen.add(cur.id);
            if (cur.status === 'deleted' || cur.status === 'held' || cur.kind === 'btw') return true;
          }
          return false;
        };
        const activeCount = (l.doubts || []).filter((d) => !isExcluded(d)).length;
        out.push({
          id: l.id,
          title: l.title,
          url: l.source?.url,
          created: l.created || l.source?.firstCaptured || l.updated,
          updated: l.updated,
          doubts: activeCount,
          topicId: l.topicId || null,
          privacy: classifyLessonPrivacy(l),
        });
      }
    }
    out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    return out.slice(0, limit);
  }

  const preferencesPath = path.join(root, 'preferences.md');

  async function readPreferences() {
    try {
      return await fs.readFile(preferencesPath, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return '';
      throw e;
    }
  }

  async function writePreferences(content) {
    await fs.mkdir(root, { recursive: true });
    await writeAtomic(preferencesPath, String(content ?? ''));
    return preferencesPath;
  }

  async function readReaderAsset(lessonId, format) {
    const lesson = await load(lessonId);
    const selected = lesson?.readerSnapshots?.[format];
    const snap = [...(lesson?.snapshots || [])].reverse().find((s) => s.assetType === format && s.assetFile && (!selected || s.id === selected));
    if (!snap) return null;
    // Derive the filename from validated metadata, never from a caller-supplied path.
    if (!/^snap-[a-f0-9]{12}$/.test(snap.id) || !['pdf', 'html'].includes(format)) throw new Error('Invalid saved reader snapshot.');
    const data = await fs.readFile(path.join(dirOf(lessonId), 'snapshots', `${snap.id}.${format}`));
    return { type: format, data: data.toString('base64'), snapshotId: snap.id };
  }

  async function readSourceSnapshot(lessonId, snapshotFile = null) {
    const dir = dirOf(lessonId);
    const candidates = [];
    if (typeof snapshotFile === 'string' && snapshotFile.length) {
      const resolved = path.resolve(dir, snapshotFile);
      const rel = path.relative(dir, resolved);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        candidates.push(resolved);
      }
    }
    candidates.push(path.join(dir, 'source.txt'));
    for (const file of candidates) {
      try {
        return await fs.readFile(file, 'utf8');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }
    return '';
  }

  async function setCollapsedLogEntries(lessonId, collapsedIds = []) {
    const dir = dirOf(lessonId);
    return withLock(dir, async () => {
      const existing = await loadWithMeta(lessonId);
      if (!existing.lesson) return null;
      const lesson = existing.lesson;
      const merged = [...new Set([...(lesson.collapsedLogEntries || []), ...collapsedIds])];
      lesson.collapsedLogEntries = merged;
      lesson.updated = new Date().toISOString();
      const mainFile = path.join(dir, 'lesson.json');
      const bakFile = path.join(dir, 'lesson.json.bak');
      try {
        const curRaw = await fs.readFile(mainFile, 'utf8');
        if (isValidLesson(JSON.parse(curRaw))) await writeAtomic(bakFile, curRaw);
      } catch {}
      await writeAtomic(mainFile, JSON.stringify(lesson, null, 2));
      return lesson;
    });
  }

  async function updateLesson(lessonId, mutator) {
    const dir = dirOf(lessonId);
    return withLock(dir, async () => {
      const existing = await loadWithMeta(lessonId);
      if (!existing.lesson) {
        const err = new Error(`Saved Lesson "${lessonId}" not found.`);
        err.code = 'LESSON_NOT_FOUND';
        throw err;
      }
      const lesson = existing.lesson;
      const result = await mutator(lesson, dir);
      lesson.privacy = classifyLessonPrivacy(lesson, { recompute: true });
      lesson.updated = new Date().toISOString();
      const mainFile = path.join(dir, 'lesson.json');
      const bakFile = path.join(dir, 'lesson.json.bak');
      try {
        const curRaw = await fs.readFile(mainFile, 'utf8');
        if (isValidLesson(JSON.parse(curRaw))) await writeAtomic(bakFile, curRaw);
      } catch {}
      await writeAtomic(mainFile, JSON.stringify(lesson, null, 2));
      return { lesson, result, dir };
    });
  }

  return {
    root, dirOf, preferencesPath, readPreferences, writePreferences,
    readSourceSnapshot, readReaderAsset, setCollapsedLogEntries, updateLesson,
    findBySource, findBySourceWithMeta, load, loadWithMeta,
    save, saveWithResult, patchTurn, list, newId,
  };
}
