// Compatibility boundary for pre-Flag Lessons and ticket 13's Turn.factChecks.
// Used by the reader and helper revision projection; absent Flags are ordinary.
(() => {
  function read(lesson, eligibleIds = null) {
    const result = [], seen = new Set();
    const dismissed = new Set((lesson.dismissedFlags || []).map(f => f.quoteHash));
    function add(flags, owner = null, turnId = null, structured = false) {
      for (const flag of Array.isArray(flags) ? flags : []) {
        if (!flag || flag.dismissed || flag.dismissedAt || ['dismissed', 'deleted'].includes(flag.status)) continue;
        if (structured && flag.verdict !== 'Tutor disagrees') continue;
        if (dismissed.has(flag.quoteHash)) continue;
        const doubtId = structured ? flag.target?.doubtId || null : flag.doubtId || owner?.id || null;
        if (doubtId && eligibleIds && !eligibleIds.has(doubtId)) continue;
        const key = flag.quoteHash || flag.id || JSON.stringify([doubtId, turnId, flag.quote, flag.explanation]);
        if (seen.has(key)) continue;
        seen.add(key);
        const target = (lesson.doubts || []).find(d => d.id === doubtId);
        result.push({ ...flag, id: flag.id || flag.quoteHash || `flag-${result.length + 1}`, doubtId,
          turnId: structured ? flag.target?.turnId || null : flag.turnId || turnId,
          reportedByDoubtId: owner?.id || null, reportedByTurnId: turnId,
          snapshotFile: flag.snapshotFile || target?.snapshotFile || owner?.snapshotFile || null,
          quote: flag.quote || flag.anchor?.quote || '',
          explanation: flag.explanation || flag.right || flag.reason || flag.message || '',
          sources: Array.isArray(flag.sources) ? flag.sources : flag.evidence?.kind === 'source' ? [{ url: flag.evidence.url, title: 'Cited source' }] : [] });
      }
    }
    add(lesson.flags);
    for (const doubt of lesson.doubts || []) {
      if (eligibleIds && !eligibleIds.has(doubt.id)) continue;
      add(doubt.flags, doubt);
      for (const turn of doubt.turns || []) { add(turn.flags, doubt, turn.id); add(turn.factChecks, doubt, turn.id, true); }
    }
    return result;
  }
  globalThis.DSLessonFlags = { read };
  if (typeof module !== 'undefined') module.exports = { read };
})();
