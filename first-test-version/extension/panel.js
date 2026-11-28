// The side panel. It holds the native messaging port to the helper (so a long answer isn't cut
// off when the service worker stops), follows the active tab, and shows that page's Lesson.
(() => {
  const T = globalThis.DSText;
  const $ = (s, el = document) => el.querySelector(s);
  const HOST = 'com.doubtstack.helper';

  const state = {
    port: null, helper: null, helperError: null, limits: null,
    windowId: null,
    tab: null,          // { id, url, title }
    lesson: null,       // the Lesson for tab.url, or null if none yet
    sourceText: null,   // page text to save with the next save
    draft: null,        // { parentId, anchor, tabId }
    live: {},           // doubtId -> { perms: [], busy }
    missing: new Set(), // doubt ids whose passage isn't on the page right now
    settings: { model: 'haiku', effort: '' },
  };

  // ---------- helper connection ----------
  let reqSeq = 0;
  const waiting = new Map();
  function connect() {
    try {
      state.port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      return helperDown(e.message);
    }
    state.port.onMessage.addListener(onHelperMessage);
    state.port.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError?.message || 'The helper closed.';
      state.port = null;
      for (const [, w] of waiting) w.reject(new Error(err));
      waiting.clear();
      for (const d of state.lesson?.doubts || []) {
        const t = d.turns[d.turns.length - 1];
        if (t && (t.st === 'pending' || t.st === 'streaming')) { t.st = 'error'; t.err = `Lost the helper: ${err}`; }
      }
      helperDown(err);
      render();
    });
    call('hello').then((h) => {
      state.helper = h; state.helperError = null;
      renderStatus();
    }).catch(() => {});
  }
  function helperDown(err) {
    state.helper = null;
    state.helperError = /not found/i.test(err)
      ? 'The helper isn\'t installed. In a terminal, run: bash first-test-version/helper/install.sh — then reload this panel.'
      : /forbidden/i.test(err)
        ? 'The helper refused this extension. Re-run the install script; the extension ID may have changed.'
        : `The helper stopped: ${err} Reload this panel to restart it. Details are in ~/.local/share/doubtstack/helper.log.`;
    renderStatus();
  }
  function call(type, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!state.port) return reject(new Error(state.helperError || 'No helper'));
      const req = ++reqSeq;
      waiting.set(req, { resolve, reject });
      state.port.postMessage({ type, req, ...payload });
    });
  }
  function post(type, payload) { state.port?.postMessage({ type, ...payload }); }

  function onHelperMessage(m) {
    if (m.req && waiting.has(m.req)) {
      const w = waiting.get(m.req);
      waiting.delete(m.req);
      if (m.type === 'error') w.reject(new Error(m.message)); else w.resolve(m);
      return;
    }
    if (m.type === 'ev') onAnswerEvent(m);
  }

  // ---------- lesson model ----------
  const now = () => new Date().toISOString();
  const byId = (id) => state.lesson?.doubts.find((d) => d.id === id);
  const kidsOf = (id) => (state.lesson?.doubts || []).filter((d) => d.parent === id);
  function labelOf(d) {
    const parts = [];
    for (let x = d; x; x = x.parent ? byId(x.parent) : null) parts.unshift(x.seq);
    return parts.join('.');
  }
  function pathOf(d) {
    const chain = [];
    for (let x = d.parent ? byId(d.parent) : null; x; x = x.parent ? byId(x.parent) : null) chain.unshift(x);
    return chain.map((x) => ({ label: labelOf(x), anchor: x.anchor, turns: x.turns.filter((t) => t.a).map(({ q, a }) => ({ q, a })) }));
  }

  const cache = new Map(); // lessonId -> the live Lesson object, so answers for other tabs still land
  let saveChain = Promise.resolve();
  function save(lesson = state.lesson) {
    if (!lesson) return Promise.resolve();
    let sourceText = null;
    if (lesson === state.lesson) { sourceText = state.sourceText; state.sourceText = null; }
    saveChain = saveChain.then(() => call('lesson.save', { lesson, sourceText })).catch((e) => showBanner(`Couldn't save: ${e.message}`));
    return saveChain;
  }

  async function ensureLesson(source) {
    if (state.lesson) return state.lesson;
    const { id } = await call('lesson.newId', { source });
    state.lesson = { v: 1, id, title: source.title || source.url, created: now(), updated: now(), source: { url: source.url, title: source.title, firstCaptured: now() }, counter: 0, doubts: [] };
    cache.set(id, state.lesson);
    return state.lesson;
  }

  // ---------- tab tracking ----------
  async function syncActiveTab() {
    const [t] = await chrome.tabs.query({ active: true, windowId: state.windowId });
    if (t) await setTab(t);
  }
  async function setTab(t) {
    const changed = !state.tab || state.tab.id !== t.id || state.tab.url !== t.url;
    state.tab = { id: t.id, url: t.url || '', title: t.title || '' };
    if (!changed) { renderHeader(); return; }
    if (state.draft && state.draft.tabId !== t.id) state.draft = null;
    state.lesson = null;
    state.missing.clear();
    renderHeader();
    if (/^https?:|^file:/.test(state.tab.url)) {
      try {
        const r = await call('lesson.find', { url: state.tab.url });
        let l = r.lesson;
        if (l) { l = cache.get(l.id) || l; cache.set(l.id, l); }
        if (state.tab.id === t.id && state.tab.url === (t.url || '')) state.lesson = l;
      } catch {}
    }
    render();
    pushMarks();
  }

  function pushMarks(opts = {}) {
    if (!state.tab) return;
    const anchors = (state.lesson?.doubts || []).filter((d) => !d.parent).map((d) => ({ id: d.id, quote: d.anchor.quote, prefix: d.anchor.prefix }));
    chrome.tabs.sendMessage(state.tab.id, { type: 'marks', url: state.tab.url, anchors, ...opts }).then((r) => {
      if (!r) return;
      state.missing = new Set(r.missing || []);
      renderMissing();
    }).catch(() => {});
  }

  chrome.tabs.onActivated.addListener((info) => { if (info.windowId === state.windowId) chrome.tabs.get(info.tabId).then(setTab).catch(() => {}); });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (!state.tab || tabId !== state.tab.id) return;
    if (info.url) setTab(tab);
    else if (info.title) { state.tab.title = info.title; renderHeader(); }
  });

  // ---------- messages from pages and the worker ----------
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg.type === 'capture') return void onCapture(msg.capture);
    const tabId = sender.tab?.id;
    if (msg.type === 'page.unsupported') { if (msg.tabId === state.tab?.id) showBanner('Doubt Stack can\'t read this page. Chrome blocks extensions on its own pages, the Web Store and its PDF viewer.', 'info'); return; }
    if (!tabId || tabId !== state.tab?.id) return;
    if (msg.type === 'cs.ready') pushMarks();
    else if (msg.type === 'cs.navigated') {
      // Usually the tab's onUpdated got here first; send the marks again in case the page
      // dropped them while switching.
      if (state.tab.url === msg.url) pushMarks();
      else setTab({ ...state.tab, id: tabId, url: msg.url, title: msg.title });
    }
    else if (msg.type === 'cs.markClicked') focusDoubt(msg.doubtId);
    else if (msg.type === 'cs.marksStatus') { state.missing = new Set(msg.missing || []); renderMissing(); }
  });

  let lastCaptureId = null;
  async function onCapture(c) {
    if (!c || c.id === lastCaptureId || c.windowId !== state.windowId) return;
    lastCaptureId = c.id;
    chrome.storage.session.remove('pendingCapture').catch(() => {});
    hideBanner();
    if (!state.tab || state.tab.id !== c.tabId || state.tab.url !== c.source.url) await setTab({ id: c.tabId, url: c.source.url, title: c.source.title });
    state.sourceText = c.pageText;
    state.draft = { parentId: null, anchor: c.anchor, tabId: c.tabId };
    render();
    $('#draftSlot textarea')?.focus();
    $('#draftSlot')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- asking ----------
  async function askNew(draft, question) {
    const source = { url: state.tab.url, title: state.tab.title };
    let lesson;
    try { lesson = await ensureLesson(source); } catch (e) { return showBanner(`Couldn't start a Lesson: ${e.message}`); }
    const parent = draft.parentId ? byId(draft.parentId) : null;
    const seq = (parent ? kidsOf(parent.id) : lesson.doubts.filter((d) => !d.parent)).length + 1;
    const d = { id: 'd' + (++lesson.counter), parent: parent ? parent.id : null, seq, anchor: draft.anchor, created: now(), turns: [] };
    lesson.doubts.push(d);
    state.draft = null;
    render();
    if (!parent) pushMarks({ clearPending: true });
    await askTurn(d, question);
    focusDoubt(d.id, false);
  }

  async function askTurn(d, question) {
    const turn = { q: question, a: '', st: 'pending', at: now(), model: state.settings.model, effort: state.settings.effort || undefined, tools: [] };
    const history = d.turns.filter((t) => t.st === 'done' || t.st === 'stopped').map(({ q, a }) => ({ q, a }));
    d.turns.push(turn);
    state.live[`${state.lesson?.id}/${d.id}`] = { perms: [] };
    renderDoubt(d);
    await save();
    if (!state.port) { turn.st = 'error'; turn.err = state.helperError || 'No helper.'; renderDoubt(d); return; }
    post('ask', {
      lessonId: state.lesson.id, doubtId: d.id, question,
      source: state.lesson.source, path: pathOf(d), anchor: d.anchor, history,
      model: state.settings.model, effort: state.settings.effort,
    });
  }

  function onAnswerEvent(m) {
    if (m.ev === 'limits') { state.limits = m; renderStatus(); return; }
    const lesson = cache.get(m.lessonId);
    const d = lesson?.doubts.find((x) => x.id === m.doubtId);
    if (!d) return;
    const shown = lesson === state.lesson;
    const turn = d.turns[d.turns.length - 1];
    const lk = `${m.lessonId}/${d.id}`;
    const live = state.live[lk] || (state.live[lk] = { perms: [] });
    switch (m.ev) {
      case 'start': turn.st = 'streaming'; turn.warm = m.warm; break;
      case 'first': turn.firstTextMs = m.ms; break;
      case 'text': turn.a += m.text; if (shown) scheduleAnswer(d); return;
      case 'tool': turn.tools.push({ name: m.name, input: m.input }); break;
      case 'tool_error': (turn.toolErrors ||= []).push(m.message); break;
      case 'permission': live.perms.push(m); break;
      case 'done':
        Object.assign(turn, { a: m.text || turn.a, st: m.stopped ? 'stopped' : 'done', timing: m.timing, usage: m.usage, model: m.model || turn.model, tools: m.tools || turn.tools });
        live.perms = [];
        save(lesson);
        break;
      case 'error':
        Object.assign(turn, { st: 'error', err: m.message + (m.stderr ? `\n\n${m.stderr}` : ''), a: m.text || turn.a, timing: m.timing });
        live.perms = [];
        save(lesson);
        break;
    }
    if (shown) renderDoubt(d);
  }

  // ---------- rendering ----------
  function md(s) {
    const html = DOMPurify.sanitize(marked.parse(s || '', { gfm: true, breaks: false }));
    return html;
  }
  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  const secs = (ms) => (ms == null ? '–' : (ms / 1000).toFixed(1) + ' s');

  function renderHeader() {
    const t = state.tab;
    $('#pageTitle').textContent = t ? (t.title || t.url) : '';
    $('#pageTitle').title = t ? t.url : '';
  }

  function renderStatus() {
    const el = $('#helperStatus');
    if (state.helper) {
      el.className = 'status ok';
      el.textContent = `Helper ready · claude ${state.helper.claudeVersion || '?'}${state.helper.configFound ? ' (pinned)' : ''}`;
      $('#helperDetails').textContent = [
        `node: ${state.helper.node} (${state.helper.nodePath})`,
        `claude: ${state.helper.claudePath}`,
        `Lessons: ${state.helper.root}`,
        state.lesson ? `This Lesson: ${state.helper.root}/${state.lesson.id}` : '',
      ].filter(Boolean).join('\n');
      if (!state.helper.configFound) showBanner('The helper is running without its config, so it uses whatever `claude` is on PATH. Run the install script.', 'info');
    } else if (state.helperError) {
      el.className = 'status bad';
      el.textContent = 'Helper not connected';
      showBanner(state.helperError);
    }
    const L = $('#limits');
    if (state.limits && state.limits.utilization != null) {
      const pct = Math.round(state.limits.utilization * 100);
      const kind = { seven_day: '7-day', five_hour: '5-hour' }[state.limits.window] || state.limits.window || '';
      L.hidden = false;
      L.textContent = `Plan ${kind} use: ${pct}%`;
      L.className = 'limits' + (pct >= 75 ? ' warn' : '');
      L.title = state.limits.resetsAt ? `Resets ${new Date(state.limits.resetsAt * 1000).toLocaleString()}` : '';
    } else L.hidden = true;
  }

  function showBanner(text, kind) {
    const b = $('#banner');
    b.textContent = text;
    b.className = 'banner' + (kind ? ' ' + kind : '');
    b.hidden = false;
  }
  function hideBanner() { $('#banner').hidden = true; }

  function render() {
    renderHeader();
    renderStatus();
    renderDraftAt($('#draftSlot'), state.draft && !state.draft.parentId ? state.draft : null);
    const list = $('#doubts');
    list.textContent = '';
    const roots = (state.lesson?.doubts || []).filter((d) => !d.parent).slice().reverse(); // newest first
    for (const d of roots) list.appendChild(buildDoubt(d));
    const empty = !roots.length && !state.draft;
    $('#empty').hidden = !empty;
    if (empty) renderRecent();
    renderMissing();
    paintPanelHighlights();
  }

  function renderDraftAt(slot, draft) {
    slot.textContent = '';
    if (!draft) return;
    const f = $('#tplDraft').content.firstElementChild.cloneNode(true);
    const parent = draft.parentId ? byId(draft.parentId) : null;
    const nextSeq = (parent ? kidsOf(parent.id) : (state.lesson?.doubts || []).filter((d) => !d.parent)).length + 1;
    $('.label', f).textContent = parent ? `${labelOf(parent)}.${nextSeq}` : String(nextSeq);
    $('.hint', f).textContent = parent ? `About doubt ${labelOf(parent)}'s answer` : (state.tab?.title || '');
    $('.quote', f).textContent = draft.anchor.quote;
    const para = draft.anchor.paragraph || '';
    if (para && para !== draft.anchor.quote) {
      const i = para.indexOf(draft.anchor.quote);
      $('.paratext', f).innerHTML = i >= 0 ? esc(para.slice(0, i)) + '<mark>' + esc(draft.anchor.quote) + '</mark>' + esc(para.slice(i + draft.anchor.quote.length)) : esc(para);
    } else $('.para', f).remove();
    const ta = $('textarea', f);
    const submit = (q) => {
      q = (q || '').trim() || 'Explain this passage.';
      askNew(draft, q);
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(ta.value); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(ta.value); } if (e.key === 'Escape') cancel(); });
    f.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => submit(b.dataset.q)));
    const cancel = () => {
      state.draft = null;
      if (!parent) pushMarks({ clearPending: true });
      render();
    };
    $('.cancel', f).addEventListener('click', cancel);
    slot.appendChild(f);
  }

  function buildDoubt(d) {
    const el = $('#tplDoubt').content.firstElementChild.cloneNode(true);
    el.dataset.id = d.id;
    $('.label', el).textContent = labelOf(d);
    $('.quote', el).textContent = d.anchor.quote;
    $('.dhead', el).addEventListener('click', () => {
      if (!d.parent) chrome.tabs.sendMessage(state.tab.id, { type: 'scrollTo', doubtId: d.id }).catch(() => {});
      else focusDoubt(d.parent);
    });
    const f = $('.followup', el);
    const ta = $('textarea', f);
    const send = () => {
      const q = ta.value.trim();
      if (!q) return;
      ta.value = '';
      askTurn(d, q);
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    $('.stop', el).addEventListener('click', () => post('stop', { lessonId: state.lesson.id, doubtId: d.id }));
    fillDoubt(el, d);
    const kids = $('.kids', el);
    for (const k of kidsOf(d.id)) kids.appendChild(buildDoubt(k));
    if (state.draft && state.draft.parentId === d.id) {
      const slot = document.createElement('div');
      slot.className = 'draftslot';
      kids.appendChild(slot);
      renderDraftAt(slot, state.draft);
    }
    return el;
  }

  function fillDoubt(el, d) {
    const turns = $('.turns', el);
    turns.textContent = '';
    d.turns.forEach((t, i) => turns.appendChild(buildTurn(d, t, i)));
    const busy = d.turns.some((t) => t.st === 'pending' || t.st === 'streaming');
    $('.stop', el).hidden = !busy;
    $('.followup button[type=submit]', el).disabled = busy;
    const perms = $('.perms', el);
    perms.textContent = '';
    for (const p of state.live[`${state.lesson?.id}/${d.id}`]?.perms || []) perms.appendChild(buildPerm(d, p));
  }

  function buildTurn(d, t, i) {
    const div = document.createElement('div');
    div.className = 'turn';
    div.dataset.turn = i;
    const q = document.createElement('div');
    q.className = 'q';
    q.textContent = t.q;
    const a = document.createElement('div');
    a.className = 'a';
    a.dataset.doubt = d.id;
    a.dataset.turn = i;
    a.innerHTML = md(t.a);
    a.querySelectorAll('a[href]').forEach((x) => { x.target = '_blank'; x.rel = 'noopener'; });
    div.append(q, a);
    if (t.tools?.length) {
      const tl = document.createElement('div');
      tl.className = 'tools';
      for (const x of t.tools) {
        const line = document.createElement('div');
        line.textContent = toolLine(x);
        tl.appendChild(line);
      }
      div.appendChild(tl);
    }
    if (t.err) {
      const e = document.createElement('div');
      e.className = 'err';
      e.textContent = t.err;
      div.appendChild(e);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    const bits = [];
    if (t.st === 'pending') bits.push('Starting claude…');
    if (t.st === 'stopped') bits.push('Stopped');
    if (t.firstTextMs != null || t.timing) bits.push(`first words ${secs(t.timing?.firstTextMs ?? t.firstTextMs)} (${(t.timing?.warm ?? t.warm) ? 'warm process' : 'new process'})`);
    if (t.timing?.totalMs) bits.push(`done in ${secs(t.timing.totalMs)}`);
    if (t.usage) bits.push(`${(t.usage.input / 1000).toFixed(1)}k in · ${t.usage.output} out`);
    if (t.model && t.st !== 'pending') bits.push(String(t.model).replace(/^claude-/, ''));
    for (const b of bits) { const s = document.createElement('span'); s.textContent = b; meta.appendChild(s); }
    div.appendChild(meta);
    return div;
  }

  function toolLine(x) {
    const i = x.input || {};
    if (x.name === 'WebSearch') return `Searched the web: ${i.query}`;
    if (x.name === 'WebFetch') return `Opened ${i.url}`;
    if (x.name === 'Read') return `Read ${String(i.file_path || '').split('/').pop()}`;
    if (x.name === 'Grep') return `Searched files for ${i.pattern}`;
    if (x.name === 'Glob') return `Listed files ${i.pattern}`;
    return `${x.name}`;
  }

  function buildPerm(d, p) {
    const box = document.createElement('div');
    box.className = 'perm';
    const what = p.tool === 'WebFetch' ? `open ${p.input?.url}` : p.tool === 'WebSearch' ? `search the web for "${p.input?.query}"` : `use ${p.tool}: ${p.description || JSON.stringify(p.input)}`;
    box.innerHTML = `<div>The tutor wants to ${esc(p.tool === 'WebFetch' ? 'open a page' : 'use a tool')}. Page text can contain hidden instructions, so check it's what you expect.</div><div class="what"></div><div class="btns"><button type="button" class="primary small allow">Allow once</button><button type="button" class="small deny">Deny</button></div>`;
    $('.what', box).textContent = what;
    const answer = (allow) => {
      post('permission.reply', { lessonId: state.lesson.id, doubtId: d.id, requestId: p.requestId, allow });
      const live = state.live[`${state.lesson.id}/${d.id}`];
      live.perms = live.perms.filter((x) => x.requestId !== p.requestId);
      box.remove();
    };
    $('.allow', box).addEventListener('click', () => answer(true));
    $('.deny', box).addEventListener('click', () => answer(false));
    return box;
  }

  function renderDoubt(d) {
    const el = document.querySelector(`.doubt[data-id="${d.id}"]`);
    if (!el) return render();
    fillDoubt(el, d);
    paintPanelHighlights();
  }

  // Re-rendering markdown on every token is fine at this size; once per frame is enough.
  const dirty = new Set();
  let raf = 0;
  function scheduleAnswer(d) {
    dirty.add(d.id);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const id of dirty) {
        const dd = byId(id);
        const el = dd && document.querySelector(`.doubt[data-id="${id}"] > .turns > .turn:last-child > .a`);
        if (el) { el.innerHTML = md(dd.turns[dd.turns.length - 1].a); }
      }
      dirty.clear();
    });
  }

  function renderMissing() {
    document.querySelectorAll('.doubt').forEach((el) => {
      const m = $('.missing', el);
      if (m) m.hidden = !state.missing.has(el.dataset.id);
    });
  }

  function focusDoubt(id, flash = true) {
    const el = document.querySelector(`.doubt[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  }

  // Marks inside the panel: a nested doubt's passage in its parent's answer.
  const hlAnchor = new Highlight(), hlPending = new Highlight();
  CSS.highlights.set('ds-anchor', hlAnchor);
  CSS.highlights.set('ds-pending', hlPending);
  function paintPanelHighlights() {
    hlAnchor.clear(); hlPending.clear();
    const mark = (parentId, anchor, hl) => {
      const box = document.querySelector(`.doubt[data-id="${parentId}"] > .turns`);
      if (!box) return;
      const want = anchor.turn != null ? box.querySelector(`.a[data-turn="${anchor.turn}"]`) : null;
      for (const a of want ? [want] : box.querySelectorAll('.a')) {
        const r = T.findQuote(T.pageIndex(a), anchor.quote, anchor.prefix);
        if (r) { hl.add(r); return; }
      }
    };
    for (const d of state.lesson?.doubts || []) if (d.parent) mark(d.parent, d.anchor, hlAnchor);
    if (state.draft?.parentId) mark(state.draft.parentId, state.draft.anchor, hlPending);
  }

  // Nested doubts: Alt+click a sentence in an answer, or select text in one.
  function answerTarget(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return el?.closest('.turn .a');
  }
  function startNested(found, aEl) {
    if (!found || !aEl || !aEl.dataset.doubt) return;
    const anchor = { ...found.anchor, turn: Number(aEl.dataset.turn) };
    state.draft = { parentId: aEl.dataset.doubt, anchor, tabId: state.tab?.id };
    render();
    const ta = document.querySelector('.draftslot textarea');
    ta?.focus();
    ta?.closest('.draft')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  document.addEventListener('click', (e) => {
    if (!e.altKey) return;
    const aEl = answerTarget(e.target);
    if (!aEl) return;
    e.preventDefault();
    const sel = T.anchorFromSelection();
    startNested(sel && answerTarget(sel.range.startContainer) === aEl ? sel : T.anchorAtPoint(e.clientX, e.clientY), aEl);
  }, true);

  const selAsk = $('#selAsk');
  document.addEventListener('selectionchange', () => {
    const s = document.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) { selAsk.hidden = true; return; }
    const r = s.getRangeAt(0);
    const aEl = answerTarget(r.startContainer);
    if (!aEl || answerTarget(r.endContainer) !== aEl || !T.norm(r.toString())) { selAsk.hidden = true; return; }
    const rect = r.getBoundingClientRect();
    selAsk.hidden = false;
    selAsk.style.top = Math.min(window.innerHeight - 36, rect.bottom + 6) + 'px';
    selAsk.style.left = Math.max(8, Math.min(window.innerWidth - 120, rect.left)) + 'px';
  });
  selAsk.addEventListener('mousedown', (e) => e.preventDefault());
  $('button', selAsk).addEventListener('click', () => {
    const found = T.anchorFromSelection();
    const aEl = found && answerTarget(found.range.startContainer);
    selAsk.hidden = true;
    document.getSelection()?.removeAllRanges();
    startNested(found, aEl);
  });

  async function renderRecent() {
    const box = $('#recent');
    if (!state.port) { box.textContent = ''; return; }
    try {
      const { lessons } = await call('lesson.list', { limit: 12 });
      box.textContent = '';
      if (!lessons.length) return;
      const h = document.createElement('h3');
      h.textContent = 'Recent Lessons';
      const list = document.createElement('div');
      list.className = 'recent';
      for (const l of lessons) {
        const a = document.createElement('a');
        a.href = l.url || '#';
        a.innerHTML = `${esc(l.title)} <small>· ${l.doubts} doubt${l.doubts === 1 ? '' : 's'}</small>`;
        a.addEventListener('click', (e) => { e.preventDefault(); if (l.url) chrome.tabs.create({ url: l.url, windowId: state.windowId }); });
        list.appendChild(a);
      }
      box.append(h, list);
    } catch {}
  }

  // ---------- settings ----------
  async function loadSettings() {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      if (settings) Object.assign(state.settings, settings);
    } catch {}
    $('#model').value = state.settings.model;
    $('#effort').value = state.settings.effort;
    const saveSettings = () => {
      state.settings.model = $('#model').value;
      state.settings.effort = $('#effort').value;
      chrome.storage.local.set({ settings: state.settings }).catch(() => {});
    };
    $('#model').addEventListener('change', saveSettings);
    $('#effort').addEventListener('change', saveSettings);
  }

  // Chrome sometimes leaves a suggested shortcut unassigned (a clash, or an unpacked load).
  async function checkShortcut() {
    try {
      const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'ask-selection');
      const key = cmd?.shortcut || '';
      $('#shortcutHint').hidden = !!key;
      $('#shortcutText').innerHTML = key ? `press <kbd>${esc(key)}</kbd>` : 'use the shortcut';
    } catch {}
  }
  $('#shortcutLink').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts', windowId: state.windowId }); });
  window.addEventListener('focus', checkShortcut);

  // ---------- start ----------
  (async () => {
    const w = await chrome.windows.getCurrent();
    state.windowId = w.id;
    await loadSettings();
    checkShortcut();
    connect();
    await syncActiveTab();
    const { pendingCapture } = await chrome.storage.session.get('pendingCapture');
    if (pendingCapture && Date.now() - pendingCapture.at < 20000) onCapture(pendingCapture);
    window.__ds = state; // for the tests
  })();
})();
