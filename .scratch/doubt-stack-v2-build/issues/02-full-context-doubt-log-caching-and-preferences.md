# 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences

**What to build:** Upgrade the Tutor's Context model to Full context by default on Sonnet 5.5, backed by an append-only Doubt log, a single 1-hour cache bookmark, automatic one-line Takeaways, a configurable token budget that batch-collapses older entries, an "Only this thread" (Path) option with visible Context mode tags, persistent Tutor preferences, and the Tutor's third-person voice rules.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] Default Tutor model is Sonnet 5.5 (configurable in Settings alongside model tier and reasoning effort); Follow-ups reuse the Doubt's warm Tutor process when settings and prefix are unchanged and prepend any new Doubts asked elsewhere in the Lesson since the previous Turn.
- [ ] Every draft input offers Full context (default) and an "Only this thread" toggle sending only the Source plus this Doubt's Path; the starting mode inherits sensibly and can always be changed before sending, and every rendered and saved Turn displays its Context mode tag (`Full` or `This thread`).
- [ ] Prompt blocks are assembled in strict stability order: standing Tutor rules + `~/DoubtStack/preferences.md` → tool definitions → whole saved Source snapshot (never edited to mark the Anchor) → append-only Doubt log in creation order (one content block per entry containing label, thread/passage reference, question, answer, short sources list, and Takeaway; never raw tool output or thinking) → changing tail (focus pointer, Anchor quote/paragraph/after, Fact-check level, question, and current thread repeated in full if collapsed).
- [ ] Exactly one caller `cache_control: { type: "ephemeral", ttl: "1h" }` bookmark is placed at the end of the Doubt log (or at the end of the Source when the log is empty), respecting the 20-block lookback limit; if a cache-marker HTTP 400 (`is_error: true`) occurs, the backend restarts and rebuilds cleanly without caller markers.
- [ ] Every Tutor answer ends with a one-line Takeaway parsed and stored on the Turn without an extra model call.
- [ ] When the Doubt log exceeds the configurable token budget (default ~60–80k tokens), the oldest half of full log entries collapses in one batch to question + Takeaway so subsequent Doubts keep an identical cacheable prefix; automatic CLI compaction stays disabled (`DISABLE_COMPACT=1`).
- [ ] `~/DoubtStack/preferences.md` can be viewed and edited from Settings and is sent in the cached top-of-prompt rules across all Lessons.
- [ ] Tutor standing rules enforce naming the Source's author in the third person ("the chat says…", "the article…"; "I" only for the Tutor's own earlier answers) and reusing the passage's own terminology (adding a common name once in brackets when helpful).
- [ ] Verified offline through the fake Tutor binary echoing received content blocks, cache markers, and system prompts, covering single-bookmark placement, log append order, batch half-collapse, warm Follow-up deltas, 400 marker-error recovery, and Takeaway persistence.
