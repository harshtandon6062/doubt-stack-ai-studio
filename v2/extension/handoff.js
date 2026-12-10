// Manual hand-offs only: package saved context; never submit a Chat or read its replies.
(() => {
  if (globalThis.DSHandOff) return;
  const oneLine = value => String(value || '').replace(/\s+/g, ' ').trim();
  function chatSite(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return null;
      const sites = { 'chatgpt.com': '/', 'chat.openai.com': '/', 'claude.ai': '/new', 'gemini.google.com': '/app', 'copilot.microsoft.com': '/', 'www.perplexity.ai': '/', 'perplexity.ai': '/' };
      return Object.hasOwn(sites, u.hostname) ? { host: u.hostname, newUrl: u.origin + sites[u.hostname] } : null;
    } catch { return null; }
  }
  function pathTo(lesson, doubt) {
    const chain = [], seen = new Set();
    for (let d = doubt; d && !seen.has(d.id); d = lesson.doubts.find(x => x.id === d.parent)) { seen.add(d.id); chain.unshift(d); }
    return chain;
  }
  const questions = doubt => (doubt.turns || []).map(t => t.q).filter(Boolean);
  function turnsAtBranch(doubt, child) {
    const turns = doubt.turns || [];
    const id = child?.anchor?.turnId || child?.anchor?.answerId;
    const index = id ? turns.findIndex(t => t.id === id) : -1;
    return index < 0 ? turns : turns.slice(0, index + 1);
  }
  function available(lesson, doubt) {
    return doubt && pathTo(lesson, doubt).every(d => d.status !== 'deleted' && d.status !== 'held' && d.kind !== 'btw');
  }
  function build(lesson, { doubtIds = [], flagHash, deep = false } = {}) {
    const ids = [...new Set(doubtIds)];
    let selected = ids.map(id => lesson.doubts.find(d => d.id === id));
    let text;
    if (flagHash) {
      const owner = lesson.doubts.find(d => available(lesson, d) && d.turns?.some(t => t.factChecks?.some(f => f.quoteHash === flagHash)));
      const flag = owner?.turns.flatMap(t => t.factChecks || []).find(f => f.quoteHash === flagHash)
        || (lesson.watchScans || []).flatMap(s => s.factChecks || []).find(f => f.quoteHash === flagHash);
      if (!flag || flag.verdict !== 'Tutor disagrees' || lesson.dismissedFlags?.some(f => f.quoteHash === flagHash)) throw new Error('This Flag is no longer available.');
      if (flag.target?.doubtId || flag.target?.turnId) throw new Error('Flags against Tutor answers cannot be sent to chat.');
      selected = owner ? [owner] : [];
      const e = flag.evidence;
      const source = e?.kind === 'source' ? e.url : e?.kind === 'calculation' ? 'the calculation' : 'the Source';
      const right = flag.right || e?.quote || e?.quotes?.find(q => oneLine(q) !== oneLine(flag.quote));
      if (!right) throw new Error('This Flag has no explanation to hand off.');
      text = `You said “${flag.quote}”, but ${source} says “${right}” Which is right?`;
    } else {
      if (!selected.length || selected.some(d => !available(lesson, d))) throw new Error('Choose an available Doubt.');
      const d = selected[0], chain = pathTo(lesson, d), ancestors = chain.slice(0, -1);
      if (deep) {
        if (selected.length !== 1) throw new Error('Choose one branch for a Deep dive.');
        const context = chain.map((x, i) => {
          const a = x.anchor || {};
          const passage = [a.prefix, a.paragraph || a.quote, a.after].filter(Boolean).join('\n');
          const turns = i < chain.length - 1 ? turnsAtBranch(x, chain[i + 1]).map(t => `Question: ${t.q}\nAnswer: ${t.a || ''}`).join('\n\n') : '';
          return [`Passage: ${passage}`, turns].filter(Boolean).join('\n\n');
        }).join('\n\n');
        text = `Deep dive\n\nSource: ${lesson.source?.title || lesson.title || ''}\n${lesson.source?.url || ''}\n\nPath to the branch point:\n${context}\n\nFocus topic: ${questions(d).at(-1) || d.title || d.anchor?.quote || ''}\n\nExplore this focus in depth using the context above.`;
      } else if (selected.length > 1) {
        text = selected.map(x => (x.turns || []).map(t => `Question: ${t.q}\nTakeaway: ${oneLine(t.takeaway) || '(No saved Takeaway yet.)'}`).join('\n\n')).join('\n\n') + '\n\nNo need to re-explain these.';
      } else {
        text = `Passage: “${d.anchor?.quote || d.anchor?.paragraph || ''}”`;
        const qs = ancestors.flatMap((x, i) => turnsAtBranch(x, chain[i + 1]).map(t => t.q).filter(Boolean));
        if (qs.length) text += `\n\nAncestor questions:\n${qs.map(q => `- ${q}`).join('\n')}`;
        text += `\n\nMy question: ${questions(d).join('\nFollow-up: ')}`;
      }
    }
    return { text, doubtUids: selected.map(d => d.uid), doubtId: selected[0]?.id };
  }
  function createService({ getLesson, getTab, save, broadcast, draftChat, openChatTab, loadOrigins, saveOrigins }) {
    const receipts = new Map(), origins = new Map();
    const ready = Promise.resolve().then(() => loadOrigins?.()).then(rows => {
      for (const [id, origin] of rows || []) origins.set(id, origin);
    }).catch(() => {});
    let saving = Promise.resolve();
    function persist() {
      const rows = [...origins];
      saving = saving.catch(() => {}).then(() => saveOrigins?.(rows));
      return saving;
    }
    const trim = () => { for (const [id, r] of receipts) if (Date.now() - r.at > 1800000) receipts.delete(id); };
    async function mark(lesson, r) {
      for (const d of lesson.doubts) if (r.doubtUids.includes(d.uid)) d.askedInChat = true;
      await save(lesson); broadcast(lesson.id);
    }
    async function handle(msg, tabId) {
      try {
        await ready; trim();
        const tab = getTab(tabId), lesson = getLesson(tabId);
        if (!tab || !lesson || (msg.lessonId && msg.lessonId !== lesson.id)) throw new Error('Open the originating Source to hand off this Doubt.');
        const site = chatSite(tab.url);
        if (msg.action === 'prepare') {
          if (!msg.deep && !site) throw new Error('Send to chat is available on AI-chat Sources.');
          const result = build(lesson, msg);
          const receipt = crypto.randomUUID();
          receipts.set(receipt, { ...result, tabId, lessonId: lesson.id, deep: !!msg.deep, at: Date.now() });
          return { ok: true, text: result.text, receipt };
        }
        const r = receipts.get(msg.receipt);
        if (!r || r.tabId !== tabId || r.lessonId !== lesson.id) throw new Error('This hand-off expired. Open it again.');
        if (msg.action === 'open' && r.deep && site) {
          if (!openChatTab) throw new Error('Could not open a new chat. Open one and paste the copied context.');
          const created = await openChatTab(site.newUrl);
          if (created?.id == null) throw new Error('Could not open a new chat.');
          origins.set(created.id, { token: crypto.randomUUID(), site: site.host, originLink: { lessonId: lesson.id, doubtUid: r.doubtUids[0] }, topicId: lesson.topicId ?? null, at: Date.now() });
          await persist();
          return { ok: true, tabId: created.id };
        }
        if (r.deep) throw new Error('Use Copy for a deep dive for this package.');
        if (!site) throw new Error('Open the AI-chat Source to draft this hand-off.');
        if (msg.action === 'draft') {
          const text = String(msg.text ?? r.text).trim();
          if (!text) throw new Error('Write the text to draft first.');
          const result = await draftChat?.(tabId, text).catch(() => null);
          if (!result?.ok) return { ok: true, copied: false, needsClipboard: true, text };
          await mark(lesson, r);
          return { ok: true, drafted: true };
        }
        if (msg.action === 'copied') { await mark(lesson, r); return { ok: true }; }
        throw new Error('Unknown hand-off action.');
      } catch (e) { return { ok: false, error: e.message }; }
    }
    async function peekOrigin(tabId, url) {
      await ready;
      const r = origins.get(tabId);
      if (!r) return null;
      const site = chatSite(url);
      if (site?.host !== r.site) { origins.delete(tabId); await persist(); return null; }
      return r;
    }
    return { handle, peekOrigin, bound: async token => {
      if (!token) return;
      await ready;
      for (const [id, r] of origins) if (r.token === token) origins.delete(id);
      await persist();
    }, removeTab: async id => { await ready; origins.delete(id); await persist(); } };
  }
  function draftComposer(text, url = location.href) {
    const site = chatSite(url);
    if (!site) return { ok: false };
    const selectors = {
      'chatgpt.com': '#prompt-textarea, textarea[data-testid="prompt-textarea"]',
      'chat.openai.com': '#prompt-textarea',
      'claude.ai': '.ProseMirror[contenteditable="true"], [contenteditable="true"][data-placeholder]',
      'gemini.google.com': 'rich-textarea [contenteditable="true"]',
      'copilot.microsoft.com': 'textarea#userInput, textarea[data-testid="composer-input"]',
      'www.perplexity.ai': 'textarea[placeholder], [contenteditable="true"][role="textbox"]',
      'perplexity.ai': 'textarea[placeholder], [contenteditable="true"][role="textbox"]',
    };
    const el = [...document.querySelectorAll(selectors[site.host])].find(x => !x.disabled && !x.readOnly && x.getClientRects().length && !x.closest('[data-ds-ui], doubt-stack-slot'));
    if (!el) return { ok: false };
    el.focus();
    const existing = el.value ?? el.innerText ?? el.textContent ?? '';
    const next = existing.trim() ? `${existing}\n\n${text}` : text;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const range = document.createRange(); range.selectNodeContents(el);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      if (!document.execCommand('insertText', false, next)) {
        el.textContent = next;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: next }));
      }
      selection.collapseToEnd();
    }
    return { ok: true };
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const active = document.activeElement;
    const area = document.createElement('textarea'); area.value = text; area.dataset.dsUi = '1';
    area.setAttribute('aria-label', 'Hand-off clipboard fallback'); document.body.append(area); area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    area.remove(); active?.focus(); return ok;
  }
  let ui;
  const ticked = new Map();
  function configure(options) { ui = options; }
  function button(parent, label, action, key) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
    b.className = 'ds-ghost btn-ghost btn-tiny'; b.dataset.handoff = key;
    b.addEventListener('click', action); parent.append(b); return b;
  }
  function popup() {
    document.querySelector('doubt-stack-handoff')?.remove();
    const host = document.createElement('doubt-stack-handoff'); host.dataset.dsUi = '1';
    const root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(':host{position:fixed;inset:auto 12px 12px auto;z-index:2147483647;max-width:calc(100vw - 24px);font:14px system-ui;color-scheme:light dark}section{background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:10px;padding:14px;width:420px;max-width:calc(100vw - 56px);box-shadow:0 4px 20px #0004}textarea{box-sizing:border-box;width:100%;min-height:190px;margin:10px 0;font:inherit}button{margin:4px;padding:6px;cursor:pointer}p{margin:6px 0}');
    root.adoptedStyleSheets = [sheet];
    const box = document.createElement('section'); box.setAttribute('aria-label', 'Hand-off draft'); root.append(box);
    const status = document.createElement('p'); status.setAttribute('role', 'status');
    box.append(status); button(box, 'Close', () => host.remove(), 'close'); document.body.append(host);
    return { box, status };
  }
  async function preview(lesson, options) {
    if (!ui) return;
    const target = { type: `${ui.prefix}.handoff`, tabId: ui.getTabId(), lessonId: lesson.id };
    const { box, status } = popup(); status.textContent = 'Preparing context…';
    const prepared = await ui.send({ ...target, action: 'prepare', ...options });
    if (!prepared?.ok) { status.textContent = prepared?.error || 'Could not prepare this hand-off. Try again.'; return; }
    status.textContent = options.deep ? 'Edit the context, then copy it into any AI app.' : 'Edit this draft before adding it to the Chat composer.';
    const area = document.createElement('textarea'); area.value = prepared.text; area.setAttribute('aria-label', 'Edit hand-off draft'); box.append(area);
    const send = (action, extra = {}) => ui.send({ ...target, action, receipt: prepared.receipt, ...extra });
    let open;
    async function copyDraft(mark = false) {
      if (!await copy(area.value)) { area.focus(); area.select(); status.textContent = 'Clipboard unavailable. Copy the selected draft, then paste it into your Chat.'; return false; }
      if (mark) {
        const result = await send('copied');
        if (!result?.ok) { status.textContent = result?.error || 'Copied, but could not save the indicator. Try again.'; return false; }
      }
      status.textContent = options.deep ? 'Copied for a deep dive. Paste it into any AI app.' : 'Composer unavailable. Copied to clipboard; paste it into the Chat and send when ready.';
      if (open) open.disabled = false;
      return true;
    }
    if (options.deep) {
      button(box, 'Copy context', () => void copyDraft(), 'copy');
      if (chatSite(lesson.source?.url)) {
        open = button(box, 'Open a new chat on this site', async () => {
          open.disabled = true;
          const result = await send('open');
          status.textContent = result?.ok ? 'Opened a new chat. Paste the copied context when ready.' : result?.error || 'Could not open a new chat.';
          open.disabled = false;
        }, 'open'); open.disabled = true;
        area.addEventListener('input', () => { open.disabled = true; });
      }
    } else {
      button(box, 'Draft in chat', async () => {
        const result = await send('draft', { text: area.value });
        if (!result?.ok) status.textContent = result?.error || 'Could not draft this hand-off. Try again.';
        else if (result.needsClipboard) await copyDraft(true);
        else status.textContent = 'Drafted in the Chat composer. Review and send when ready.';
      }, 'draft');
    }
    area.focus();
  }
  function renderDoubt(container, lesson, doubt) {
    if (!ui || !available(lesson, doubt)) return;
    const row = document.createElement('div'); row.dataset.handoffControls = doubt.id;
    if (doubt.askedInChat) { const indicator = document.createElement('span'); indicator.dataset.askedInChat = '1'; indicator.textContent = 'Asked in the chat'; row.append(indicator); }
    if (chatSite(lesson.source?.url)) {
      let selected = ticked.get(lesson.id); if (!selected) ticked.set(lesson.id, selected = new Set());
      const label = document.createElement('label'), checkbox = document.createElement('input'); checkbox.type = 'checkbox';
      checkbox.checked = selected.has(doubt.uid); checkbox.dataset.handoffTick = doubt.id;
      checkbox.addEventListener('change', () => checkbox.checked ? selected.add(doubt.uid) : selected.delete(doubt.uid));
      label.append(checkbox, ' Include in digest'); row.append(label);
      button(row, 'Send to chat', () => void preview(lesson, { doubtIds: [doubt.id] }), 'send');
      button(row, 'Send ticked Doubts', () => void preview(lesson, { doubtIds: lesson.doubts.filter(d => selected.has(d.uid) && available(lesson, d)).map(d => d.id) }), 'digest');
    }
    button(row, 'Copy for a deep dive', () => void preview(lesson, { doubtIds: [doubt.id], deep: true }), 'deep');
    container.append(row);
  }
  function renderFlag(container, lesson, flag) {
    if (ui && chatSite(lesson.source?.url) && !flag.target?.doubtId && !flag.target?.turnId) button(container, 'Send to chat', () => void preview(lesson, { flagHash: flag.quoteHash }), 'flag');
  }
  function originLink(lesson) {
    const origin = lesson?.source?.originLink;
    if (!origin?.lessonId || !origin?.doubtUid) return null;
    const link = document.createElement('a'); link.textContent = 'Back to originating Doubt'; link.dataset.handoffOrigin = '1';
    link.href = chrome.runtime.getURL('panel.html') + '?' + new URLSearchParams({ originLesson: origin.lessonId, originDoubtUid: origin.doubtUid });
    link.target = '_blank'; link.rel = 'noopener noreferrer'; return link;
  }

  globalThis.DSHandOff = { chatSite, pathTo, available, build, createService, configure, draftComposer, copy, renderDoubt, renderFlag, originLink };
})();
