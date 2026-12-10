// Project ticket 13's persisted factChecks into revision/reader locations. No model
// or truth judgment here. Keep reporter and target distinct for Source verdicts.
(() => {
  function read(lesson, eligibleIds) {
    const flags = new Map();
    const dismissed = new Set((lesson.dismissedFlags || []).map(f => f.quoteHash));
    for (const doubt of lesson.doubts || []) {
      if (!eligibleIds.has(doubt.id)) continue;
      for (const turn of doubt.turns || []) for (const flag of turn.factChecks || []) {
        if (flag.verdict !== 'Tutor disagrees' || dismissed.has(flag.quoteHash)) continue;
        const doubtId = flag.target?.doubtId || null, turnId = flag.target?.turnId || null;
        if (doubtId && !eligibleIds.has(doubtId)) continue;
        const target = (lesson.doubts || []).find(d => d.id === doubtId);
        flags.set(flag.quoteHash, { ...flag, id: flag.quoteHash, doubtId, turnId,
          reportedByDoubtId: doubt.id, reportedByTurnId: turn.id,
          snapshotFile: target?.snapshotFile || doubt.snapshotFile || lesson.snapshots?.[0]?.file || null,
          explanation: flag.right || '',
          sources: flag.evidence?.kind === 'source' ? [{ url: flag.evidence.url, title: 'Cited source' }] : [] });
      }
    }
    for (const scan of lesson.watchScans || []) for (const flag of scan.factChecks || []) {
      if (flag.verdict !== 'Tutor disagrees' || dismissed.has(flag.quoteHash)) continue;
      const doubtId = flag.target?.doubtId || null, turnId = flag.target?.turnId || null;
      if (doubtId && !eligibleIds.has(doubtId)) continue;
      const target = (lesson.doubts || []).find(d => d.id === doubtId);
      flags.set(flag.quoteHash, { ...flag, id: flag.quoteHash, doubtId, turnId,
        reportedByDoubtId: null, reportedByTurnId: null,
        snapshotFile: target?.snapshotFile || lesson.snapshots?.find(s => s.id === scan.snapshotId)?.file || null,
        explanation: flag.right || '',
        sources: flag.evidence?.kind === 'source' ? [{ url: flag.evidence.url, title: 'Cited source' }] : [] });
    }
    return [...flags.values()];
  }
  globalThis.DSLessonFlags = { read };
  if (typeof module !== 'undefined') module.exports = { read };
})();
