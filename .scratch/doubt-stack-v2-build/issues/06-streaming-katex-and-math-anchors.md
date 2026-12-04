# 06: Streaming KaTeX math rendering with stable Anchors

**What to build:** Render mathematical notation in Tutor answers using pinned KaTeX—incrementally as answers stream—without breaking text Anchor offsets across formulas, and extract clean TeX from KaTeX formulas on host pages when anchoring Doubts.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] Tutor prompt allows standard inline and display LaTeX math where appropriate, and answers render Markdown (Marked + DOMPurify) and math (pinned KaTeX) incrementally by freezing finished top-level tokens into stable DOM nodes while updating only the active streaming tail token.
- [ ] Anchoring a nested Doubt on text before, across, or after a KaTeX formula inside a Tutor answer records accurate quote/offsets that survive re-renders, folding/unfolding, and Lesson reloads without shifting onto the wrong words.
- [ ] On host pages using KaTeX (which render duplicate MathML and HTML DOM trees), the Anchor extractor reads the single TeX source from `annotation[encoding="application/x-tex"]` rather than duplicating garbled math text into the quote or saved snapshot.
- [ ] Works cleanly inside both Shadow DOM inline cards (loading KaTeX styles/fonts cleanly under strict host CSP) and the extension side panel.
- [ ] Verified offline in Chromium with streamed Markdown + inline/display KaTeX answers, nested Doubts anchored around formulas, and host-page KaTeX fixtures.
