// Side-panel navigation, independent of answer rendering and Lesson setup fields.
(() => {
  function create({ send, getPayload, getTabId, labelOf }) {
    let paused = false, until = 0, lastLesson = null, known = new Set(), lastPageDoubt = null, pendingFocus = null;
    const quickbar = document.getElementById('quickbar');
    const resume = document.createElement('button'); resume.id = 'follow-page'; resume.type = 'button'; resume.className = 'btn-chip'; resume.textContent = 'Follow page'; resume.hidden = true;
    const list = document.createElement('select'); list.id = 'jump-doubts'; list.setAttribute('aria-label','Jump to Doubt');
    const end = document.createElement('button'); end.type = 'button'; end.className = 'btn-chip'; end.id = 'source-end'; end.textContent = 'End of Source';
    quickbar?.append(list, end, resume);
    const controls = {};
    for (const [key, text] of [['autoFold','Auto-fold on scroll'], ['newestFirst','Newest first'], ['clearSelectionOnType','Clear page selection when typing in the side panel']]) {
      const label = document.createElement('label'); label.className = 'setting-check';
      const input = document.createElement('input'); input.type = 'checkbox'; input.id = `setting-${key}`; controls[key] = input;
      const caption = document.createElement('span'); caption.textContent = text; label.append(input, caption);
      document.getElementById('settings-drawer')?.append(label);
      input.addEventListener('change', () => void send({ type:'panel.updateSettings', settings:{[key]:input.checked} }));
    }
    function records() {
      const payload = getPayload(), lesson = payload?.lesson;
      if (!lesson || document.getElementById('doubts-section')?.hidden) return [];
      return [...document.querySelectorAll('#doubts-section [data-reading-card]')].map((el) => ({ el, d:lesson.doubts.find((d) => d.id === el.dataset.doubtId), open:payload.openState?.[el.dataset.doubtId] !== false })).filter((r) => r.d);
    }
    function focus(id, follow = false) {
      if (follow && paused) return;
      let el = records().find((r) => r.d.id === id)?.el;
      while (el && !el.getClientRects().length) el = el.parentElement?.closest('[data-reading-card]');
      if (!el) return;
      until = performance.now() + 400;
      DSReading.place(el, .2); DSReading.pulse(el);
      list.value = id;
    }
    function fold(id, open, manual) {
      const payload = getPayload();
      if (manual && !open) pendingFocus = { id, manual:true };
      void send({ type:'panel.toggleOpen', tabId:getTabId(), lessonId:payload.lesson.id, doubtId:id, open });
    }
    function jump(id) {
      const payload = getPayload();
      let d = payload?.lesson?.doubts.find((item) => item.id === id);
      while (d) {
        if (payload.openState?.[d.id] === false) {
          pendingFocus = { id };
          void send({type:'panel.toggleOpen', tabId:getTabId(), lessonId:payload.lesson.id, doubtId:d.id, open:true});
        }
        d = payload.lesson.doubts.find((item) => item.id === d.parent);
      }
      focus(id); void send({ type:'panel.jumpDoubt', tabId:getTabId(), doubtId:id });
    }
    const reader = DSReading.install({ records, getPayload, fold, jump,
      cancel:() => void send({ type:'panel.draftCancel', tabId:getTabId(), draftId:getPayload()?.draft?.id }),
    });
    function pause() { paused = true; resume.hidden = false; }
    for (const event of ['wheel','touchstart']) document.addEventListener(event, (e) => { if (e.isTrusted) pause(); }, { passive:true });
    document.addEventListener('pointerdown', (e) => { if (e.isTrusted && (e.target === document.documentElement || e.target === document.body)) pause(); });
    document.addEventListener('keydown', (e) => { if (e.isTrusted && ['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(e.key) && !e.target.closest('input,textarea,select')) pause(); }, true);
    document.addEventListener('scroll', () => { if (performance.now() > until) pause(); }, { passive:true });
    resume.onclick = () => { paused = false; resume.hidden = true; if (lastPageDoubt) focus(lastPageDoubt); };
    list.onchange = () => { if (list.value) jump(list.value); };
    end.onclick = () => void send({ type:'panel.sourceEnd', tabId:getTabId() });
    document.addEventListener('beforeinput', (e) => {
      if (e.isTrusted && e.target.matches('textarea,input:not([type="checkbox"])') && getPayload()?.settings?.clearSelectionOnType !== false) void send({ type:'panel.clearSelection', tabId:getTabId() });
    }, true);
    function order(roots, payload) {
      const index = new Map((payload.readingOrder || []).map((id,i) => [id,i]));
      return [...roots].sort((a,b) => payload.settings?.newestFirst
        ? String(b.created || '').localeCompare(String(a.created || '')) || (b.seq || 0) - (a.seq || 0)
        : (index.get(a.id) ?? 1e9) - (index.get(b.id) ?? 1e9) || (a.seq || 0) - (b.seq || 0));
    }
    function sync() {
      until = performance.now() + 250;
      const payload = getPayload(), lesson = payload?.lesson;
      for (const [key,input] of Object.entries(controls)) input.checked = key === 'newestFirst' ? !!payload?.settings?.[key] : payload?.settings?.[key] !== false;
      if (lastLesson !== lesson?.id) { lastLesson = lesson?.id; known = new Set(); paused = false; resume.hidden = true; lastPageDoubt = null; }
      for (const el of document.querySelectorAll('#doubts-section .card[data-doubt-id],#doubts-section .nested-card[data-doubt-id]')) {
        const d = lesson?.doubts.find((d) => d.id === el.dataset.doubtId);
        if (d) DSReading.decorate(el, lesson, d, { open:payload.openState?.[d.id] !== false, fold });
      }
      const all = records();
      const newlyAsked = all.filter((r) => !known.has(r.d.id));
      const wasKnown = known.size;
      known = new Set(all.map((r) => r.d.id));
      list.replaceChildren(new Option('Jump to Doubt…',''));
      for (const r of all) list.add(new Option(`${'  '.repeat(Number(r.el.dataset.depth))}${r.d.kind === 'btw' ? 'btw' : `Doubt ${labelOf(lesson,r.d)}`} · ${r.d.title || r.d.turns?.[0]?.q || ''}`.slice(0,150), r.d.id));
      if (newlyAsked.length && (wasKnown || all.length === 1)) pendingFocus = { id:newlyAsked.at(-1).d.id };
      reader.track();
    }
    function onMessage(msg, rerender) {
      if (msg.tabId != null && msg.tabId !== getTabId()) return;
      if (msg.type === 'ds.readingPosition') {
        const payload = getPayload();
        if (payload?.lesson?.id !== msg.lessonId) return;
        if (Array.isArray(msg.order) && JSON.stringify(payload.readingOrder) !== JSON.stringify(msg.order)) { payload.readingOrder = msg.order; rerender(); }
        if (msg.doubtId) { lastPageDoubt = msg.doubtId; focus(msg.doubtId, true); }
      }
    }
    function afterRender() {
      if (!pendingFocus) return;
      const rec = records().find((r) => r.d.id === pendingFocus.id);
      if (!rec || (pendingFocus.manual && rec.open)) return;
      focus(rec.d.id);
      if (pendingFocus.manual) DSReading.pulse(rec.el.nextElementSibling);
      pendingFocus = null;
    }
    return { order, sync, focus, onMessage, afterRender };
  }
  globalThis.DSPanelNav = { create };
})();
