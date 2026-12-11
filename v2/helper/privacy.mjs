// Privacy classification, smart WebFetch gating, secret file denies, and read-only tool policy
// for Doubt Stack v2 Lessons.
import path from 'node:path';

export const SECRET_FILE_GLOBS = [
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  'id_rsa*',
  'id_ed25519*',
  '.ssh/**',
  '.ssh',
  '.aws/**',
  '.aws',
  '.config/gh/**',
  '.config/gh',
  '.git-credentials',
  '.netrc',
  '.npmrc',
];

export const PRIVATE_SOURCE_KINDS = new Set([
  'chat',
  'email',
  'gdoc',
  't3',
  'screenshot',
  'local-pdf',
]);

const PRIVATE_HOST_PATTERNS = [
  /^app\.t3\.codes$/i,
  /^claude\.ai$/i,
  /^chatgpt\.com$/i,
  /^chat\.openai\.com$/i,
  /^gemini\.google\.com$/i,
  /^aistudio\.google\.com$/i,
  /^mail\.google\.com$/i,
  /^outlook\.(live|office|office365)\.com$/i,
  /^mail\.proton\.me$/i,
  /^app\.fastmail\.com$/i,
  /^docs\.google\.com$/i,
  /^drive\.google\.com$/i,
  /^sheets\.google\.com$/i,
  /^calendar\.google\.com$/i,
];

function isLoopbackOrPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m172 = /^172\.(\d{1,3})\./.exec(h);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function isSourcePrivate(source) {
  if (!source || typeof source !== 'object') return true;
  if (source.private === true) return true;

  const kind = String(source.kind || '').trim().toLowerCase();
  if (PRIVATE_SOURCE_KINDS.has(kind)) return true;

  const rawUrl = String(source.url || '').trim();
  if (kind === 'pdf' && (source.local === true || /^file:/i.test(rawUrl))) return true;

  if (!rawUrl) return true;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  if (isLoopbackOrPrivateHost(parsed.hostname)) return true;
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(parsed.hostname))) return true;
  return false;
}

export function isLibraryItemPrivate(item) {
  if (!item || typeof item !== 'object') return false;
  const kind = String(item.kind || '').trim().toLowerCase();
  if (kind === 'github') return item.private === true;
  if (item.private === false) return false;
  if (['file', 'folder', 'connector', 'lesson', 'chat', 'picture'].includes(kind)) return true;
  return item.private === true;
}

export function classifyLessonPrivacy(lesson, { recompute = false } = {}) {
  if (!lesson || typeof lesson !== 'object') return 'private';
  if (lesson.connectorPrivate || lesson.connectors?.length) return 'private';
  if (isSourcePrivate(lesson.source)) return 'private';
  if (Array.isArray(lesson.library) && lesson.library.some(isLibraryItemPrivate)) return 'private';
  if (!recompute && lesson.privacy === 'private') return 'private';
  return 'public';
}

export function normalizeWebFetchUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  let cleaned = rawUrl.trim();
  if (!cleaned) return null;
  cleaned = cleaned.replace(/[.,;:!?)'"\]}>]+$/g, '');
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();
  if ((parsed.protocol === 'http:' && parsed.port === '80') || (parsed.protocol === 'https:' && parsed.port === '443')) {
    parsed.port = '';
  }
  if (!parsed.pathname) parsed.pathname = '/';
  return parsed.toString();
}

export function extractUrlsFromText(text, { stripDirectives = true } = {}) {
  if (typeof text !== 'string' || !text) return [];
  const source = stripDirectives
    ? text.replace(/\[[A-Z0-9_]+(?::[^\]]*)?\]/g, ' ')
    : text;
  const matches = source.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const seen = new Set();
  for (const m of matches) {
    const norm = normalizeWebFetchUrl(m);
    if (norm) seen.add(norm);
  }
  return [...seen];
}

export function extractUrlsFromToolResult(content) {
  if (content == null) return [];
  const seen = new Set();
  const collect = (val) => {
    if (typeof val === 'string') {
      for (const u of extractUrlsFromText(val, { stripDirectives: false })) seen.add(u);
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) collect(item);
      return;
    }
    if (val && typeof val === 'object') {
      for (const v of Object.values(val)) collect(v);
    }
  };
  collect(content);
  return [...seen];
}

export function createTurnWebFetchTracker({
  privacy = 'private',
  question = '',
  chatCitations = [],
  initialSearchUrls = [],
} = {}) {
  const snapshotPrivacy = privacy === 'public' ? 'public' : 'private';
  const questionUrls = new Set(extractUrlsFromText(question, { stripDirectives: true }));
  const citationUrls = new Set(
    (Array.isArray(chatCitations) ? chatCitations : [])
      .map((u) => normalizeWebFetchUrl(String(u || '')))
      .filter(Boolean),
  );
  const searchUrls = new Set(
    (Array.isArray(initialSearchUrls) ? initialSearchUrls : [])
      .map((u) => normalizeWebFetchUrl(String(u || '')))
      .filter(Boolean),
  );

  return {
    privacy: snapshotPrivacy,
    recordWebSearchResult(content) {
      for (const u of extractUrlsFromToolResult(content)) {
        searchUrls.add(u);
      }
    },
    decide(rawUrl) {
      const norm = normalizeWebFetchUrl(rawUrl);
      if (snapshotPrivacy === 'public') {
        return { action: 'allow', normalizedUrl: norm, reason: 'public Lesson' };
      }
      if (norm && questionUrls.has(norm)) {
        return { action: 'allow', normalizedUrl: norm, reason: 'URL from student question' };
      }
      if (norm && searchUrls.has(norm)) {
        return { action: 'allow', normalizedUrl: norm, reason: 'URL from Tutor WebSearch result' };
      }
      if (norm && citationUrls.has(norm)) {
        return { action: 'allow', normalizedUrl: norm, reason: 'URL from captured Chat citations' };
      }
      return { action: 'prompt', normalizedUrl: norm, reason: 'unlisted URL in private Lesson' };
    },
  };
}

export function isSecretPath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  const normalized = filePath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (!segments.length) return false;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const lower = seg.toLowerCase();
    if (lower === '.ssh' || lower === '.aws') return true;
    if (lower === '.config' && segments[i + 1]?.toLowerCase() === 'gh') return true;
    if (lower === '.env' || lower.startsWith('.env.')) return true;
    if (lower.endsWith('.pem') || lower.endsWith('.key')) return true;
    if (lower.startsWith('id_rsa') || lower.startsWith('id_ed25519')) return true;
    if (lower === '.git-credentials' || lower === '.netrc' || lower === '.npmrc') return true;
  }
  return false;
}

export function isWithinDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function addSecretDeniesForRoot(denySet, absDir) {
  for (const glob of SECRET_FILE_GLOBS) {
    denySet.add(`Read(${absDir}/**/${glob})`);
    denySet.add(`Read(${absDir}/${glob})`);
    denySet.add(`Glob(${absDir}/**/${glob})`);
    denySet.add(`Grep(${absDir}/**/${glob})`);
  }
}

export function buildToolPolicySettings({
  privacy = 'private',
  lessonDir = null,
  readableFolders = [],
  readableFiles = [],
  readableLessonDirs = [],
  isBtw = false,
} = {}) {
  const allow = new Set(['WebSearch']);
  const deny = new Set();

  if (privacy === 'public') {
    allow.add('WebFetch');
  }

  for (const glob of SECRET_FILE_GLOBS) {
    deny.add(`Read(**/${glob})`);
    deny.add(`Glob(**/${glob})`);
    deny.add(`Grep(**/${glob})`);
  }

  if (!isBtw) {
    const allRoots = new Set();

    if (lessonDir) {
      const absLesson = path.resolve(lessonDir);
      allRoots.add(absLesson);
      allow.add(`Read(${absLesson}/**)`);
      allow.add(`Glob(${absLesson}/**)`);
      allow.add(`Grep(${absLesson}/**)`);
    }

    for (const dir of [...readableFolders, ...readableLessonDirs]) {
      if (!dir) continue;
      const absDir = path.resolve(dir);
      allRoots.add(absDir);
      allow.add(`Read(${absDir}/**)`);
      allow.add(`Glob(${absDir}/**)`);
      allow.add(`Grep(${absDir}/**)`);
      deny.add(`Write(${absDir}/**)`);
      deny.add(`Edit(${absDir}/**)`);
    }

    for (const file of readableFiles) {
      if (!file) continue;
      const absFile = path.resolve(file);
      if (isSecretPath(absFile)) continue;
      allow.add(`Read(${absFile})`);
      deny.add(`Write(${absFile})`);
      deny.add(`Edit(${absFile})`);
    }

    for (const absRoot of allRoots) {
      addSecretDeniesForRoot(deny, absRoot);
    }
  }

  return {
    permissions: {
      allow: [...allow],
      deny: [...deny],
    },
  };
}
