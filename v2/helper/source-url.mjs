// Canonical Source URL normalization and key hashing for Doubt Stack v2.
// Different hash-routed SPA pages keep separate Lessons; ordinary section links (#intro, #L42,
// #:~:text=..., Google Docs #heading=..., PDF #page=3) reopen the same Lesson.
import crypto from 'node:crypto';

const TRACKING_PARAM_RE = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$)/i;
const DOC_ANCHOR_PARAMS = new Set([
  'heading', 'bookmark', 'disco', 'comment',
  'page', 'zoom', 'nameddest', 'pagemode', 'scrollbar', 'toolbar', 'statusbar', 'messages', 'navpanes',
]);

function stripTrackingParams(params) {
  for (const k of [...params.keys()]) {
    if (TRACKING_PARAM_RE.test(k)) params.delete(k);
  }
}

export function normalizeHashFragment(rawHash) {
  let frag = String(rawHash || '').replace(/^#/, '');
  if (!frag) return '';
  // Strip Scroll-to-Text Fragment directives (#:~:text=... or #section:~:text=...).
  const textFragIdx = frag.indexOf(':~:');
  if (textFragIdx >= 0) frag = frag.slice(0, textFragIdx);
  if (!frag) return '';

  // Path-like hash routes: #/docs/auth, #!/thread/42, #!home, #docs/intro
  if (frag.startsWith('/') || frag.startsWith('!') || frag.includes('/')) {
    const qIdx = frag.indexOf('?');
    if (qIdx >= 0) {
      const pathPart = frag.slice(0, qIdx);
      const params = new URLSearchParams(frag.slice(qIdx + 1));
      stripTrackingParams(params);
      const qs = params.toString();
      return '#' + pathPart + (qs ? '?' + qs : '');
    }
    return '#' + frag;
  }

  // Key=value hash routes (e.g. #view=chat&id=2) vs known in-document anchors (#heading=h.x, #page=3).
  if (frag.includes('=') || frag.includes('?')) {
    const qStr = frag.includes('?') ? frag.slice(frag.indexOf('?') + 1) : frag;
    const params = new URLSearchParams(qStr);
    const keys = [...params.keys()].map((k) => k.toLowerCase());
    if (keys.length && keys.every((k) => DOC_ANCHOR_PARAMS.has(k))) return '';
    stripTrackingParams(params);
    if (frag.includes('?')) {
      const base = frag.slice(0, frag.indexOf('?'));
      const qs = params.toString();
      return '#' + base + (qs ? '?' + qs : '');
    }
    const qs = params.toString();
    return qs ? '#' + qs : '';
  }

  // Plain section anchor (#Chaining, #section-2, #L42, #fn1).
  return '';
}

export function normalizeSourceUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  try {
    const p = new URL(s);
    stripTrackingParams(p.searchParams);
    p.hash = normalizeHashFragment(p.hash);
    return p.toString();
  } catch {
    return s;
  }
}

export function sourceKey(url) {
  return crypto.createHash('sha256').update(normalizeSourceUrl(url)).digest('hex').slice(0, 10);
}
