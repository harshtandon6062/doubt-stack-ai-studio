# 14: Opt-in Watch two-stage fact-check scanner

**What to build:** Add the opt-in `Watch` Fact-check level that proactively scans completed AI Chat responses, articles on Lesson start, scrolled sections of long PDFs, and the Tutor's own answers using a configurable two-stage claim-lister → judge pipeline, surfacing only material, evidence-backed margin marks while suppressing noise and duplicate warnings.

**Blocked by:** 13: Fact-check levels (Off, Notice, Check), Flag UI, and "Check this whole answer or page"

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] When a Lesson's Fact-check level is `Watch`, Watch triggers automatically on each newly completed AI Chat response, once on Lesson start for articles, on newly scrolled sections of long PDFs, and on finished Tutor answers (never scanning pages outside an explicit Lesson). (verified with fakes; manual check pending)
- [x] Stage 1 (claim lister) uses a configurable model (Setting, default Haiku) to extract up to N checkable claims (Setting, default 12: facts, numbers, API names, complexities) from the newly completed text.
- [x] Stage 2 (judge) uses a configurable model (Setting, default one tier above the Tutor—Opus when Tutor is Sonnet or Opus, Sonnet when Tutor is Haiku) to evaluate only those extracted candidates against the full saved Source/answer, enforcing the strict checkable-evidence rule (dropping "not sure" findings completely), prioritizing material mistakes over trivial nits, and suppressing repeated warnings already flagged or dismissed across Source and Tutor text.
- [x] Watch renders at most M margin marks per response (Setting, default 3; zero marks when no material issue holds), where clicking a margin mark opens the same "Tutor disagrees" Flag block with Dismiss support (and hides Send to chat on Flags targeting Tutor text).
- [x] All Watch settings (lister model, judge model, max claims per scan, max marks per response) are editable in Settings and apply cleanly without crashing on malformed model JSON (recovering fenced JSON cleanly).
- [x] Verified offline via the fake Tutor binary emitting Stage 1 claim lists and Stage 2 verdicts (including duplicate claims, unverified claims, and >3 candidate issues) to prove capping, materiality filtering, repeat/dismissal suppression, and margin-mark rendering.

Verification: real helper/native protocol + fake CLI and offline Chromium (`v2/test/watch.test.mjs`). Live signed-in Chat completion and real long-PDF scrolling: verified with fakes; manual check pending.
