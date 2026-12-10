// The panel owns settings/approvals; the same saved reader supplies only Copy content.
(() => {
  globalThis.DSPanelLessonReader = { install({ send, getPayload }) {
    const copyRoot = document.getElementById('copy-lesson-view');
    const revision = globalThis.DSLessonReader.revisionView({ root: document.getElementById('revision-view'), send });
    const reader = globalThis.DSLessonReader.create({ root: copyRoot, send, onRevision: scope => void revision.show(scope) });
    let lessonId = null, loadingId = null;
    const open = document.getElementById('lesson-tab-open');
    const revise = document.getElementById('lesson-revision-open');
    open.onclick = () => {
      const lesson = getPayload()?.lesson;
      if (lesson) void chrome.tabs.create({ url: globalThis.DSLessonReader.readerUrl({ lessonId: lesson.id }) });
    };
    revise.onclick = () => { const lesson = getPayload()?.lesson; if (lesson) void revision.show({ lessonId: lesson.id }); };
    function update(payload) {
      open.hidden = revise.hidden = !payload?.lesson;
      const copy = payload?.settings?.panelLayout === 'copy' && !!payload?.lesson;
      copyRoot.hidden = !copy;
      document.getElementById('doubts-section').hidden = copy;
      if (!copy) return;
      document.getElementById('empty-section').hidden = true;
      if (payload.lesson.id !== lessonId && payload.lesson.id !== loadingId) {
        const id = loadingId = payload.lesson.id;
        void reader.load({ lessonId: id }).then(res => {
          if (res && loadingId === id) { lessonId = id; loadingId = null; }
        });
      } else reader.updateLesson(payload.lesson);
    }
    chrome.runtime.onMessage.addListener(msg => {
      if (msg.type === 'ds.savedLessonState') reader.updateLesson(msg.lesson);
      if (msg.type === 'ds.textDelta') {
        const lesson = reader.getLesson(); if (lesson?.id !== msg.lessonId) return;
        const turn = lesson.doubts?.find(d => d.id === msg.doubtId)?.turns?.find(t => t.id === msg.turnId);
        if (turn) { turn.a = msg.text; reader.updateLesson(lesson); }
      }
    });
    return { update };
  } };
})();
