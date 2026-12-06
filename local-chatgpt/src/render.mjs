import fs from 'node:fs';
import { DEFAULT_LEARNER_PROFILE, LESSON_RULES, DOUBT_RULES } from './tutor.mjs';
const source = new URL('../../src/doubt-stack.html', import.meta.url);
function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error('The shared reader changed; update the local adapter: ' + from.slice(0, 60));
  return text.replace(from, to);
}
export function renderPage() {
  let html = fs.readFileSync(source, 'utf8');
  // Keep local layout changes after the artifact styles, without changing the artifact.
  html = replaceOnce(html, '</style>', '</style><style id="local-layout">' + fs.readFileSync(new URL('./layout.css', import.meta.url), 'utf8') + '</style>');
  // Shorten displayed paths only. Context, persistence and Markdown exports use labelOf.
  html = replaceOnce(html, '\nconst dcls =', "\nconst localLabel = (label) => label.length > 15 ? '…' + label.split('.').slice(-3).join('.') : label;\nconst dcls =");
  // Lists and blockquotes can indent the anchor too. Let its slot span the answer
  // column while retaining its DOM position directly underneath that passage.
  html = replaceOnce(html, '\nfunction slotFor(blk) {', `
function localSlotInsets(slot) {
  let start = 0, end = 0;
  for (let el = slot.parentElement; el && !el.classList.contains('answer'); el = el.parentElement) {
    const s = getComputedStyle(el);
    start += (parseFloat(s.marginLeft) || 0) + (parseFloat(s.borderLeftWidth) || 0) + (parseFloat(s.paddingLeft) || 0);
    end += (parseFloat(s.marginRight) || 0) + (parseFloat(s.borderRightWidth) || 0) + (parseFloat(s.paddingRight) || 0);
  }
  slot.style.setProperty('--local-anchor-start', start + 'px');
  slot.style.setProperty('--local-anchor-end', end + 'px');
}
function slotFor(blk) {`);
  html = replaceOnce(html, '  blk._slot = slot; return slot;', '  blk._slot = slot; localSlotInsets(slot); return slot;');
  html = replaceOnce(html, "addEventListener('resize', () => { lastWhere = null; updateWhere(); });", "addEventListener('resize', () => { withStableScroll(() => threadEl.querySelectorAll('.slot[data-slot]').forEach(localSlotInsets)); lastWhere = null; updateWhere(); });");
  html = html.replaceAll("class: 'lbl', text: label }", "class: 'lbl', title: 'Doubt ' + label, text: localLabel(label) }");
  html = html.replaceAll('text: labelOf(n)', "title: 'Doubt ' + labelOf(n), text: localLabel(labelOf(n))");
  html = replaceOnce(html, "class: 'lbl', text: nextLabel(parent)", "class: 'lbl', title: 'Doubt ' + nextLabel(parent), text: localLabel(nextLabel(parent))");
  html = replaceOnce(html, '  chain.forEach((id, k) => {', `  if (chain.length > 2) whereEl.append(
    h('span', { class: 'sep', 'aria-hidden': 'true', text: '›' }),
    h('button', { class: 'crumb local-ancestors', type: 'button', title: 'Show the full doubt path', 'aria-label': 'Show all parent doubts', onclick: openDoubts }, '…'));
  chain.forEach((id, k) => {
    if (k < chain.length - 2) return;`);
  html = replaceOnce(html, "    whereEl.append(h('span', { class: 'sep', 'aria-hidden': 'true', text: '›' }));", "    whereEl.append(h('span', { class: 'sep' + (last ? '' : ' local-parent-sep'), 'aria-hidden': 'true', text: '›' }));");
  html = replaceOnce(html, "class: 'crumb ' + dcls(depthOf(n)), type: 'button'", "class: 'crumb local-parent ' + dcls(depthOf(n)), type: 'button'");
  html = html.replace('https://cdnjs.cloudflare.com/ajax/libs/marked/12.0.2/marked.min.js', '/vendor/marked.js')
    .replace('https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js', '/vendor/purify.js');
  html = replaceOnce(html, 'Tap any sentence to ask Claude about it.', 'Tap any sentence to ask GPT about it.');
  html = replaceOnce(html, 'const c = window.claude;', 'const c = window.doubtStackLocal;');
  // Keep artifact settings in a separate namespace from this local installation.
  html = html.replaceAll("'ds.'", "'ds.local.'");
  html = replaceOnce(html, "notes: '' }, LS.get('settings', {}));", `notes: '', tutorProfile: ${JSON.stringify(DEFAULT_LEARNER_PROFILE)} }, LS.get('settings', {}));`);
  const prompts = html.match(/const MAIN_RULES = `[\s\S]*?\nconst withNotes = [^\n]+;/);
  if (!prompts) throw new Error('The shared reader changed; update the local tutor prompt adapter.');
  html = replaceOnce(html, prompts[0],
    `const MAIN_RULES = ${JSON.stringify(LESSON_RULES)};\nconst DOUBT_RULES = ${JSON.stringify(DOUBT_RULES)};\n`
    + `const withNotes = (rules) => rules + (typeof settings.tutorProfile === 'string' && settings.tutorProfile.trim() ? '\\n\\nHow I learn:\\n' + settings.tutorProfile.trim() : '') + (settings.notes.trim() ? '\\n\\nMy additional preferences: ' + settings.notes.trim() : '');`);
  html = replaceOnce(html, "    p.append(seg('Doubt answers'", "    /* Local model controls replace the artifact tier controls.\n    p.append(seg('Doubt answers'");
  html = replaceOnce(html, '    const notes = h(\'textarea\'', `    */\n    window.doubtStackLocal.settings(p, h, settings, saveSettings, ${JSON.stringify(DEFAULT_LEARNER_PROFILE)});\n    const notes = h('textarea'`);
  html = replaceOnce(html, "text: 'Notes for your tutor'", "text: 'Additional tutor notes'");
  html = replaceOnce(html, "text: 'Sent with every new question and doubt.'", "text: 'Extra instructions to use alongside your learning preferences.'");
  html = replaceOnce(html, "modelTier: n.parent ? settings.doubtTier : settings.mainTier,", "kind: n.parent ? 'doubt' : 'lesson', sessionId: sess.example ? null : sess.id,");
  html = replaceOnce(html, "  S = sess; mode = 'session';", "  S = sess; mode = 'session'; window.doubtStackLocal.enterSession(sess);");
  html = replaceOnce(html, "  S = makeExample(); mode = 'start';", "  S = makeExample(); mode = 'start'; window.doubtStackLocal.home();");
  html = replaceOnce(html, '\ngoStart();', '\nwindow.doubtStackLocal.setStableScroll(withStableScroll);\ngoStart();');
  html = replaceOnce(html, "t.err = code === 'cancelled' ? null : code;", "t.err = code === 'cancelled' ? null : window.doubtStackLocal.describeError(e);");
  html = replaceOnce(html, 'ERR[t.err] || ERR.upstream_error', 't.err || ERR.upstream_error');
  html = replaceOnce(html, "if (RETRYABLE.has(t.err) && canRetry(n, i))", "if (canRetry(n, i))");
  html = html.replace(/<link rel="stylesheet" href="https:\/\/fonts.googleapis.com[^>]+>/, '');
  html = html.replace('<main id="main">', '<main id="main"><section id="local-account" class="notice" aria-label="ChatGPT account"></section>');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<style>body{margin:0}[hidden]{display:none!important}#local-account{margin:14px 0;display:grid;gap:10px;overflow-wrap:anywhere}.local-actions{display:flex;flex-wrap:wrap;gap:8px}.local-select{width:100%;max-width:100%;padding:9px;background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:8px}.chatgpt-signin{background:#000!important;color:#fff!important;border-color:#000!important;min-height:40px}#local-error{white-space:pre-wrap;color:var(--danger);font-size:.85rem}.local-dialog{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:12px;max-width:min(90vw,30rem)}.local-dialog::backdrop{background:var(--scrim)}</style>' +
    '<script src="/local/client.js"></script></head><body>' + html + '</body></html>';
}
