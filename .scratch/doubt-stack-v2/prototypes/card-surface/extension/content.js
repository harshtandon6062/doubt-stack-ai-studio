// PROTOTYPE 22. Anchoring and placement from ticket 13; comparison state is in memory here,
// in Chrome's isolated world. Removing a frame destroys its document, not this model.
(() => {
  if (globalThis.__dsSurface || location.protocol === 'chrome-extension:') return;
  globalThis.__dsSurface = true;
  const T = DSText, R = DSTree, U = DSUnit;
  const cards = new Map();
  const HOST_CSS = `:host { all:initial !important; display:flow-root !important; position:relative !important; z-index:1 !important; max-width:100% !important; margin:8px 0 !important; }
    iframe { display:block; width:100%; border:0; height:220px; } .loading {font:13px/1.4 system-ui; padding:8px; background:#fff4c7; color:#302600;} [hidden] {display:none !important;}`;
  const EMPTY = () => ({values: [], focus: null});
  const ANSWER = 'A hash table maps a key to a bucket. A collision means two different keys reached the same bucket.\n\nThe table must still compare the actual keys; a matching hash alone is not enough.\n\n- Chaining keeps several entries in a bucket.\n- Open addressing searches for another slot.\n\n**Takeaway:** the hash narrows the search; the key comparison confirms the match.';

  function blockOf(range) {
    let block = range.startContainer.parentElement.closest('pre') || T.blockOf(range.startContainer);
    if (block.closest('.monaco-editor, .cm-editor, .CodeMirror, .ace_editor')) return null;
    // This experiment keeps ticket 13's table placement; it isn't redesigning anchoring.
    if (block.closest('td,th')) block = block.closest('table');
    return block;
  }
  function place(card) {
    const block = card.block;
    if (block.tagName === 'LI') block.insertBefore(card.host, [...block.children].find(el => /^(UL|OL)$/.test(el.tagName)) || null);
    else block.after(card.host);
  }
  function paint(card, resume = false) {
    card.state.dark = U.pageIsDark(card.block);
    if (card.state.surface === 'frame') {
      if (card.ready) card.port.postMessage({type: 'paint', state: card.state, keep: card.keep, resume});
    } else card.view.paint(card.state, card.keep);
  }
  function resize(card, height) {
    if (!Number.isFinite(height) || height < 1 || height > 100000 || !card.frame?.isConnected) return;
    if (Math.abs(card.frame.getBoundingClientRect().height - height) < 1) return;
    // Preserve a visible block below the growing card if the reader has passed the card.
    // Browser scroll anchoring can also act here; measure after layout so we don't apply it twice.
    const rect = card.host.getBoundingClientRect();
    const following = card.host.nextElementSibling;
    const top = following?.getBoundingClientRect().top;
    // Seeing the next paragraph at the bottom does not mean the reader has
    // left the answer. Only preserve content below the card once it reaches
    // the reading line; otherwise let the answer continue growing downwards.
    const readingLine = Math.max(60, innerHeight / 2);
    const reader = rect.bottom < readingLine && top >= 0 && top < innerHeight ? following
      : rect.bottom < 0 ? document.elementFromPoint(innerWidth / 2, readingLine) : null;
    const before = reader?.getBoundingClientRect().top;
    card.frame.style.height = `${height}px`;
    const after = reader?.getBoundingClientRect().top;
    // Compensate within this layout update. The host page may enable smooth
    // scrolling; animating each correction restarts the animation on every chunk.
    if (before !== undefined && after !== undefined && Math.abs(after - before) > 0.5) scrollBy({left: 0, top: after - before, behavior: 'instant'});
    card.state.stats.drift = reader ? Math.round(Math.abs(reader.getBoundingClientRect().top - before)) : 0;
    card.state.stats.height = height; card.state.stats.resizes++;
    if (card.reveal) { card.host.scrollIntoView({block: 'nearest'}); card.reveal = false; }
  }
  function mount(card) {
    card.frameToken = null;
    card.ready = false;
    card.view = null; card.frame = null;
    card.port?.disconnect(); card.port = null;
    card.root.replaceChildren();
    const sheet = new CSSStyleSheet(); sheet.replaceSync(HOST_CSS); card.root.adoptedStyleSheets = [sheet];
    if (card.state.surface === 'shadow') {
      card.view = DSCardView.create(card.root, msg => receive(card, msg));
      paint(card);
      if (card.wantFocus) { card.view.focus(); card.wantFocus = false; }
      return;
    }
    const token = card.frameToken = crypto.randomUUID();
    let hostConnected = false, documentLoaded = false;
    const notice = card.notice = document.createElement('div'); notice.className = 'loading';
    const noticeText = document.createElement('span');
    function loadingStatus(reason = 'Extension frame loading') {
      notice.hidden = false;
      noticeText.textContent = `${reason}. Host connected: ${hostConnected ? 'yes' : 'no'}; frame load event: ${documentLoaded ? 'yes' : 'no'}; card connected: ${card.ready ? 'yes' : 'no'}. Compare with `;
    }
    const button = document.createElement('button'); button.textContent = 'Shadow DOM';
    button.addEventListener('click', e => { if (e.isTrusted) { card.state.surface = 'shadow'; mount(card); } });
    notice.append(noticeText, button); card.root.append(notice);
    loadingStatus();
    let retries = 0, documentId = null;
    const current = () => card.frameToken === token && cards.has(card.id);
    function connectHost() {
      if (!current()) return;
      let port;
      try { port = chrome.runtime.connect({name: `host:${token}`}); }
      catch { loadingStatus('Extension unavailable; reload the extension and page'); return; }
      card.port = port;
      port.onMessage.addListener(msg => {
        if (!current() || card.port !== port) return;
        if (msg.type === 'host-connected') { hostConnected = true; if (!card.ready && !documentId) loadingStatus(); }
        else if (msg.type === 'ready') {
          const resume = !!documentId && documentId === msg.documentId;
          documentId = msg.documentId;
          retries = 0; card.ready = true;
          if (resume) card.state.stats.reconnects = (card.state.stats.reconnects || 0) + 1;
          else card.state.stats.loads++;
          card.state.stats.note = resume ? 'Runtime reconnected; editor retained' : 'Frame connected through extension runtime';
          card.notice.hidden = true; paint(card, resume);
          if (card.wantFocus || card.keep.focus) {
            if (card.wantFocus) port.postMessage({type: 'focus'});
            card.wantFocus = false; card.state.stats.focusRestores++;
          }
        } else if (msg.type === 'unloaded') {
          card.ready = false; card.state.stats.note = 'Frame document unloaded; waiting for reconnect';
          // Keep geometry unchanged during normal worker reconnects.
        } else receive(card, msg);
      });
      port.onDisconnect.addListener(() => {
        const reason = chrome.runtime.lastError?.message || 'Runtime port disconnected';
        if (!current() || card.port !== port) return;
        card.ready = false; card.port = null; hostConnected = false;
        if (++retries <= 3) setTimeout(connectHost, 100);
        else loadingStatus(reason + '; reload the extension and page');
      });
      setTimeout(() => {
        if (current() && card.port === port && card.host.isConnected && !card.ready) loadingStatus('Frame not connected after 5 seconds; reload the extension and page, then retry');
      }, 5000);
    }
    connectHost();
    const frame = card.frame = document.createElement('iframe');
    frame.title = 'Doubt Stack card surface prototype';
    frame.addEventListener('load', () => { documentLoaded = true; if (!card.ready) loadingStatus(); });
    frame.src = chrome.runtime.getURL('card.html') + '#' + token;
    card.root.append(frame);
  }
  function receive(card, msg) {
    if (msg.keep) card.keep = msg.keep;
    if (msg.type === 'height') return resize(card, msg.height);
    if (msg.type !== 'action') return;
    const s = card.state, p = msg.payload || {};
    const find = id => R.byId(s.L, id);
    switch (msg.action) {
      case 'surface': s.surface = p.surface; return mount(card);
      case 'remove': card.host.remove(); return; // the page's observer restores it
      case 'close': clearInterval(card.timer); cards.delete(card.id); card.port?.disconnect(); card.host.remove(); return;
      case 'approval': s.approval = true; s.decision = null; break;
      case 'decision': s.decision = p.decision; break; // mock, never executes a tool
      case 'mode': if (s.draft) s.draft.mode = p.mode; break;
      case 'cancel': s.draft = null; card.keep.values = card.keep.values.filter(([k]) => k !== 'draft'); card.keep.focus = null; card.host.focus({preventScroll: true}); break;
      case 'escape': {
        const d = s.L.doubts.filter(d => s.open.includes(d.id)).at(-1);
        if (d) s.open = s.open.filter(id => id !== d.id);
        card.keep.focus = null; card.host.focus({preventScroll: true}); break;
      }
      case 'nested': s.draft = {...p, mode: 'full'}; card.keep.values = []; card.keep.focus = {key: 'draft', s: 0, e: 0}; card.wantFocus = true; break;
      case 'another': s.draft = {parent: null, anchor: card.anchor, mode: 'full'}; card.keep.values = []; card.keep.focus = {key: 'draft', s: 0, e: 0}; break;
      case 'ask': case 'hold': {
        if (!s.draft) break;
        const parent = s.draft.parent || null;
        const d = {id: crypto.randomUUID(), parent, seq: s.L.doubts.filter(d => d.parent === parent).length + 1,
          anchor: s.draft.anchor, turn: s.draft.turn || 0, block: s.draft.block || 0, unit: 'u1', mode: p.mode,
          turns: [{q: p.q, a: ANSWER, st: 'done', mode: p.mode, canned: true}]};
        s.L.doubts.push(d); s.open.push(d.id); s.tabs[R.groupKey(d)] = d.id;
        s.draft = null; card.keep = EMPTY(); break;
      }
      case 'followup': {
        const d = find(p.id); d?.turns.push({q: p.q, a: ANSWER, st: 'done', mode: 'full', canned: true}); card.keep = EMPTY(); break;
      }
      case 'tab': s.tabs[p.key] = p.id; break;
      case 'fold': s.open = s.open.filter(id => id !== p.id); break;
      case 'open': case 'focus': s.open.push(p.id); break;
      case 'toggle': s.open = s.open.includes(p.id) ? s.open.filter(id => id !== p.id) : [...s.open, p.id]; break;
      case 'stop': clearInterval(card.timer); for (const d of s.L.doubts) for (const t of d.turns) if (t.st === 'streaming') t.st = 'stopped'; break;
      case 'long': {
        if (!s.L.doubts.length) {
          s.L.doubts.push({id: crypto.randomUUID(), parent: null, seq: 1, unit: 'u1', block: 0, anchor: card.anchor, turns: [{q: 'Show a long answer', a: '', st: 'done', mode: 'full', canned: true}]});
        }
        const d = s.L.doubts[0], turn = d.turns.at(-1); s.open.push(d.id);
        turn.a = ''; turn.st = 'streaming'; clearInterval(card.timer);
        const paragraphs = Array.from({length: 24}, (_, i) => `### Part ${i + 1}\n\n${ANSWER}\n\n`);
        const chunks = paragraphs.join('').match(/.{1,100}(?:\s|$)/gs) || [];
        let i = 0;
        card.timer = setInterval(() => {
          turn.a += chunks[i++] || '';
          const update = {type: 'text', id: d.id, turn: d.turns.length - 1, text: turn.a};
          if (s.surface === 'frame') { if (card.ready) card.port.postMessage(update); }
          else card.view.text(update);
          if (i >= chunks.length) { clearInterval(card.timer); turn.st = 'done'; paint(card); }
        }, 60);
        break;
      }
      case 'deepdive': s.stats.note = 'Deep dive is outside this experiment'; break;
    }
    paint(card);
    if (card.wantFocus && s.surface === 'shadow') { card.view.focus(); card.wantFocus = false; }
  }
  function add(found) {
    if (!found) return;
    const block = blockOf(found.range);
    if (!block) return;
    const host = document.createElement('doubt-stack-slot'); host.dataset.dsUi = ''; host.tabIndex = -1;
    const card = {id: crypto.randomUUID(), host, root: host.attachShadow({mode: 'open'}), block, anchor: found.anchor, range: found.range, keep: EMPTY(), wantFocus: true, reveal: true};
    card.state = {surface: 'frame', L: {doubts: []}, draft: {parent: null, anchor: found.anchor, mode: 'full'}, open: [], tabs: {},
      stats: {loads: 0, resizes: 0, removals: 0, focusRestores: 0, note: 'Ready'}};
    cards.set(card.id, card); place(card); mount(card);
    host.scrollIntoView({block: 'nearest'});
    document.getSelection()?.removeAllRanges();
  }
  window.addEventListener('click', e => {
    if (!e.isTrusted || !e.altKey || e.button !== 0 || e.composedPath().some(el => el.tagName === 'DOUBT-STACK-SLOT')) return;
    e.preventDefault(); e.stopPropagation(); add(T.anchorFromSelection() || T.anchorAtPoint(e.clientX, e.clientY));
  }, true);
  // Reinsertion is immediate if the passage is still present. The runtime model survives a
  // reloaded iframe, including its last reported draft and selection. Missing passages wait.
  new MutationObserver(() => {
    for (const card of cards.values()) {
      if (card.host.isConnected) continue;
      if (!card.missing) { card.state.stats.removals++; card.missing = true; }
      if (!card.block.isConnected) {
        const range = T.findQuote(T.pageIndex(document.body), card.anchor.quote, card.anchor.prefix || '');
        if (!range) continue;
        card.range = range; card.block = blockOf(range);
        if (!card.block) continue;
      }
      place(card); card.missing = false;
      // Shadow DOM restores inputs synchronously; a frame gets a new document and runtime port.
      if (card.state.surface === 'shadow') {
        paint(card); if (card.keep.focus) card.state.stats.focusRestores++;
      }
    }
  }).observe(document.documentElement, {childList: true, subtree: true});
  chrome.runtime.onMessage.addListener((msg, _, reply) => {
    if (msg.type === 'capture-selection') { add(T.anchorFromSelection()); reply({ok: true}); }
    if (msg.type === 'demo') { add(U.pickOnScreen(1)[0]?.found); reply({ok: true}); }
  });
})();
