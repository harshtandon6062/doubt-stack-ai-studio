# 04: Huge-Source windowing and section contents page

**What to build:** Handle very large Sources (above ~50k tokens, such as long PDFs or tool-heavy T3 Code threads) without pushing the Tutor into degraded long-context quality by splitting them into sections, generating a one-time Haiku contents page, and sending the contents page plus the Anchor's section and immediate neighbours under the single cache bookmark while allowing on-demand search of the full saved Source.

**Blocked by:** 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] When a Source snapshot exceeds the huge-Source threshold (~50k tokens), the helper partitions it into deterministic sections (respecting headings/pages where available, or fixed-size windows) and stores the section boundaries in Lesson metadata.
- [x] A one-time Haiku call generates a one-line summary for each section and caches the resulting contents page on disk so subsequent Doubts never regenerate it for the same snapshot.
- [x] For any Doubt on a huge Source, the prompt sends: Tutor rules/preferences → tools → contents page → full text of the section containing the Anchor plus its immediate previous/next neighbours → append-only Doubt log → single 1-hour cache bookmark at the end of the log (or end of the active Source window if the log is empty) → tail.
- [x] Moving to a different section rewrites only from the active Source section onward while instructing the Tutor that it may read or search other sections in the saved `source.txt` / snapshot file when needed.
- [x] Normal-sized Sources (below the threshold) continue sending the full Source snapshot unmodified with zero extra Haiku summarization calls.
- [x] Verified offline using a synthetic >50k-token Source and the fake Tutor binary checking section splitting, one-time summary persistence, prompt block contents, single-bookmark constraint, and section switching.

Implementation uses fixed 12,000-character windows with exact saved-text offsets. Contents and summaries are persisted per snapshot; a separate cross-process lock deduplicates concurrent first asks. Failed summary jobs save a labelled fallback, while interrupted jobs resume. Offline coverage includes real helper processes, recaptures/restarts, warm window changes, long Doubt logs, and Chromium host capture above the threshold. Real Claude login/model availability remains a manual smoke check.
