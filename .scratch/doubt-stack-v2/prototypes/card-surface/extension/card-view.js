// PROTOTYPE 22. Identical renderer and controls for Shadow DOM and extension frame.
// Reuses ticket 13's card tree; these extra controls expose the experiment's state.
globalThis.DSCardView = {
  create(root, send) {
    const R = globalThis.DSTree, doc = root.ownerDocument;
    const style = doc.createElement('style');
    style.textContent = R.CSS + `
      .probe { padding:10px; background:var(--soft); border:1px solid var(--rule); font:12px/1.5 system-ui; }
      .probe p { margin:4px 0; } .probe button { margin:3px; } .probe code { overflow-wrap:anywhere; }
      .ds { display:flow-root; } .ds-slot { margin-bottom:0; } .probe-result { font-weight:600; }
    `;
    // Constructed sheets also work under the host's style-src restrictions.
    if (root instanceof ShadowRoot) {
      const sheet = new CSSStyleSheet(); sheet.replaceSync(style.textContent);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    } else root.append(style);
    const wrap = doc.createElement('div'); wrap.className = 'ds'; root.append(wrap);
    let state, lastKeep = {values: [], focus: null}, lastEditorFocus = null, rendering = false;
    const snapshot = () => {
      const k = R.saveInputs(root);
      return {values: [...k.values], focus: k.focus};
    };
    const emitAction = (action, payload = {}) => {
      const keep = snapshot();
      // Clicking the probe's Remove button moves focus out of the textarea before
      // click runs. Preserve the last editor's caret for this explicit recovery test.
      if (action === 'remove' && !keep.focus && lastEditorFocus) keep.focus = {...lastEditorFocus};
      send({type: 'action', action, payload, keep});
    };
    // Trusted inputs are required on BOTH surfaces. This demonstrates the remaining read gap.
    for (const type of ['click', 'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'cut', 'submit', 'pointerdown', 'mousedown', 'change']) {
      root.addEventListener(type, e => { if (!e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    }
    for (const type of ['input', 'keyup', 'select', 'focusin']) root.addEventListener(type, () => {
      if (!rendering) {
        lastKeep = snapshot();
        if (lastKeep.focus) lastEditorFocus = {...lastKeep.focus};
        send({type: 'inputs', keep: lastKeep});
      }
    });
    root.addEventListener('focusout', () => setTimeout(() => {
      const active = root instanceof ShadowRoot ? root.activeElement : doc.activeElement;
      if (!active || !wrap.contains(active)) { lastKeep.focus = null; send({type: 'inputs', keep: lastKeep}); }
    }, 0));
    root.addEventListener('click', e => {
      if (!e.altKey) return;
      const block = e.composedPath().find(n => n.dataset?.bi !== undefined && n.closest('.ds-a'));
      if (!block) return;
      const answer = block.closest('.ds-a');
      let cp;
      try { cp = doc.caretPositionFromPoint(e.clientX, e.clientY, {shadowRoots: root instanceof ShadowRoot ? [root] : []}); } catch {}
      const anchor = R.anchorInBlock(doc, block, cp?.offsetNode, cp?.offset || 0);
      if (anchor) { e.preventDefault(); emitAction('nested', {parent: answer.dataset.id, turn: +answer.dataset.turn, block: +block.dataset.bi, anchor}); }
    }, true);
    root.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!state?.draft) emitAction('escape'); // draft Esc is handled by the shared renderer
    });
    // The Shadow DOM comparison needs propagation barriers; iframe events stay in its document.
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'paste', 'copy', 'cut', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'focusin', 'focusout', 'contextmenu']) root.addEventListener(type, e => e.stopPropagation());
    function paint(next, restored) {
      rendering = true;
      const keep = restored || snapshot();
      state = next; lastKeep = keep;
      wrap.className = 'ds' + (state.dark ? ' dark' : ''); wrap.textContent = '';
      const h = (tag, attrs, ...kids) => R.h(doc, tag, attrs, ...kids);
      const button = (label, action, payload) => h('button', {type: 'button', text: label, onclick: () => emitAction(action, payload)});
      const probe = h('section', {class: 'probe', 'aria-label': 'Card surface experiment'},
        h('strong', {text: `Ticket 22 · ${state.surface === 'frame' ? 'Extension frame' : 'Shadow DOM'} · canned answers`}),
        h('p', {text: 'Same card, two surfaces. Compare typing, Tab, Esc and copying. Nothing is sent to a tutor.'}),
        button('Use extension frame', 'surface', {surface: 'frame'}), button('Use Shadow DOM', 'surface', {surface: 'shadow'}),
        button('Stream long answer', 'long'), button('Remove and put back', 'remove'), button('Show mock approval', 'approval'), button('Close experiment', 'close'),
        h('p', {text: `Frame loads ${state.stats.loads} · resizes ${state.stats.resizes} · page removals ${state.stats.removals} · focus restores ${state.stats.focusRestores} · reconnects ${state.stats.reconnects || 0}`}),
        h('p', {text: `Last resize: ${state.stats.height || 0}px · reading-position drift: ${state.stats.drift || 0}px · ${state.stats.note || 'Ready'}`})
      );
      wrap.append(probe);
      const ctx = {doc, L: state.L, draft: state.draft, values: new Map(keep.values), children: 'inline', showQuote: true,
        isOpen: id => state.open.includes(id), tabOf: key => state.tabs[key], act: emitAction};
      const items = R.rootsOf(state.L).map(doubt => ({doubt}));
      if (state.draft && !state.draft.parent) items.push({draft: true});
      wrap.append(R.renderSlot(ctx, items, 'probe'));
      if (state.approval) wrap.append(h('section', {class: 'probe', 'aria-label': 'Mock approval'},
        h('p', {text: 'MOCK ONLY: allow the tutor to read a saved Lesson? No tool will run.'}),
        button('Allow', 'decision', {decision: 'Allow'}), button('Deny', 'decision', {decision: 'Deny'}),
        h('p', {class: 'probe-result', text: `Decision: ${state.decision || 'waiting'}`})));
      R.restoreInputs(root, {values: new Map(keep.values), focus: keep.focus});
      if (keep.focus) lastEditorFocus = {...keep.focus};
      else if (lastEditorFocus && ![...root.querySelectorAll('textarea[data-key]')].some(el => el.dataset.key === lastEditorFocus.key)) lastEditorFocus = null;
      rendering = false;
    }
    return {wrap, paint, snapshot, text(msg) {
      const d = R.byId(state.L, msg.id);
      if (d?.turns[msg.turn]) d.turns[msg.turn].a = msg.text;
      const answer = root.querySelector(`.ds-a[data-id="${msg.id}"][data-turn="${msg.turn}"]`);
      if (answer) R.renderMarkdown(doc, answer, msg.text);
    }, focus() {
      const box = root.querySelector('textarea[data-key="draft"]') || root.querySelector('textarea');
      box?.focus({preventScroll: true});
    }};
  }
};
