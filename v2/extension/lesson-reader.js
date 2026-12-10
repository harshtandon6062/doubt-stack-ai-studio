// One saved-Source component, shared by a full tab and the panel's Copy layout.
(() => {
  const text = (tag, value, className) => { const el = document.createElement(tag); el.textContent = value || ''; if (className) el.className = className; return el; };
  function button(label, action, data) { const el = text('button', label); el.type = 'button'; if (data) el.setAttribute(data, ''); el.onclick = action; return el; }
  const readerUrl = args => chrome.runtime.getURL('lesson-reader.html') + '?' + new URLSearchParams(Object.entries(args).filter(([, v]) => v != null));
  function eligible(lesson) {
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
  function flagView(flag, onDismiss, lesson) {
    const el = text('aside', '', 'reader-flag'); el.dataset.readerFlag = flag.id; el.tabIndex = -1;
    globalThis.DSFactCheck.renderClaims(el, { factChecks: [flag] }, lesson || { dismissedFlags: [] }, onDismiss || (() => {}));
    if (!onDismiss) el.querySelector('[data-dismiss-flag]')?.remove();
    return el;
  }

  function create({ root, send, onRevision = () => {} }) {
    root.classList.add('lesson-reader');
    let lesson = null, sourceText = '', snapshotFile = null, signature = '', loadSequence = 0;
    let source, cards = new Map(), composer = null;
    const folds = new Map(), inputs = new Map(), submitting = new Set();
    const status = text('p', '', 'reader-status'); status.setAttribute('role', 'status');
    function remember() {
      for (const [id, card] of cards) {
        folds.set(id, card.open);
        const input = card.querySelector(':scope > .reader-followup textarea');
        if (input) inputs.set(id, { value: input.value, start: input.selectionStart, end: input.selectionEnd, focused: input === document.activeElement });
      }
    }
    function form(action, key, placeholder) {
      const el = document.createElement('form'); el.className = 'reader-followup'; el.dataset.readerQuestionKey = key;
      const input = document.createElement('textarea'); input.placeholder = placeholder; input.setAttribute('aria-label', placeholder); input.required = true;
      if (inputs.has(key)) input.value = inputs.get(key).value;
      const submit = text('button', 'Send'); submit.type = 'submit';
      el.append(input, submit);
      el.onsubmit = async event => {
        event.preventDefault(); const question = input.value.trim(); if (!question || submitting.has(key)) return;
        const submittedLessonId = lesson.id; submitting.add(key);
        submit.disabled = true; status.textContent = '';
        try {
          const res = await send({ ...action, question, lessonId: lesson.id });
          if (!res?.ok) throw new Error(res?.error || 'Could not send the Doubt. Try again.');
          if (lesson.id === submittedLessonId) {
            const currentInput = [...root.querySelectorAll('[data-reader-question-key]')].find(form => form.dataset.readerQuestionKey === key)?.querySelector('textarea');
            if (currentInput?.value.trim() === question) currentInput.value = '';
            inputs.delete(key);
          }
          input.value = '';
          if (el === composer) { composer.remove(); composer = null; }
        } catch (e) { status.textContent = e.message; }
        finally { submitting.delete(key); submit.disabled = false; updateTurns(); }
      };
      return el;
    }
    function ask(anchor, parentId = null, placement = source) {
      composer?.remove();
      composer = form({ type: 'lessonReader.ask', anchor, parentId, snapshotFile }, '__new__', 'Ask about this passage');
      composer.dataset.readerComposer = '1';
      if (anchor.quote) composer.prepend(text('blockquote', anchor.quote));
      composer.append(button('Cancel', () => { composer?.remove(); composer = null; }));
      placement.append(composer); composer.querySelector('textarea').focus();
    }
    function place(scope, anchor, content, id) {
      if (anchor?.kind === 'whole-source' || anchor?.kind === 'whole-answer') { scope.append(content); return; }
      const range = anchor?.quote && globalThis.DSText.findAnchor(scope, anchor);
      if (range) {
        let block = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
        block = block.closest('p,li,pre,h1,h2,h3,h4,h5,h6,table') || scope;
        if (id) {
          const mark = text('mark'); mark.dataset.readerHighlight = id;
          try { range.surroundContents(mark); mark.onclick = event => { if (!event.altKey) focus(id); }; } catch {}
        }
        if (block !== scope) { block.after(content); return; }
      }
      const fallback = text('p', 'Passage from the saved copy: ' + (anchor?.paragraph || anchor?.quote || 'Whole Source'), 'reader-status');
      content.prepend(fallback); scope.append(content);
    }
    function render() {
      remember();
      // Preserve the active new-Doubt composer across answer/metadata updates.
      const previousComposer = composer; previousComposer?.remove();
      root.textContent = ''; cards = new Map();
      root.append(status);
      const toolbar = text('div', '', 'reader-toolbar');
      toolbar.append(button('Ask about whole Source', () => ask({ kind: 'whole-source', quote: lesson.source?.title || lesson.title }), 'data-reader-ask-source'),
        button('Revision summary', () => onRevision({ lessonId: lesson.id }), 'data-revision-lesson'));
      if (lesson.topicId) toolbar.append(button('Topic revision', () => onRevision({ topicId: lesson.topicId }), 'data-revision-topic'));
      if ((lesson.snapshots || []).length > 1) {
        const label = text('label', 'Source copy '), select = document.createElement('select'); select.setAttribute('aria-label', 'Source copy');
        for (const [index, snap] of lesson.snapshots.entries()) select.append(new Option(`${index + 1} · ${snap.capturedAt || snap.id}`, snap.file));
        select.value = snapshotFile;
        select.onchange = () => void load({ lessonId: lesson.id, snapshotFile: select.value });
        label.append(select); toolbar.append(label);
      }
      const origin = globalThis.DSHandOff?.originLink(lesson);
      if (origin) toolbar.append(origin);
      root.append(toolbar);
      source = text('article', '', 'reader-source'); source.dataset.readerSource = '1'; root.append(source);
      for (const paragraph of String(sourceText).split(/\n\s*\n/)) source.append(text('p', paragraph));
      if (!sourceText) source.append(text('p', 'No saved Source text. The saved Doubts remain available below.'));
      const doubts = eligible(lesson), ids = new Set(doubts.map(d => d.id));
      const flags = globalThis.DSLessonFlags.read(lesson, ids);
      const dismiss = async quoteHash => {
        const res = await send({ type: 'lessonReader.dismissFlag', lessonId: lesson.id, quoteHash });
        if (!res?.ok) status.textContent = res?.error || 'Could not dismiss the Flag. Try again.';
      };
      function card(doubt, path = new Set()) {
        if (path.has(doubt.id)) return text('p', 'This saved Doubt has an invalid parent link.');
        const nextPath = new Set(path); nextPath.add(doubt.id);
        const el = text('details', '', 'reader-doubt'); el.dataset.readerDoubt = doubt.id; el.open = folds.get(doubt.id) !== false; cards.set(doubt.id, el);
        el.append(text('summary', doubt.title || doubt.turns?.[0]?.q || `Doubt ${doubt.seq || doubt.id}`));
        if (doubt.anchor?.quote) el.append(text('blockquote', doubt.anchor.quote));
        const answers = text('div', '', 'reader-turns'); el.append(answers);
        for (const [index, turn] of (doubt.turns || []).entries()) {
          const section = text('section'); section.dataset.readerTurn = turn.id || String(index); section.tabIndex = -1;
          section.append(text('p', turn.q, 'reader-question'));
          const answer = text('div', '', 'reader-answer'); answer.dataset.dsAnswer = '1'; answer.dataset.doubtId = doubt.id; answer.dataset.turnId = turn.id || String(index);
          globalThis.DSAnswer.render(answer, globalThis.DSFactCheck.cleanText(turn.a), { final: !['pending', 'streaming'].includes(turn.st) });
          section.append(answer, text('p', turn.takeaway ? `Takeaway: ${turn.takeaway}` : '', 'reader-takeaway'), text('p', turn.err || '', 'reader-turn-status'));
          answers.append(section);
        }
        for (const child of doubts.filter(d => d.parent === doubt.id)) place(answers, child.anchor, card(child, nextPath), child.id);
        for (const flag of flags.filter(f => f.doubtId === doubt.id)) place(answers, flag.anchor || { quote: flag.quote, turnId: flag.turnId }, flagView(flag, dismiss, lesson), 'flag-' + flag.id);
        globalThis.DSHandOff?.renderDoubt(el, lesson, doubt);
        const followup = form({ type: 'lessonReader.followup', doubtId: doubt.id }, doubt.id, 'Ask a follow-up'); el.append(followup);
        const stop = button('Stop answer', () => void send({ type: 'lessonReader.stop', lessonId: lesson.id, doubtId: doubt.id })); stop.dataset.readerStop = '1'; el.append(stop);
        return el;
      }
      for (const doubt of doubts.filter(d => !d.parent && (d.snapshotFile || lesson.snapshots?.[0]?.file || null) === snapshotFile)) place(source, doubt.anchor, card(doubt), doubt.id);
      for (const flag of flags.filter(f => !f.doubtId && (!f.snapshotFile || f.snapshotFile === snapshotFile))) {
        place(source, flag.anchor || { quote: flag.quote }, flagView(flag, dismiss, lesson), 'flag-' + flag.id);
      }
      if (previousComposer) { source.append(previousComposer); composer = previousComposer; }
      source.addEventListener('click', event => {
        if (!event.isTrusted || !event.altKey || event.target.closest('button,textarea,summary,a,form')) return;
        const hit = globalThis.DSText.anchorAtPoint(event.clientX, event.clientY);
        if (!hit) return;
        event.preventDefault(); event.stopPropagation();
        const parent = event.target.closest('[data-reader-doubt]');
        ask(hit.anchor, parent?.dataset.readerDoubt || null, parent || source);
      });
      updateTurns();
      for (const [id, state] of inputs) if (state.focused) {
        const input = cards.get(id)?.querySelector(':scope > .reader-followup textarea');
        if (input) { input.focus({ preventScroll: true }); input.setSelectionRange(state.start, state.end); }
      }
    }
    function updateTurns() {
      for (const [id, el] of cards) {
        const doubt = lesson.doubts.find(d => d.id === id);
        for (const [index, turn] of (doubt.turns || []).entries()) {
          const section = [...el.querySelectorAll(':scope > .reader-turns > section')].find(s => s.dataset.readerTurn === (turn.id || String(index)));
          if (!section) continue;
          globalThis.DSAnswer.render(section.querySelector(':scope > .reader-answer'), globalThis.DSFactCheck.cleanText(turn.a), { final: !['pending', 'streaming'].includes(turn.st) });
          section.querySelector(':scope > .reader-takeaway').textContent = turn.takeaway ? 'Takeaway: ' + turn.takeaway : '';
          section.querySelector(':scope > .reader-turn-status').textContent = turn.err || (['pending', 'streaming'].includes(turn.st) ? 'Tutor is answering…' : '');
        }
        const busy = (doubt.turns || []).some(t => ['pending', 'streaming'].includes(t.st));
        el.querySelector(':scope > [data-reader-stop]').hidden = !busy;
        el.querySelector(':scope > .reader-followup button[type="submit"]').disabled = busy || submitting.has(id);
      }
    }
    function updateLesson(next) {
      if (!lesson || next.id !== lesson.id) return;
      lesson = next;
      const nextSignature = JSON.stringify([lesson.id, snapshotFile, eligible(lesson).map(d => [d.id, d.parent, d.snapshotFile, d.title, d.turns?.map(t => [t.id, t.q]), d.turns?.map(t => t.factChecks)]), lesson.dismissedFlags, lesson.watchScans, lesson.topicId]);
      if (nextSignature !== signature) { signature = nextSignature; render(); } else updateTurns();
    }
    async function load(args) {
      const seq = ++loadSequence;
      status.textContent = 'Opening saved Lesson…';
      const res = await send({ type: 'lessonReader.open', ...args });
      if (seq !== loadSequence) return;
      if (!res?.ok) { root.replaceChildren(status); status.textContent = res?.error || 'Could not open the saved Lesson. Try again.'; return; }
      const changed = lesson?.id !== res.lesson.id;
      if (changed) { inputs.clear(); folds.clear(); composer = null; }
      lesson = res.lesson; sourceText = res.sourceText; snapshotFile = res.snapshotFile || lesson.snapshots?.[0]?.file || null;
      signature = ''; status.textContent = '';
      updateLesson(lesson);
      if (args.doubtId) focus(args.doubtId, args.turnId);
      if (args.flagId) {
        const flag = [...root.querySelectorAll('[data-reader-flag]')].find(el => el.dataset.readerFlag === args.flagId);
        if (flag) { for (let el = flag; el && el !== root; el = el.parentElement) if (el.tagName === 'DETAILS') el.open = true; flag.focus(); flag.scrollIntoView({ block: 'center' }); }
      }
      return res;
    }
    function focus(doubtId, turnId) {
      const card = cards.get(doubtId); if (!card) return;
      for (let el = card; el && el !== root; el = el.parentElement) if (el.tagName === 'DETAILS') el.open = true;
      const target = turnId ? [...card.querySelectorAll('[data-reader-turn]')].find(el => el.dataset.readerTurn === turnId) || card : card;
      target.tabIndex = -1; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'center' });
    }
    document.addEventListener('keydown', event => {
      if (root.hidden || !event.isTrusted || !event.altKey || !event.shiftKey || event.code !== 'KeyD') return;
      const selection = getSelection(); if (!selection?.rangeCount || !root.contains(selection.anchorNode)) return;
      const hit = globalThis.DSText.anchorFromSelection(selection);
      if (hit) { event.preventDefault(); const parent = selection.anchorNode.parentElement.closest('[data-reader-doubt]'); ask(hit.anchor, parent?.dataset.readerDoubt || null, parent || source); }
    });
    return { load, updateLesson, focus, getLesson: () => lesson };
  }
  function revisionView({ root, send }) {
    root.classList.add('revision-view');
    let current = null, sequence = 0;
    const error = text('p'); error.setAttribute('role', 'status');
    async function show(scope, write = false) {
      const seq = ++sequence;
      if (!write) { root.hidden = false; root.replaceChildren(text('p', 'Opening revision…')); }
      const res = await send({ type: write ? 'lessonReader.writeSummary' : 'lessonReader.revision', ...scope });
      if (seq !== sequence) return;
      if (!res?.ok) { error.textContent = res?.error || 'Could not create the summary. Try again.'; root.append(error); return; }
      current = res; error.textContent = ''; root.hidden = false; root.replaceChildren(text('h2', res.title));
      const controls = text('div', '', 'reader-toolbar');
      controls.append(button('Close revision', () => { ++sequence; root.hidden = true; }), button('Write me a summary', async event => {
        event.target.disabled = true; error.textContent = 'Writing summary…';
        await show(scope, true); event.target.disabled = false;
      }, 'data-write-summary'), button('Export Markdown', () => void download(), 'data-export-revision'));
      root.append(controls, error);
      for (const e of res.entries) {
        const row = text('article', '', 'revision-entry'); row.dataset.revisionEntry = '1';
        row.append(text('h3', `${e.lessonTitle} · Doubt ${e.label}`), text('p', e.question), text('p', e.takeaway || 'No saved Takeaway yet.'));
        const a = text('a', 'Back to passage'); a.href = chrome.runtime.getURL(e.href); a.target = '_blank'; a.rel = 'noopener'; row.append(a); root.append(row);
      }
      for (const flag of res.flags || []) { const view = flagView(flag); const a = text('a', 'Back to passage'); a.href = chrome.runtime.getURL(flag.href); a.target = '_blank'; view.append(a); root.append(view); }
      if (!res.entries.length && !res.flags?.length) root.append(text('p', 'No saved revision material yet.'));
      if (res.written) { const written = text('div'); written.dataset.writtenSummary = '1'; globalThis.DSAnswer.render(written, res.written, { final: true }); root.append(written); }
      root.scrollIntoView({ block: 'start' });
    }
    async function download() {
      if (!current) return;
      const markdown = current.markdown.replace(/\]\((lesson-reader\.html\?[^)]+)\)/g, (_, href) => `](${chrome.runtime.getURL(href)})`);
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
      const filename = (String(current.title).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 90) || 'Lesson') + '-revision.md';
      try { await chrome.downloads.download({ url, filename, saveAs: true }); }
      catch (e) { error.textContent = 'Could not save Markdown. ' + e.message; }
      finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
    }
    return { show };
  }
  globalThis.DSLessonReader = { create, revisionView, readerUrl };
})();
