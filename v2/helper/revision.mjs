// Revision is an allowlist projection of saved material, never a filesystem export.
import { collectExportableDoubts, parseTakeaway, labelOf } from './prompt.mjs';
import flagAdapter from '../extension/lesson-flags.js';
const escape = value => String(value || '').replace(/[\\`*_{}\[\]<>#]/g, '\\$&').replace(/\r?\n/g, ' ');
const link = (lessonId, doubtId, turnId, snapshotFile, flagId) => 'lesson-reader.html?' + new URLSearchParams({ lessonId,
  ...(doubtId ? { doubtId } : {}), ...(turnId ? { turnId } : {}), ...(snapshotFile ? { snapshotFile } : {}), ...(flagId ? { flagId } : {}) });
const safeUrl = value => { try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };

export function createRevision({ store, topics, writeSummary }) {
  async function get({ lessonId, topicId } = {}) {
    if (!!lessonId === (topicId !== undefined)) throw new Error('Choose one Lesson or Topic.');
    let lessons, title;
    if (lessonId) {
      const lesson = await store.load(lessonId);
      if (!lesson) throw new Error('Saved Lesson no longer exists.');
      lessons = [lesson]; title = lesson.title || 'Saved Lesson';
    } else {
      const topic = (await topics.list()).find(t => t.id === topicId);
      if (!topic) throw new Error('Topic no longer exists.');
      title = topic.name;
      lessons = [];
      for (const meta of await store.list(Infinity)) if (meta.topicId === topicId) {
        const lesson = await store.load(meta.id); if (lesson) lessons.push(lesson);
      }
    }
    const entries = [], flags = [];
    for (const lesson of lessons) {
      const doubts = collectExportableDoubts(lesson);
      const lessonFlags = flagAdapter.read(lesson, new Set(doubts.map(d => d.id)));
      for (const flag of lessonFlags) {
        const doubt = doubts.find(d => d.id === flag.doubtId);
        flags.push({ ...flag, lessonId: lesson.id, lessonTitle: lesson.title,
          href: link(lesson.id, flag.doubtId, flag.turnId, doubt?.snapshotFile || flag.snapshotFile, flag.id) });
      }
      for (const doubt of doubts) for (const [index, turn] of (doubt.turns || []).entries()) {
        const turnId = turn.id || String(index);
        entries.push({ lessonId: lesson.id, lessonTitle: lesson.title, doubtId: doubt.id, turnId,
          label: labelOf(lesson, doubt), question: String(turn.q || ''),
          takeaway: String(turn.takeaway || parseTakeaway(turn.a).takeaway || ''),
          passage: doubt.anchor?.quote || '', snapshotFile: doubt.snapshotFile,
          flags: lessonFlags.filter(f => (f.reportedByDoubtId === doubt.id && (!f.reportedByTurnId || f.reportedByTurnId === turn.id)) || (f.doubtId === doubt.id && (!f.turnId || f.turnId === turn.id))),
          href: link(lesson.id, doubt.id, turnId, doubt.snapshotFile) });
      }
    }
    const revision = { title, scope: lessonId ? { lessonId } : { topicId }, entries, flags };
    return { ...revision, markdown: markdown(revision) };
  }
  async function write(scope) {
    const revision = await get(scope);
    if (!revision.entries.some(e => e.takeaway)) throw new Error('No saved Takeaways yet. Ask a Doubt first.');
    const written = await writeSummary({ title: revision.title, entries: revision.entries.map(({ question, takeaway, lessonTitle }) => ({ question, takeaway, lessonTitle })), flags: revision.flags });
    if (!String(written).trim()) throw new Error('The written summary was empty. Try again.');
    return { ...revision, written, markdown: revision.markdown + '\n## Written summary\n\n' + written.trim() + '\n' };
  }
  return { get, write };
}
function markdown(revision) {
  const lines = [`# ${escape(revision.title)} — Revision`, ''];
  for (const e of revision.entries) {
    lines.push(`## ${escape(e.lessonTitle)} · Doubt ${escape(e.label)}`, '', `**Question:** ${escape(e.question)}`, '',
      `**Takeaway:** ${escape(e.takeaway || 'No saved Takeaway yet.')}`, '', `[Back to passage](${e.href})`, '');
  }
  for (const f of revision.flags) {
    lines.push('### Tutor disagrees', '', ...(f.quote ? [`> ${escape(f.quote)}`, ''] : []), escape(f.explanation), '');
    if (f.evidence?.kind === 'source') lines.push(`> ${escape(f.evidence.quote)}`, '');
    if (f.evidence?.kind === 'contradiction') for (const quote of f.evidence.quotes || []) lines.push(`> ${escape(quote)}`, '');
    if (f.evidence?.kind === 'calculation') lines.push('**Worked calculation:**', '', ...String(f.evidence.code || '').split('\n').map(line => '    ' + line), '');
    for (const s of f.sources) { const url = safeUrl(typeof s === 'string' ? s : s.url); if (url) lines.push(`- [${escape(s.title || 'Evidence')}](${url.replace(/[()]/g, c => c === '(' ? '%28' : '%29')})`); }
    lines.push('', `[Back to passage](${f.href})`, '');
  }
  if (!revision.entries.length && !revision.flags.length) lines.push('No saved revision material yet.', '');
  return lines.join('\n');
}
