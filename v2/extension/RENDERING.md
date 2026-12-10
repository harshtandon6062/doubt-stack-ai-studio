# Shared Markdown, math and Anchor interfaces

Load the bundled Marked, DOMPurify and KaTeX scripts, `vendor/katex/styles.js`,
`answer-renderer.js`, `logical-text.js` and `sentence.js` before rendering answers.
The manifest, service worker re-injection, side panel and PDF reader all do this.

`DSAnswer.render(element, text, { final })` owns a per-element answer view. Marked
lexes the active tail as GFM plus `$...$`, `$$...$$`, `\(...\)` and `\[...\]` math. Only changed
top-level tokens are sanitized and rendered; unchanged token nodes remain intact.
A list, table, open fence or paragraph stays a single mutable tail token until
Marked recognizes its boundary. Reference definitions can invalidate earlier
reference links, so the view re-lexes the answer when link definitions change
and updates the affected suffix while retaining unchanged preceding nodes. Replacing the answer or stripping its final Takeaway invalidates only
the changed suffix. Pass `final: true` for terminal/saved answers.

Math is recognized by Marked extensions, outside code. DOMPurify sanitizes the
Markdown first; pinned KaTeX then fills inert formula placeholders with
`trust: false`, bounded expansion and size. If HTML parsing is blocked (including
Trusted Types), the entire view falls back to plain text. External links receive
`target="_blank"` and `rel="noopener noreferrer"`.

Use `DSAnswer.styleSheet()` with a ShadowRoot's `adoptedStyleSheets`. It also
registers just the font faces in a document-level constructed sheet because
Chromium ignores font declarations inside Shadow DOM. Extension
pages load `vendor/katex/katex.min.css`. Display formulas scroll horizontally.

`DSLogical` defines canonical text. A formula is an atomic unit whose text is the
single annotation TeX wrapped in `$...$` (inline) or `$$...$$` (display). Ordinary
text retains DOM whitespace. DOM mapping snaps formula boundaries to the entire
formula rather than trying to address its decorative glyphs. Selected fractions,
subscripts and MathML never leak duplicate text into quotes or offsets.
`DSLogical.replaceMath(clone)` applies the same convention to Source snapshots
and AI-answer extraction, without changing the host page.

`DSText` captures `textVersion: 'tex-v1'` Anchors. `start` and `end` are half-open
UTF-16 offsets in the canonical text of the start block, before quote whitespace
normalization. For a selection spanning blocks, quote recovery is authoritative.
Nested answer Anchors also retain `doubtId`, immutable `turnId` and deterministic
`block` index. Rebuilding, folding or reloading the view reconstructs those block
indices. `DSText.findAnchor(root, anchor)` resolves offsets with quote validation,
then falls back to quote/prefix recovery within that same parent Turn. It returns
null when that Turn is absent, so another Follow-up's identical text is never
silently substituted. Legacy Anchors continue to use quote/prefix recovery.

Future Flag and saved-reader views should call these interfaces instead of
introducing another Markdown renderer or reading KaTeX's `textContent`.
