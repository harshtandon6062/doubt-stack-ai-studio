# Check the facts the context design rests on

Type: research
Status: claimed
Map: [Doubt Stack v2](../map.md)

## Question

[Ticket 10](10-feature-list.md) settled how the Tutor's context is built (Q11–Q12): the whole Source with a 1-hour cache bookmark, the doubt log append-only behind a second bookmark, a token budget with collapse to question + takeaway, one `claude -p` process per open doubt, subagents for noisy work. These facts were left unchecked. Find them on the pinned `claude` 2.1.332 (the one in `~/.local/share/doubtstack/`), with Harsh's Pro login, in a scratch folder:

1. **Automatic compaction off.** The binary contains `DISABLE_AUTO_COMPACT`, `DISABLE_COMPACT`, `autoCompactEnabled` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Which of them turns it off (or moves its trigger) under `claude -p --restricted` with stream-json input, and does `/compact` stay unavailable?
2. **Cache bookmarks.** How many `cache_control` breakpoints Claude Code itself places per request, so how many of the API's 4 are left for the Source, the section map/chapter and the doubt log. Does a second and third user-placed 1-hour block still pass through stream-json?
3. **Pro limits and caching.** Do cache reads count less than fresh input against the Pro plan's limits? Anthropic doesn't publish this; measure with the usage meter if there's no documentation.
4. **Subagents under lockdown.** With the Agent tool enabled, do `--restricted`, the deny rules and the stdio permission prompts still hold inside a subagent, and does stream-json mark its tool calls so the "What I did" trace can nest them?
5. **Process limits.** Memory per live `claude -p` process, and whether a process left open for hours keeps working (no fixed lifetime), to set the helper's live-process cap and idle timeout.

## Comments

### 30 Nov 2026 — research in progress

Claimed on `main`. [Pinned-build findings and evidence](../research/context-plumbing/findings.md) are recorded: compaction controls and manual dispatch checked; two explicit cache bookmarks fail on Haiku and Sonnet (one works through six Sonnet turns); child directory/deny/stdio restrictions and trace IDs checked; four-process memory measured. The Pro meter throttled both bounded trials, so an exact subscription discount remains unquantified.

The original two-hour idle experiment was interrupted by a host reboot, not an observed Claude timeout. A replacement two-hour test is running under a background research task. Keep this ticket claimed until its actual result is reconciled into the findings and map.

### From ticket 10, 30 Nov 2026

Ticket 10 now uses one caller bookmark, placed at the end of the doubt log, with each log entry its own content block. Please also check that a following doubt in a fresh process (the same Source, one more log entry, a different tail) reads the previous request's Source and log from the cache through lookback, rather than rewriting them. If it doesn't, ticket 10 falls back to the bookmark at the end of the Source.
