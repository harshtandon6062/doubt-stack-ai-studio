// User archive search is independent of the Tutor's cross-Lesson reading permissions.
// Only saved Source and visible Lesson content is searched: never scratch or traces.
import { collectExportableDoubts, parseTakeaway } from './prompt.mjs';
const normalize = value => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const display = value => String(value || '').replace(/\s+/g, ' ').trim();

export function createArchiveSearch(store) {
  async function search({ query, topicId, limit = 100, offset = 0 } = {}) {
    const needle = normalize(query);
    if (!needle) return { results: [], total: 0 };
    const results = [];
    for (const meta of await store.list(Infinity)) {
      if (topicId !== undefined && (meta.topicId || null) !== topicId) continue;
      const lesson = await store.load(meta.id).catch(() => null);
      if (!lesson) continue;
      function add(kind, raw, doubtId = null, turnId = null, snapshotFile = null) {
        const text = display(raw);
        const index = normalize(text).indexOf(needle);
        if (index < 0) return;
        // Normalization may alter Unicode length; the complete normalized excerpt
        // remains reliable even for compatibility characters and mixed whitespace.
        const normalizedText = String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
        const start = Math.max(0, index - 70);
        results.push({ lessonId: lesson.id, title: lesson.title, url: lesson.source?.url,
          topicId: lesson.topicId || null, doubtId, turnId, kind, snapshotFile,
          excerpt: (start ? '…' : '') + normalizedText.slice(start, index + needle.length + 120) + (normalizedText.length > index + needle.length + 120 ? '…' : '') });
      }
      add('title', lesson.title);
      const sourceTexts = new Set();
      for (const file of [null, ...(lesson.snapshots || []).map(s => s.file)]) {
        if (file !== null && !/^snapshots\/snap-[a-f0-9]{12}\.txt$/.test(file || '')) continue;
        const text = await store.readSourceSnapshot(lesson.id, file);
        if (sourceTexts.has(text)) continue;
        sourceTexts.add(text); add('source', text, null, null, file);
      }
      // Sources include their saved title and URL as well as captured text.
      if (normalize(lesson.source?.title) !== normalize(lesson.title)) add('source-title', lesson.source?.title);
      add('source-url', lesson.source?.url);
      for (const d of collectExportableDoubts(lesson)) {
        for (const [index, t] of (d.turns || []).entries()) {
          const turnId = t.id || String(index);
          const parsed = parseTakeaway(t.a);
          add('question', t.q, d.id, turnId);
          add('answer', parsed.text, d.id, turnId);
          add('takeaway', t.takeaway || parsed.takeaway, d.id, turnId);
        }
      }
    }
    // list() orders by updated descending; field/Turn order is stable within a Lesson.
    const start = Math.max(0, Number(offset) || 0);
    const count = Math.max(1, Math.min(500, Number(limit) || 100));
    return { results: results.slice(start, start + count), total: results.length };
  }
  async function open({ lessonId, doubtId = null, turnId = null, snapshotFile = null }) {
    const lesson = await store.load(lessonId);
    if (!lesson) throw new Error('Saved Lesson no longer exists.');
    if (doubtId) {
      const doubt = collectExportableDoubts(lesson).find(d => d.id === doubtId);
      if (!doubt) throw new Error('Saved Doubt no longer exists.');
      if (turnId && !(doubt.turns || []).some((t, i) => (t.id || String(i)) === turnId)) throw new Error('Saved Turn no longer exists.');
      snapshotFile = doubt.snapshotFile || snapshotFile;
    }
    if (snapshotFile && !/^snapshots\/snap-[a-f0-9]{12}\.txt$/.test(snapshotFile)) throw new Error('Invalid Source snapshot.');
    const sourceText = await store.readSourceSnapshot(lessonId, snapshotFile);
    return { lesson, sourceText, doubtId, turnId, snapshotFile };
  }
  return { search, open };
}
