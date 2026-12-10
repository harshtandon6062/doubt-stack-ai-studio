// Topic/setup/archive UI stays outside answer rendering. Ticket 13 can add its
// Fact-check field to #lesson-setup-fields on the same compact setup card.
(() => {
  globalThis.DSPanelTopics = { install({ send, getPayload, getTabId, renderMarkdownInto }) {
    const $ = id => document.getElementById(id);
    let topics = [], signature = '', setupSignature = '', searchSequence = 0, searchTimer;
    let savedLesson = null, recentRefresh = () => {};
    const status = $('topic-status');
    const text = (tag, value, className) => {
      const el = document.createElement(tag); el.textContent = value;
      if (className) el.className = className;
      return el;
    };
    function button(label, action) {
      const el = text('button', label, 'btn-chip'); el.type = 'button';
      el.onclick = action; return el;
    }
    function options(select, value, filter = false) {
      select.textContent = '';
      if (filter) select.append(new Option('All Topics', 'all'));
      select.append(new Option('No Topic', filter ? 'none' : ''));
      for (const topic of topics) select.append(new Option(topic.name, topic.id));
      select.value = value ?? (filter ? 'all' : '');
      if (select.selectedIndex < 0) select.value = filter ? 'all' : '';
    }
    async function request(msg) {
      const res = await send(msg);
      if (!res?.ok) { status.textContent = res?.error || 'Could not update Topics. Try again.'; return null; }
      status.textContent = '';
      return res;
    }
    async function mutate(action, data) {
      const res = await request({ type: 'panel.topics', action, ...data });
      if (res) { setTopics(res.topics || []); recentRefresh(); }
      return res;
    }
    async function choose(topicId) {
      const payload = getPayload(), setup = payload?.lessonSetup;
      if (!setup) return;
      await request({ type: 'panel.chooseTopic', tabId: getTabId(), setupId: setup.id, topicId: topicId || null });
    }
    $('setup-topic').onchange = event => void choose(event.target.value);
    $('lesson-setup-skip').onclick = () => {
      const setup = getPayload()?.lessonSetup;
      if (setup) void request({ type: 'panel.skipLessonSetup', tabId: getTabId(), setupId: setup.id });
    };
    $('setup-topic-create').onsubmit = async event => {
      event.preventDefault();
      const input = $('setup-topic-name');
      const res = await mutate('create', { name: input.value });
      if (res) { input.value = ''; await choose(res.topic.id); }
    };
    $('topic-create-form').onsubmit = async event => {
      event.preventDefault();
      const input = $('topic-create-name');
      if (await mutate('create', { name: input.value })) input.value = '';
    };
    $('lesson-topic').onchange = event => {
      const lesson = getPayload()?.lesson;
      if (lesson) void mutate('assign', { lessonId: lesson.id, topicId: event.target.value || null });
    };
    $('new-lesson-on-source').onclick = () => {
      const lesson = getPayload()?.lesson;
      if (lesson) void request({ type: 'panel.newLessonOnSource', tabId: getTabId(), fromLessonId: lesson.id });
    };
    function setTopics(next) {
      topics = next;
      const nextSignature = JSON.stringify(topics);
      if (nextSignature === signature) return;
      signature = nextSignature;
      options($('setup-topic'), getPayload()?.lessonSetup?.topicId);
      options($('lesson-topic'), getPayload()?.lesson?.topicId);
      options($('archive-topic-filter'), $('archive-topic-filter').value, true);
      if ($('saved-lesson-topic')) options($('saved-lesson-topic'), savedLesson?.topicId);
      const list = $('topic-management-list'); list.textContent = '';
      for (const [index, topic] of topics.entries()) {
        const row = document.createElement('form'); row.className = 'topic-manage-row';
        const name = document.createElement('input'); name.value = topic.name; name.maxLength = 100;
        name.setAttribute('aria-label', `Rename ${topic.name}`);
        const save = text('button', 'Rename', 'btn-chip'); save.type = 'submit';
        row.onsubmit = event => { event.preventDefault(); void mutate('rename', { id: topic.id, name: name.value }); };
        const move = direction => {
          const ids = topics.map(t => t.id), to = index + direction;
          [ids[index], ids[to]] = [ids[to], ids[index]];
          void mutate('reorder', { ids });
        };
        const up = button('↑', () => move(-1)); up.disabled = index === 0; up.setAttribute('aria-label', `Move ${topic.name} up`);
        const down = button('↓', () => move(1)); down.disabled = index === topics.length - 1; down.setAttribute('aria-label', `Move ${topic.name} down`);
        row.append(name, save, up, down, button('Delete', () => void mutate('delete', { id: topic.id })));
        row.append(button('Revision', () => void chrome.tabs.create({ url: globalThis.DSLessonReader.readerUrl({ topicId: topic.id }) })));
        list.append(row);
      }
    }
    let switcherSignature = '';
    const sourceRow = document.createElement('label'); sourceRow.id = 'source-lessons-row';
    sourceRow.className = 'lesson-topic-row'; sourceRow.append(text('span', 'Lessons on this Source'));
    const sourceSelect = document.createElement('select'); sourceSelect.id = 'source-lessons'; sourceSelect.setAttribute('aria-label', 'Lessons on this Source');
    sourceSelect.onchange = () => void request({ type: 'panel.selectSourceLesson', tabId: getTabId(), lessonId: sourceSelect.value });
    sourceRow.append(sourceSelect); $('lesson-topic-row').before(sourceRow);
    function update(payload) {
      const entries = payload?.sourceLessons || [];
      sourceRow.hidden = entries.length < 2;
      const switchKey = JSON.stringify([entries, payload?.lesson?.id]);
      if (switchKey !== switcherSignature && document.activeElement !== sourceSelect) {
        switcherSignature = switchKey; sourceSelect.textContent = '';
        for (const lesson of entries) {
          const date = new Date(lesson.created || lesson.updated);
          const label = Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Saved Lesson';
          sourceSelect.append(new Option(`${label} · ${lesson.title}`, lesson.id));
        }
        sourceSelect.value = payload?.lesson?.id || '';
      }
      if (Array.isArray(payload?.topics)) setTopics(payload.topics);
      const setup = payload?.lessonSetup;
      const field = $('setup-topic-field'); field.hidden = !setup || setup.done || setup.visible === false;
      let factField = $('setup-fact-check-field');
      if (!factField) { factField = document.createElement('div'); factField.id = 'setup-fact-check-field'; $('lesson-setup-fields').append(factField); }
      factField.hidden = !setup || setup.visible === false || setup.factCheckDone;
      if (!factField.hidden && factField.dataset.setupId !== setup.id) {
        factField.textContent = ''; factField.dataset.setupId = setup.id;
        factField.append(DSFactCheck.levelPicker(setup.factCheckLevel, level => { void request({ type: 'panel.chooseSetupFactCheck', tabId: getTabId(), setupId: setup.id, level }); }));
      }
      $('lesson-setup-card').hidden = !Array.from($('lesson-setup-fields').children).some(el => !el.hidden);
      const nextSignature = JSON.stringify([setup?.id, setup?.topicId, setup?.done, setup?.pending]);
      if (nextSignature !== setupSignature) {
        setupSignature = nextSignature;
        options($('setup-topic'), setup?.topicId);
        $('setup-topic-hint').textContent = setup?.pending ? 'Matching a Topic… You can ask or skip now.' : 'You can change the Topic later.';
      }
      $('lesson-topic-row').hidden = !payload?.lesson;
      let lessonLevel = $('lesson-fact-check-field');
      if (!lessonLevel) { lessonLevel = document.createElement('span'); lessonLevel.id = 'lesson-fact-check-field'; $('lesson-topic-row').append(lessonLevel); }
      const levelKey = JSON.stringify([payload?.lesson?.id, payload?.lesson?.factCheckLevel]);
      if (payload?.lesson && lessonLevel.dataset.levelKey !== levelKey) {
        lessonLevel.dataset.levelKey = levelKey; lessonLevel.textContent = '';
        const lessonId = payload.lesson.id;
        lessonLevel.append(DSFactCheck.levelPicker(payload.lesson.factCheckLevel, level => { void request({ type: 'panel.setFactCheckLevel', lessonId, level }); }));
      }

      if (payload?.lesson && document.activeElement !== $('lesson-topic')) $('lesson-topic').value = payload.lesson.topicId || '';
    }
    async function search(offset = 0) {
      clearTimeout(searchTimer);
      const sequence = ++searchSequence, filter = $('archive-topic-filter').value;
      const res = await send({ type: 'panel.archiveSearch', query: $('archive-query').value,
        ...(filter === 'all' ? {} : { topicId: filter === 'none' ? null : filter }), offset });
      if (sequence !== searchSequence) return;
      const list = $('archive-results');
      if (!offset) list.textContent = '';
      list.querySelector('[data-search-more]')?.remove();
      if (!res?.ok) { $('archive-search-status').textContent = res?.error || 'Could not search saved Lessons. Try again.'; return; }
      $('archive-search-status').textContent = $('archive-query').value.trim() ? `${res.total} ${res.total === 1 ? 'match' : 'matches'}` : '';
      for (const result of res.results || []) {
        const item = button('', () => void openSaved(result));
        item.className = 'archive-result'; item.dataset.searchLessonId = result.lessonId;
        if (result.doubtId) item.dataset.searchDoubtId = result.doubtId;
        item.append(text('strong', result.title || 'Untitled Lesson'), text('span', result.kind, 'hint'), text('span', result.excerpt));
        list.append(item);
      }
      if (offset + res.results.length < res.total) {
        const more = button('More matches', () => void search(offset + res.results.length));
        more.dataset.searchMore = '1'; list.append(more);
      }
    }
    $('archive-search-form').onsubmit = event => { event.preventDefault(); void search(); };
    $('archive-query').oninput = () => { clearTimeout(searchTimer); ++searchSequence; searchTimer = setTimeout(() => void search(), 180); };
    $('archive-topic-filter').onchange = () => void search();
    function eligibleDoubts(lesson) {
      const byId = new Map((lesson.doubts || []).map(d => [d.id, d]));
      return (lesson.doubts || []).filter(d => {
        const seen = new Set();
        for (let cur = d; cur && !seen.has(cur.id); cur = byId.get(cur.parent)) {
          seen.add(cur.id);
          if (cur.status === 'held' || cur.status === 'deleted' || cur.kind === 'btw') return false;
        }
        return true;
      });
    }
    async function openSaved(result) {
      const res = await request({ type: 'panel.openSavedLesson', ...result });
      if (!res) return;
      savedLesson = res.lesson;
      const view = $('saved-lesson-view'); view.hidden = false; view.textContent = '';
      view.dataset.savedLessonId = savedLesson.id;
      const close = button('Close saved Lesson', () => { view.hidden = true; });
      const heading = text('h2', savedLesson.title || 'Saved Lesson');
      const topicLabel = text('label', 'Topic ');
      const picker = document.createElement('select'); picker.id = 'saved-lesson-topic'; options(picker, savedLesson.topicId);
      picker.onchange = async () => {
        const changed = await mutate('assign', { lessonId: savedLesson.id, topicId: picker.value || null });
        if (changed) savedLesson = changed.lesson;
      };
      const fullTab = button('Open Lesson tab', () => void chrome.tabs.create({ url: globalThis.DSLessonReader.readerUrl({ lessonId: savedLesson.id, doubtId: res.doubtId, turnId: res.turnId, snapshotFile: res.snapshotFile }) }));
      const revise = button('Revision summary', () => void chrome.tabs.create({ url: globalThis.DSLessonReader.readerUrl({ lessonId: savedLesson.id, view: 'revision' }) }));
      topicLabel.append(picker); view.append(close, heading, topicLabel, fullTab, revise);
      const source = document.createElement('details'); source.open = !res.doubtId;
      source.append(text('summary', 'Saved Source'), text('div', res.sourceText || 'No captured Source text.', 'saved-source-text'));
      view.append(source);
      let focus = heading;
      for (const doubt of eligibleDoubts(savedLesson)) {
        const card = document.createElement('article'); card.className = 'saved-doubt'; card.dataset.savedDoubtId = doubt.id;
        card.append(text('h3', doubt.title || `Doubt ${doubt.id}`));
        if (doubt.anchor?.quote) card.append(text('blockquote', doubt.anchor.quote));
        for (const [index, turn] of (doubt.turns || []).entries()) {
          const row = document.createElement('section'); row.dataset.savedTurnId = turn.id || String(index); row.tabIndex = -1;
          row.append(text('p', turn.q, 'saved-question'));
          const answer = document.createElement('div'); renderMarkdownInto(answer, turn.a, { final: !['pending', 'streaming'].includes(turn.st) }); row.append(answer);
          if (turn.takeaway && !String(turn.a).includes(turn.takeaway)) row.append(text('p', `Takeaway: ${turn.takeaway}`));
          card.append(row);
          if (doubt.id === res.doubtId && (!res.turnId || (turn.id || String(index)) === res.turnId)) focus = row;
        }
        view.append(card);
      }
      heading.tabIndex = -1;
      focus.focus({ preventScroll: true }); focus.scrollIntoView({ block: 'center' });
    }
    async function recent(container, lessons) {
      container.textContent = ''; container.hidden = !lessons.length;
      container.append(text('div', 'Recent Lessons', 'recent-title'));
      for (const lesson of lessons) {
        const row = document.createElement('div'); row.className = 'recent-lesson-row';
        const item = button(lesson.title || lesson.url || lesson.id, () => void openSaved({ lessonId: lesson.id })); item.className = 'recent-item';
        const picker = document.createElement('select'); picker.setAttribute('aria-label', `Topic for ${lesson.title || lesson.id}`); options(picker, lesson.topicId);
        picker.onchange = () => void mutate('assign', { lessonId: lesson.id, topicId: picker.value || null });
        row.append(item, picker); container.append(row);
      }
    }
    void mutate('list', {});
    return { update, recent, openSaved, setRecentRefresh: fn => { recentRefresh = fn; } };
  } };
})();
