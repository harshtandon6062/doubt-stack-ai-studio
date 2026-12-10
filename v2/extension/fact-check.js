// Structured verdict views and persistent passage marks. Markdown/math stays in DSAnswer.
(() => {
  const roots = new Map();
  const cleanText = text => String(text || '').replace(/```doubtstack-fact-check[\s\S]*?(?:```|$)/g, '').trimEnd();
  const activeFlags = lesson => {
    const dismissed = new Set((lesson?.dismissedFlags || []).map(f => f.quoteHash));
    const flags = new Map();
    for (const d of lesson?.doubts || []) {
      if (d.status === 'deleted' || d.kind === 'btw') continue;
      for (const t of d.turns || []) for (const f of t.factChecks || []) {
        if (f.verdict === 'Tutor disagrees' && !dismissed.has(f.quoteHash)) flags.set(f.quoteHash, f);
      }
    }
    return [...flags.values()];
  };
  function levelPicker(level, onChange) {
    const label = document.createElement('label');
    label.className = 'ds-fact-check-picker';
    label.append('Fact-check level ');
    const select = document.createElement('select');
    select.dataset.factCheckLevel = '1';
    select.setAttribute('aria-label', 'Fact-check level');
    for (const value of ['Off', 'Notice', 'Check']) {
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
      if (claim.right) { const p = document.createElement('p'); p.textContent = claim.right; box.append(p); }
      if (flag) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Dismiss'; button.dataset.dismissFlag = claim.quoteHash;
        button.addEventListener('click', () => onDismiss(claim.quoteHash)); box.append(button);
      }
      if (flag) globalThis.DSHandOff?.renderFlag(box, lesson, claim);
      container.append(box);
    }
  }
  function paint(root, lesson, { source = false } = {}) {
    if (!globalThis.CSS?.highlights || !globalThis.DSText || !root) return;
    const ranges = [];
    for (const flag of activeFlags(lesson)) {
      let range;
      if (flag.target?.turnId) range = DSText.findAnchor(root, { quote: flag.quote, turnId: flag.target.turnId });
      else if (source) range = DSText.findAnchor(root, { quote: flag.quote });
      if (range) ranges.push(range);
    }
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
