# Check the facts the context design rests on

Type: research
Status: resolved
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


## Answer

Resolved 30 Nov 2026. [Findings, primary sources and reproducible probes](../research/context-plumbing/findings.md).

1. **Compaction:** `DISABLE_AUTO_COMPACT=1` and explicit `autoCompactEnabled:false` turn automatic compaction off but leave manual `/compact`. `DISABLE_COMPACT=1` disables both; use it for the Tutor. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` changes the trigger, not the off state. `--disable-slash-commands` alone does not disable automatic compaction.
2. **Bookmarks:** the tested initial Pro requests already have three Claude Code markers. Two caller markers fail with five total; three fail with six. One works on Haiku and Sonnet. Ticket 10's follow-up also **passes**: with one block per log entry and the sole one-hour bookmark at the log's end, fresh Sonnet processes reuse the previous Source and log through lookback when an entry is appended and the tail changes. The second append also hit; changing the Source was a cold control. The Source-only fallback is not needed for this tested pattern. Keep the documented 20-block lookup limit and cache-miss/rebuild handling in the spec.
3. **Pro allowance:** cache hits and cross-process reuse are confirmed. After two throttled attempts, a cooled-down bounded meter trial succeeded: one fresh Source plus three cached rereads moved the five-hour meter by one percentage point; three fresh Sources moved it by four. This supports a caching benefit, but the mixed batches, integer meter, possible reporting delay and unexcluded account activity do not establish an exact weighting formula. The trial stopped at its five-percentage-point budget before the final warm-only batch. API list-price savings must not be presented as Pro quota percentages.
4. **Children:** the tested child inherited the explicit `.env` deny and restricted cwd boundary; WebFetch reached the host's stdio approval handler and its denial held. Child tool messages have `parent_tool_use_id`, tool result IDs and agent IDs for the nested trace. Keep explicit child tool policies and track background child completion separately from the parent's first result.
5. **Processes:** four initialized processes peaked around 736 MiB summed RSS / 497 MiB summed PSS in the measured workload. The same pinned subprocess successfully answered after two hours idle with stdin open, remembered `ORCHID`, and exited 0 with no compaction or orphan process. This is a two-hour lower bound, not infinite-lifetime proof. Start with four warm processes and ten-minute idle eviction, rebuilding from saved Turns; budget extra memory for tools and long histories. [Lifetime evidence](../research/context-plumbing/lifetime.md).

The interrupted first soak was a host restart, not a Claude timeout. No application code changed.
