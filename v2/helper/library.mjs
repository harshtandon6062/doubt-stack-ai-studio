// Lesson library management: single-file snapshots vs large-file links, read-only local folders,
// pictures, other Chats, other Lessons, connectors, read-only GitHub repos, stable @ handles,
// cross-Lesson reading order (same-Topic first), and compact on-demand library index blocks.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { classifyLessonPrivacy, isLibraryItemPrivate, isSecretPath } from './privacy.mjs';

export const DEFAULT_LARGE_FILE_BYTES = 10 * 1024 * 1024;

export const HANDLE_PREFIX_BY_KIND = {
  picture: 'pic',
  file: 'file',
  folder: 'folder',
  chat: 'chat',
  lesson: 'lesson',
  connector: 'conn',
  github: 'repo',
};

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
const AT_REF_RE = /@((?:pic|file|folder|chat|lesson|conn|repo)-\d+)\b/gi;

function sanitizeName(name, fallback = 'item') {
  const base = path.basename(String(name || fallback)).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
  return (base || fallback).slice(0, 80);
}

async function writeAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, filePath);
}

export function nextHandleForKind(lesson, kind) {
  const prefix = HANDLE_PREFIX_BY_KIND[kind];
  if (!prefix) {
    const err = new Error(`Unsupported library item kind: ${kind}`);
    err.code = 'INVALID_LIBRARY_KIND';
    throw err;
  }
  lesson.libraryCounters = (lesson.libraryCounters && typeof lesson.libraryCounters === 'object')
    ? lesson.libraryCounters
    : {};
  let maxSeen = Number(lesson.libraryCounters[prefix] || 0);
  const re = new RegExp(`^@${prefix}-(\\d+)$`, 'i');
  for (const existing of lesson.library || []) {
    const m = re.exec(String(existing?.handle || ''));
    if (m) maxSeen = Math.max(maxSeen, Number(m[1]));
  }
  const next = maxSeen + 1;
  lesson.libraryCounters[prefix] = next;
  return `@${prefix}-${next}`;
}

export function parseAtReferences(text) {
  if (typeof text !== 'string' || !text) return [];
  const seen = new Set();
  for (const m of text.matchAll(AT_REF_RE)) {
    seen.add(`@${m[1].toLowerCase()}`);
  }
  return [...seen];
}

export async function attachLibraryItem({
  lesson,
  lessonDir,
  item,
  largeFileThresholdBytes = DEFAULT_LARGE_FILE_BYTES,
}) {
  if (!lesson || typeof lesson !== 'object') throw new Error('Lesson is required');
  if (!item || typeof item !== 'object') throw new Error('Library item is required');

  const kind = String(item.kind || '').trim().toLowerCase();
  if (!HANDLE_PREFIX_BY_KIND[kind]) {
    const err = new Error(`Unsupported library item kind: ${kind}`);
    err.code = 'INVALID_LIBRARY_KIND';
    throw err;
  }

  lesson.library = Array.isArray(lesson.library) ? lesson.library : [];
  const now = new Date().toISOString();
  const slugId = crypto.randomBytes(4).toString('hex');
  let entry;

  if (kind === 'folder') {
    const origin = String(item.origin || '').trim().toLowerCase();
    if (origin === 't3' && item.confirmedByStudent !== true) {
      const err = new Error('Attaching a T3 project folder requires explicit student confirmation.');
      err.code = 'CONFIRMATION_REQUIRED';
      throw err;
    }
    const rawPath = item.path || item.sourcePath;
    if (!rawPath) throw new Error('Folder path is required');
    const absPath = path.resolve(String(rawPath));
    if (isSecretPath(absPath)) {
      const err = new Error(`Refused to attach secret folder: ${absPath}`);
      err.code = 'SECRET_FILE_DENIED';
      throw err;
    }
    const st = await fs.stat(absPath);
    if (!st.isDirectory()) throw new Error(`Not a directory: ${absPath}`);
    const handle = nextHandleForKind(lesson, 'folder');
    entry = {
      handle,
      kind: 'folder',
      title: String(item.title || path.basename(absPath) || handle).trim(),
      path: absPath,
      storage: 'in-place',
      readOnly: true,
      origin: origin || 'local',
      private: true,
      attachedAt: now,
      updatedAt: now,
    };
  } else if (kind === 'file') {
    if (item.sourcePath) {
      const absSource = path.resolve(String(item.sourcePath));
      if (isSecretPath(absSource)) {
        const err = new Error(`Refused to attach secret file: ${absSource}`);
        err.code = 'SECRET_FILE_DENIED';
        throw err;
      }
      const st = await fs.stat(absSource);
      if (!st.isFile()) throw new Error(`Not a file: ${absSource}`);
      const handle = nextHandleForKind(lesson, 'file');
      const fileName = sanitizeName(item.name || path.basename(absSource), 'file.txt');
      if (st.size > largeFileThresholdBytes) {
        entry = {
          handle,
          kind: 'file',
          title: String(item.title || path.basename(absSource) || handle).trim(),
          path: absSource,
          storage: 'linked',
          readOnly: true,
          bytes: st.size,
          private: true,
          attachedAt: now,
          updatedAt: now,
        };
      } else {
        const relPath = `files/${slugId}-${fileName}`;
        const absDest = path.join(lessonDir, relPath);
        const bytes = await fs.readFile(absSource);
        await writeAtomic(absDest, bytes);
        entry = {
          handle,
          kind: 'file',
          title: String(item.title || path.basename(absSource) || handle).trim(),
          path: relPath,
          storage: 'snapshot',
          readOnly: true,
          bytes: bytes.length,
          private: true,
          attachedAt: now,
          updatedAt: now,
        };
      }
    } else if (typeof item.content === 'string' || typeof item.dataBase64 === 'string') {
      const fileName = sanitizeName(item.name || item.title || 'note.txt', 'note.txt');
      if (isSecretPath(fileName)) {
        const err = new Error(`Refused to attach secret file: ${fileName}`);
        err.code = 'SECRET_FILE_DENIED';
        throw err;
      }
      const handle = nextHandleForKind(lesson, 'file');
      const relPath = `files/${slugId}-${fileName}`;
      const absDest = path.join(lessonDir, relPath);
      const buf = typeof item.dataBase64 === 'string'
        ? Buffer.from(item.dataBase64, 'base64')
        : Buffer.from(item.content, 'utf8');
      await writeAtomic(absDest, buf);
      entry = {
        handle,
        kind: 'file',
        title: String(item.title || fileName || handle).trim(),
        path: relPath,
        storage: 'snapshot',
        readOnly: true,
        bytes: buf.length,
        private: true,
        attachedAt: now,
        updatedAt: now,
      };
    } else {
      throw new Error('File attachment requires sourcePath, content, or dataBase64');
    }
  } else if (kind === 'picture') {
    const ext = sanitizeName(item.ext || 'png', 'png').replace(/^\.+/, '') || 'png';
    const handle = nextHandleForKind(lesson, 'picture');
    const relPath = `pictures/${slugId}.${ext}`;
    const absDest = path.join(lessonDir, relPath);
    let buf;
    if (typeof item.dataBase64 === 'string') {
      buf = Buffer.from(item.dataBase64, 'base64');
    } else if (item.sourcePath) {
      const absSource = path.resolve(String(item.sourcePath));
      if (isSecretPath(absSource)) {
        const err = new Error(`Refused to attach secret file: ${absSource}`);
        err.code = 'SECRET_FILE_DENIED';
        throw err;
      }
      buf = await fs.readFile(absSource);
    } else {
      buf = Buffer.alloc(0);
    }
    await writeAtomic(absDest, buf);
    entry = {
      handle,
      kind: 'picture',
      title: String(item.title || handle).trim(),
      path: relPath,
      storage: 'snapshot',
      readOnly: true,
      bytes: buf.length,
      private: true,
      attachedAt: now,
      updatedAt: now,
    };
  } else if (kind === 'chat') {
    const handle = nextHandleForKind(lesson, 'chat');
    const relPath = `chats/${slugId}.txt`;
    const absDest = path.join(lessonDir, relPath);
    const body = String(item.content || '');
    await writeAtomic(absDest, Buffer.from(body, 'utf8'));
    const citations = Array.isArray(item.citations) ? item.citations.filter((u) => typeof u === 'string' && u.trim()) : [];
    if (citations.length) {
      lesson.chatCitations = [...new Set([...(Array.isArray(lesson.chatCitations) ? lesson.chatCitations : []), ...citations])];
    }
    entry = {
      handle,
      kind: 'chat',
      title: String(item.title || handle).trim(),
      path: relPath,
      url: item.url || null,
      citations,
      storage: 'snapshot',
      readOnly: true,
      bytes: Buffer.byteLength(body, 'utf8'),
      private: true,
      attachedAt: now,
      updatedAt: now,
    };
  } else if (kind === 'lesson') {
    const targetLessonId = String(item.targetLessonId || item.lessonId || '').trim();
    if (!targetLessonId) throw new Error('targetLessonId is required for a Lesson attachment');
    const handle = nextHandleForKind(lesson, 'lesson');
    entry = {
      handle,
      kind: 'lesson',
      title: String(item.title || targetLessonId).trim(),
      targetLessonId,
      topicId: item.topicId || null,
      storage: 'reference',
      readOnly: true,
      private: true,
      attachedAt: now,
      updatedAt: now,
    };
  } else if (kind === 'connector') {
    const connectorId = String(item.connectorId || item.id || '').trim();
    if (!connectorId) throw new Error('connectorId is required for a connector attachment');
    const handle = nextHandleForKind(lesson, 'connector');
    entry = {
      handle,
      kind: 'connector',
      title: String(item.title || connectorId).trim(),
      connectorId,
      storage: 'connector',
      readOnly: true,
      private: true,
      attachedAt: now,
      updatedAt: now,
    };
  } else if (kind === 'github') {
    const repo = String(item.repo || '').trim();
    if (!REPO_RE.test(repo) || repo.includes('..')) {
      const err = new Error(`Invalid GitHub repo: ${repo}`);
      err.code = 'GH_INVALID_ARG';
      throw err;
    }
    const handle = nextHandleForKind(lesson, 'github');
    const isPrivate = item.private === true;
    entry = {
      handle,
      kind: 'github',
      title: String(item.title || repo).trim(),
      repo,
      ref: item.ref ? String(item.ref).trim() : null,
      storage: 'github',
      readOnly: true,
      private: isPrivate,
      attachedAt: now,
      updatedAt: now,
    };
  }

  entry.private = isLibraryItemPrivate(entry);
  lesson.library.push(entry);
  lesson.privacy = classifyLessonPrivacy(lesson, { recompute: true });
  return entry;
}

export function removeLibraryItem(lesson, handle) {
  if (!lesson || !Array.isArray(lesson.library)) return null;
  const target = String(handle || '').trim().toLowerCase();
  const idx = lesson.library.findIndex((it) => String(it?.handle || '').toLowerCase() === target);
  if (idx < 0) return null;
  const [removed] = lesson.library.splice(idx, 1);
  lesson.privacy = classifyLessonPrivacy(lesson, { recompute: true });
  return removed;
}

export function renameLibraryItem(lesson, handle, newTitle) {
  if (!lesson || !Array.isArray(lesson.library)) return null;
  const target = String(handle || '').trim().toLowerCase();
  const item = lesson.library.find((it) => String(it?.handle || '').toLowerCase() === target);
  if (!item) return null;
  const cleaned = String(newTitle || '').trim();
  if (!cleaned) return item;
  item.title = cleaned;
  item.updatedAt = new Date().toISOString();
  return item;
}

export function sortCrossLessons(allLessons = [], currentLesson = null) {
  const curId = currentLesson?.id || null;
  const curTopic = currentLesson?.topicId || null;
  const filtered = (Array.isArray(allLessons) ? allLessons : []).filter((l) => l && l.id && l.id !== curId);
  return filtered.sort((a, b) => {
    const aSame = curTopic && a.topicId && a.topicId === curTopic ? 1 : 0;
    const bSame = curTopic && b.topicId && b.topicId === curTopic ? 1 : 0;
    if (aSame !== bSame) return bSame - aSame;
    return String(b.updated || '').localeCompare(String(a.updated || ''));
  });
}

export function resolveReadableLessons({
  lesson,
  allLessons = [],
  crossLessonReading = true,
  referencedHandles = [],
} = {}) {
  const refSet = new Set((referencedHandles || []).map((h) => String(h).toLowerCase()));
  const byId = new Map((allLessons || []).filter((l) => l?.id).map((l) => [l.id, l]));
  const explicitIds = new Set();

  for (const item of lesson?.library || []) {
    if (item?.kind === 'lesson' && item.targetLessonId) {
      explicitIds.add(item.targetLessonId);
    }
  }

  if (crossLessonReading) {
    const sorted = sortCrossLessons(allLessons, lesson);
    const result = [...sorted];
    const seen = new Set(result.map((l) => l.id));
    for (const id of explicitIds) {
      if (id === lesson?.id || seen.has(id)) continue;
      const item = (lesson?.library || []).find((x) => x.kind === 'lesson' && x.targetLessonId === id);
      result.push({ id, title: item?.title || id, topicId: item?.topicId || null, explicit: true });
      seen.add(id);
    }
    return result;
  }

  // Cross-Lesson reading OFF: only explicitly attached or @-referenced Lessons are readable.
  const out = [];
  const seen = new Set();
  for (const item of lesson?.library || []) {
    if (item?.kind !== 'lesson' || !item.targetLessonId) continue;
    const id = item.targetLessonId;
    if (id === lesson?.id || seen.has(id)) continue;
    seen.add(id);
    const meta = byId.get(id);
    out.push({
      id,
      title: meta?.title || item.title || id,
      topicId: meta?.topicId || item.topicId || null,
      updated: meta?.updated || null,
      explicit: true,
      referenced: refSet.has(String(item.handle || '').toLowerCase()),
    });
  }
  return out;
}

export function getReadableRootsForLesson({
  lesson,
  rootDir,
  allLessons = [],
  crossLessonReading = true,
  referencedHandles = [],
} = {}) {
  const readableFolders = [];
  const readableFiles = [];
  const readableLessonDirs = [];
  const readableLessonMap = new Map(); // absDir -> { id, title, topicId }

  for (const item of lesson?.library || []) {
    if (!item) continue;
    if (item.kind === 'folder' && item.path) {
      readableFolders.push(path.resolve(item.path));
    } else if (item.kind === 'file' && item.storage === 'linked' && item.path) {
      readableFiles.push(path.resolve(item.path));
    }
  }

  const readableLessons = resolveReadableLessons({
    lesson,
    allLessons,
    crossLessonReading,
    referencedHandles,
  });

  if (rootDir) {
    for (const rl of readableLessons) {
      if (!rl?.id) continue;
      const absDir = path.resolve(rootDir, rl.id);
      readableLessonDirs.push(absDir);
      readableLessonMap.set(absDir, { id: rl.id, title: rl.title || rl.id, topicId: rl.topicId || null });
    }
  }

  return {
    readableFolders: [...new Set(readableFolders)],
    readableFiles: [...new Set(readableFiles)],
    readableLessonDirs: [...new Set(readableLessonDirs)],
    readableLessons,
    readableLessonMap,
  };
}

export function buildLibraryIndexBlock({
  lesson,
  rootDir,
  allLessons = [],
  crossLessonReading = true,
  referencedHandles = [],
} = {}) {
  const items = Array.isArray(lesson?.library) ? lesson.library : [];
  const refSet = new Set((referencedHandles || []).map((h) => String(h).toLowerCase()));
  const readableLessons = resolveReadableLessons({
    lesson,
    allLessons,
    crossLessonReading,
    referencedHandles,
  });

  if (!items.length && !readableLessons.length) {
    return { text: '', listedLessons: [], referencedHandles: [...refSet] };
  }

  const lines = [];
  if (items.length) {
    lines.push('Lesson library (read-only; read items on demand instead of assuming contents; never write to student folders):');
    for (const it of items) {
      const isRef = refSet.has(String(it.handle || '').toLowerCase());
      const refTag = isRef ? ' [referenced in question]' : '';
      let loc = '';
      if (it.kind === 'folder') loc = ` — path: ${it.path} (read-only)`;
      else if (it.kind === 'file') loc = ` — path: ${it.path} (${it.storage || 'snapshot'})`;
      else if (it.kind === 'picture') loc = ` — path: ${it.path}`;
      else if (it.kind === 'chat') loc = ` — path: ${it.path}`;
      else if (it.kind === 'lesson') {
        const lDir = rootDir ? path.resolve(rootDir, it.targetLessonId) : it.targetLessonId;
        loc = ` — lessonId: ${it.targetLessonId} (dir: ${lDir}, read-only)`;
      } else if (it.kind === 'connector') loc = ` — connector: ${it.connectorId}`;
      else if (it.kind === 'github') loc = ` — github: ${it.repo}${it.ref ? `@${it.ref}` : ''} (${it.private ? 'private' : 'public'}, helper read-only)`;
      lines.push(`- ${it.handle} (${it.kind}): ${it.title || it.handle}${loc}${refTag}`);
    }
  }

  if (readableLessons.length) {
    const curTopic = lesson?.topicId || null;
    lines.push(
      crossLessonReading
        ? 'Readable saved Lessons (read-only; same-Topic Lessons listed first):'
        : 'Explicitly attached Lessons (cross-Lesson reading is off; only these are readable):',
    );
    for (const rl of readableLessons) {
      const sameTag = curTopic && rl.topicId && rl.topicId === curTopic ? ' [same Topic]' : '';
      const dirHint = rootDir ? ` — dir: ${path.resolve(rootDir, rl.id)}` : '';
      lines.push(`- ${rl.id}: ${rl.title || rl.id}${sameTag}${dirHint}`);
    }
  }

  return {
    text: lines.join('\n'),
    listedLessons: readableLessons.map((l) => ({ id: l.id, title: l.title || l.id, topicId: l.topicId || null })),
    referencedHandles: [...refSet],
  };
}
