# 17: Full-tab Lesson reader, side-panel Copy layout, and Revision summaries with Markdown export

**What to build:** Turn accumulated Doubts into durable revision material: a full-tab Lesson reader for studying saved Lessons even when the original page is gone or changed, a side-panel Copy layout reusing that reader at panel width, instant zero-model Revision summaries per Lesson or Topic built from Takeaways and Flags, an optional written-summary generator, and Markdown export.

**Blocked by:** 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences; 16: Topics, new-Lesson setup card, and cross-Lesson search

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] A full-tab Lesson tab renders any saved Lesson's immutable Source snapshot with its highlights, Flags (when present), and nested inline Doubts (excluding `/btw` and deleted Doubts), letting the student read, fold/unfold, and continue asking Doubts even if the original web page is offline, changed, or unsupported for inline cards.
- [x] The side panel's layout Setting offers two choices—`References` (default) and `Copy`—where `Copy` reuses the Lesson tab's reader component at side-panel width with Doubts rendered under their paragraphs.
- [x] A Revision summary view compiles instantly with **zero model calls** for either a single Lesson or an entire Topic, listing each non-deleted, non-`/btw` Doubt's question and saved Takeaway, any Flags, and a clickable link back to the anchored passage in the Lesson tab.
- [x] An optional "Write me a summary" button generates a cohesive written revision summary from the Lesson or Topic's Takeaways on demand.
- [x] Markdown export saves a clean `.md` revision file for a Lesson or Topic via Chrome's downloads API (never including disposable `scratch/` files, deleted Doubts, or unkept `/btw` Doubts).
- [x] Verified offline in Chromium and Node tests covering the full-tab Lesson reader, side-panel `References` ↔ `Copy` switching, zero-model Lesson/Topic Revision summaries, optional written summary via fake Tutor, and Markdown export contents.

Verification: offline Node/native-helper and headless Chromium checks use the fake Tutor and Chrome API boundary adapters. Real-profile extension reload and a manual Chrome download remain optional smoke checks.
