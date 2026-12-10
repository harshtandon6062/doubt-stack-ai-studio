# 06: Streaming KaTeX math rendering with stable Anchors

**What to build:** Render mathematical notation in Tutor answers using pinned KaTeX—incrementally as answers stream—without breaking text Anchor offsets across formulas, and extract clean TeX from KaTeX formulas on host pages when anchoring Doubts.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Tutor prompt allows standard inline and display LaTeX math where appropriate, and answers render Markdown (Marked + DOMPurify) and math (pinned KaTeX) incrementally by freezing finished top-level tokens into stable DOM nodes while updating only the active streaming tail token.
- [x] Anchoring a nested Doubt on text before, across, or after a KaTeX formula inside a Tutor answer records accurate quote/offsets that survive re-renders, folding/unfolding, and Lesson reloads without shifting onto the wrong words.
- [x] On host pages using KaTeX (which render duplicate MathML and HTML DOM trees), the Anchor extractor reads the single TeX source from `annotation[encoding="application/x-tex"]` rather than duplicating garbled math text into the quote or saved snapshot.
- [x] Works cleanly inside both Shadow DOM inline cards (loading KaTeX styles/fonts cleanly under strict host CSP) and the extension side panel.
- [x] Verified offline in Chromium with streamed Markdown + inline/display KaTeX answers, nested Doubts anchored around formulas, and host-page KaTeX fixtures.

Implementation: shared `DSAnswer` incremental renderer and `DSLogical` canonical TeX
mapping; pinned bundled KaTeX 0.16.11. Parent Turn/block/UTF-16 offsets survive
reconstruction, and Source/AI-answer snapshots use the same math convention.
See `v2/extension/RENDERING.md` for the reusable interfaces for tickets 13 and 17.

Validation: offline Chromium stream/selection/host-formula/reload/Trusted Types
checks plus real unpacked-extension Chrome strict-CSP math, font loading and
formula metric checks, using the fake Tutor. No authenticated Tutor is required.
