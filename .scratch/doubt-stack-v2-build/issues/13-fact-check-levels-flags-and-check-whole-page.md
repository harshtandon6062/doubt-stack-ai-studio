# 13: Fact-check levels (Off, Notice, Check), Flag UI, and "Check this whole answer or page"

**What to build:** Give the student explicit control over how closely the Tutor checks passages they are reading (Off, Notice, Check), render verifiable "Tutor disagrees" Flags on both Source text and the Tutor's own earlier answers with persistent passage marks and Dismiss suppression, and add an uncapped "Check this whole answer or page" action that works at any Fact-check level.

**Blocked by:** 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Settings hold a default Fact-check level (default `Notice`, selectable among `Off`, `Notice`, `Check`, and `Watch` once Watch lands) plus an "Ask for a level on each new Lesson" toggle (on by default); when on, starting a new Lesson shows a non-blocking card pre-selected to the default level (never blocking the first Doubt) and saves the chosen level on the Lesson.
- [x] Prompt tail instructions vary strictly by Fact-check level (never invalidating the cached Source/Doubt-log prefix): `Off` explains only; `Notice` flags only when spotting a problem while answering; `Check` checks every Doubt's passage and opens with an explicit verdict (`Holds`, `Tutor disagrees`, or `Couldn't check`).
- [x] Every Flag enforces the checkable-evidence contract: reading the full saved Source first, requiring a quoted source line with link, two quoted contradicting passages, or full code/calculation (never flagging without evidence—at most an inline "I'm not sure this holds, because…"), and applying equally to the Tutor's own earlier answers (labelled as the Tutor's earlier Doubt).
- [x] A Flag renders as a distinct "Tutor disagrees" block (never "Correction") at the top of the answer showing the quoted claim, verifiable evidence, and one line on what the Tutor thinks is right, and leaves a persistent mark on the passage.
- [x] Clicking Dismiss removes the Flag's mark and records the passage in the Lesson's dismissed-Flags list so future Turns do not re-flag that passage within the Lesson.
- [x] "Check this whole answer or page" works at every Fact-check level (including `Off`), creates a Doubt anchored to the whole answer or whole Source, reports all material claims without a 3-mark cap (each marked `Holds`, `Tutor disagrees`, or `Couldn't check`), and marks every Flagged passage on the page.
- [x] Verified offline via the fake Tutor binary and Chromium tests checking Off/Notice/Check prompt tails, Flag block rendering on Source and Tutor text, Dismiss persistence across reload, and "Check this whole answer or page".


Implementation notes: verdicts are saved in `doubts[].turns[].factChecks`;
`Tutor disagrees` entries are Flags. Each stores `quote`, `quoteHash`, `target`,
`verdict`, `evidence`, and `right`. Empty target means Source; `{ doubtId, turnId }`
binds an earlier Tutor Turn. Suppression lives in `lesson.dismissedFlags`.
See `v2/README.md` for the complete consumer contract. The Fact-check picker shares
ticket 16's Topic setup card; marks use ticket 06's logical-text Anchor APIs.
Offline verification uses the real helper, fake Tutor binary, and Chromium.
Optional manual check: repeat a Source/Tutor Flag and whole-page audit with a real
Claude login to inspect evidence quality and the structured-output behavior.
