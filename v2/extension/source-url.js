// Canonical Source URL normalization for the Doubt Stack v2 extension (mirrors helper/source-url.mjs).
// Defines globalThis.DSSourceUrl.
(() => {
  if (globalThis.DSSourceUrl) return;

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

  function normalizeHashFragment(rawHash) {
    let frag = String(rawHash || '').replace(/^#/, '');
    if (!frag) return '';
    const textFragIdx = frag.indexOf(':~:');
    if (textFragIdx >= 0) frag = frag.slice(0, textFragIdx);
    if (!frag) return '';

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

    return '';
  }

  function normalizeSourceUrl(url) {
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

  globalThis.DSSourceUrl = { normalizeHashFragment, normalizeSourceUrl };
})();
