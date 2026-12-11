// Structured verdict views and persistent passage marks. Markdown/math stays in DSAnswer.
(() => {
  const roots = new Map();
  const cleanText = text => String(text || '').replace(/^```doubtstack-fact-check[^\S\r\n]*\r?\n[\s\S]*?(?:\r?\n```[^\S\r\n]*(?=\r?$)|(?![\s\S]))/gm, '').trimEnd();
  const eligible = (lesson, id) => {
    const seen = new Set(); let d = lesson?.doubts?.find(d => d.id === id);
    while (d) {
      if (seen.has(d.id) || d.status === 'deleted' || d.status === 'held' || d.kind === 'btw') return false;
      seen.add(d.id); if (!d.parent) return true;
      d = lesson.doubts.find(p => p.id === d.parent);
    }
    return false;
  };
  const activeFlags = lesson => {
    const dismissed = new Set((lesson?.dismissedFlags || []).map(f => f.quoteHash));
    const flags = new Map();
    const accept = f => { if (f.verdict === 'Tutor disagrees' && !dismissed.has(f.quoteHash) && (!f.target?.doubtId || eligible(lesson, f.target.doubtId))) flags.set(f.quoteHash, f); };
    for (const d of lesson?.doubts || []) {
      if (!eligible(lesson, d.id)) continue;
      for (const t of d.turns || []) for (const f of t.factChecks || []) accept(f);
    }
    for (const scan of lesson?.watchScans || []) for (const f of scan.factChecks || []) accept(f);
    return [...flags.values()];
  };
  function levelPicker(level, onChange) {
    const label = document.createElement('label');
    label.className = 'ds-fact-check-picker';
    label.append('Fact-check level ');
    const select = document.createElement('select');
    select.dataset.factCheckLevel = '1';
    select.setAttribute('aria-label', 'Fact-check level');
    for (const value of ['Off', 'Notice', 'Check', 'Watch']) {
      const option = document.createElement('option'); option.value = value; option.textContent = value; select.append(option);
    }
    select.value = level || 'Notice';
    select.addEventListener('change', () => onChange(select.value));
    label.append(select);
    return label;
  }
  function renderClaims(container, turn, lesson, onDismiss) {
    const dismissed = new Set((lesson.dismissedFlags || []).map(f => f.quoteHash));
    for (const claim of turn.factChecks || []) {
      if (dismissed.has(claim.quoteHash)) continue;
      const flag = claim.verdict === 'Tutor disagrees';
      const box = document.createElement('aside');
      box.className = 'ds-fact-check';
      box.dataset.factCheckVerdict = claim.verdict;
      if (flag) box.dataset.factCheckFlag = claim.quoteHash;
      const title = document.createElement('strong'); title.textContent = claim.verdict;
      box.append(title);
      if (claim.target?.doubtId) {
        const origin = document.createElement('div'); origin.textContent = `Tutor's earlier Doubt ${claim.target.doubtId}`; box.append(origin);
      }
      const quote = document.createElement('blockquote'); quote.textContent = claim.quote; box.append(quote);
      const e = claim.evidence;
      if (e?.kind === 'source') {
        const line = document.createElement('blockquote'); line.textContent = e.quote;
        const link = document.createElement('a'); link.textContent = 'Cited source'; link.href = e.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        box.append(line, link);
      } else if (e?.kind === 'contradiction') {
        for (const text of e.quotes) { const line = document.createElement('blockquote'); line.textContent = text; box.append(line); }
      } else if (e?.kind === 'calculation') {
        const pre = document.createElement('pre'); pre.textContent = e.code; box.append(pre);
      }
      if (claim.right) { const p = document.createElement('p'); if (globalThis.DSAnswer) DSAnswer.render(p, claim.right, { final: true }); else p.textContent = claim.right; box.append(p); }
      if (flag) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Dismiss'; button.dataset.dismissFlag = claim.quoteHash;
        button.addEventListener('click', () => onDismiss(claim.quoteHash)); box.append(button);
      }
      if (flag) globalThis.DSHandOff?.renderFlag(box, lesson, claim);
      container.append(box);
    }
  }
  const overlays = new Map();
  function marginMarks(root, lesson, marks, onDismiss) {
    for (const [key, entry] of overlays) if (!key.isConnected) { entry.host.remove(); overlays.delete(key); }
    let entry = overlays.get(root);
    if (!marks.length) { entry?.host.remove(); overlays.delete(root); return; }
    if (!entry?.host.isConnected) {
      const host = document.createElement('doubt-stack-watch'); host.dataset.dsUi = 'watch';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `:host { all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483645; }
        button { cursor: pointer; font: 13px system-ui; }
        .mark { position: fixed; width: 24px; height: 24px; border: 1px solid #9b660b; border-radius: 50%; background: #fff4cf; color: #684000; }
        .detail { position: fixed; width: min(360px, calc(100vw - 32px)); max-height: 65vh; overflow: auto; padding: 12px; border: 1px solid #9b660b; border-radius: 8px; background: Canvas; color: CanvasText; font: 14px/1.5 system-ui; box-sizing: border-box; }
        blockquote { margin: 8px 0; border-left: 2px solid #c58a21; padding-left: 8px; } pre { white-space: pre-wrap; }`;
      const sheet = new CSSStyleSheet(); sheet.replaceSync(style.textContent);
      shadow.adoptedStyleSheets = [sheet, globalThis.DSAnswer?.styleSheet()].filter(Boolean);
      for (const type of ['click', 'dblclick', 'pointerdown', 'mousedown', 'keydown', 'keyup']) shadow.addEventListener(type, event => event.stopPropagation());
      root.append(host); entry = { host, shadow, buttons: new Map(), opened: null }; overlays.set(root, entry);
    }
    const hashes = new Set(marks.map(m => m.flag.quoteHash));
    for (const [hash, button] of entry.buttons) if (!hashes.has(hash)) { button.remove(); entry.buttons.delete(hash); }
    if (entry.opened && !hashes.has(entry.opened)) { entry.shadow.querySelector('.detail')?.remove(); entry.opened = null; }
    let previousTop = -100;
    for (const { flag, range } of marks) {
      let button = entry.buttons.get(flag.quoteHash);
      if (!button) {
        button = document.createElement('button'); button.type = 'button'; button.className = 'mark'; button.textContent = '!';
        button.dataset.watchMark = flag.quoteHash; button.setAttribute('aria-label', `Tutor disagrees: ${flag.quote}`);
        button.addEventListener('click', () => {
          const open = () => {
            entry.shadow.querySelector('.detail')?.remove();
            if (entry.opened === flag.quoteHash) { entry.opened = null; button.setAttribute('aria-expanded', 'false'); return; }
            const box = document.createElement('div'); box.className = 'detail'; box.dataset.dsUi = 'flag'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Tutor disagrees');
            box.style.left = `${Math.max(8, Math.min(innerWidth - Math.min(360, innerWidth - 32) - 8, parseFloat(button.style.left) - 360))}px`;
            box.style.top = `${Math.max(8, Math.min(innerHeight * .3, parseFloat(button.style.top) + 28))}px`;
            const close = document.createElement('button'); close.textContent = 'Close'; close.onclick = () => { box.remove(); entry.opened = null; button.setAttribute('aria-expanded', 'false'); button.focus(); };
            box.append(close); renderClaims(box, { factChecks: [flag] }, lesson, onDismiss); entry.shadow.append(box); entry.opened = flag.quoteHash; button.setAttribute('aria-expanded', 'true');
          };
          if (globalThis.DSReading) DSReading.stable(open); else open();
        });
        entry.shadow.append(button); entry.buttons.set(flag.quoteHash, button);
      }
      const rect = range.getBoundingClientRect();
      const top = Math.max(rect.top, previousTop + 26); previousTop = top;
      button.hidden = rect.bottom < 0 || rect.top > innerHeight || !rect.width;
      button.style.left = `${Math.max(0, Math.min(innerWidth - 26, rect.right + 4))}px`;
      button.style.top = `${Math.max(0, Math.min(innerHeight - 26, top))}px`;
    }
  }
  function paint(root, lesson, { source = false, onDismiss = () => {} } = {}) {
    if (!globalThis.CSS?.highlights || !globalThis.DSText || !root) return;
    const ranges = [], watchMarks = [];
    const watchHashes = new Set((lesson?.watchScans || []).flatMap(s => (s.factChecks || []).map(f => f.quoteHash)));
    for (const flag of activeFlags(lesson)) {
      let range;
      if (flag.target?.turnId) range = DSText.findAnchor(root, { quote: flag.quote, turnId: flag.target.turnId });
      else if (source) range = DSText.findAnchor(root, { quote: flag.quote });
      if (range) { ranges.push(range); if (watchHashes.has(flag.quoteHash)) watchMarks.push({ flag, range }); }
    }
    marginMarks(root, lesson, watchMarks, onDismiss);
    roots.set(root, ranges);
    const all = [];
    for (const [key, marks] of roots) {
      if (!key.isConnected) { roots.delete(key); continue; }
      all.push(...marks.filter(r => r.startContainer.isConnected && r.endContainer.isConnected));
    }
    if (all.length) CSS.highlights.set('doubtstack-flags', new Highlight(...all));
    else CSS.highlights.delete('doubtstack-flags');
  }
  globalThis.DSFactCheck = { cleanText, activeFlags, levelPicker, renderClaims, paint };
})();
