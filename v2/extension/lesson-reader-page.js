(() => {
  const args = Object.fromEntries(new URLSearchParams(location.search));
  const status = document.getElementById('reader-status');
  const send = msg => chrome.runtime.sendMessage(msg).catch(e => ({ ok: false, error: e.message }));
  const revision = globalThis.DSLessonReader.revisionView({ root: document.getElementById('revision-view'), send });
  const reader = globalThis.DSLessonReader.create({ root: document.getElementById('lesson-reader'), send, onRevision: scope => void revision.show(scope) });
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'ds.savedLessonState') reader.updateLesson(msg.lesson);
    if (msg.type === 'ds.textDelta') {
      const lesson = reader.getLesson(); if (lesson?.id !== msg.lessonId) return;
      const turn = lesson.doubts?.find(d => d.id === msg.doubtId)?.turns?.find(t => t.id === msg.turnId);
      if (turn) { turn.a = msg.text; reader.updateLesson(lesson); }
    }
  });
  if (args.topicId) {
    document.getElementById('reader-title').textContent = 'Topic revision';
    void revision.show({ topicId: args.topicId });
  } else if (args.lessonId) {
    void reader.load({ lessonId: args.lessonId, doubtId: args.doubtId, turnId: args.turnId, snapshotFile: args.snapshotFile, flagId: args.flagId }).then(res => {
      if (!res) return;
      document.getElementById('reader-title').textContent = res.lesson.title || 'Saved Lesson';
      document.title = (res.lesson.title || 'Saved Lesson') + ' · Doubt Stack';
      if (args.view === 'revision') void revision.show({ lessonId: args.lessonId });
    });
  } else status.textContent = 'Open a saved Lesson from the Doubt Stack panel.';
})();
