# Context plumbing: first-party documentation and source research

Researched 2026-11-30 for [ticket 21](../../issues/21-context-plumbing-checks.md). Read the repository's `CLAUDE.md` and `docs/agents/issue-tracker.md`. This is the documentation half of the investigation: no Claude processes, login or credential reads, runtime experiments, commits, pushes, or further delegation were performed.

**Evidence labels:** **Docs** means an explicit first-party documentation statement; **Source** means inspected public Anthropic SDK code; **Inference** means a proposed consequence, not verified behavior; **Unknown** needs the parent's pinned-binary experiments. Current documentation is mutable and is not itself proof of behavior in Claude Code **2.1.332**. SDK source below is pinned separately to commit `6c1b03f920981a5e93efae884a31fadbfabb9418` (2026-11-25); it is wrapper source, not the CLI implementation.

For final pinned-build conclusions and live experiments, see [findings.md](findings.md).

## Strongest findings

1. **Docs:** the compaction controls now have explicit official documentation. `DISABLE_AUTO_COMPACT=1` preserves manual compaction; `DISABLE_COMPACT=1` disables it too. See the control table below.
2. **Docs:** `/compact` is supported in Agent SDK sessions with existing history. “Unavailable because this is print mode” is not a safe premise. Its availability under the exact restricted launch remains an experiment.
3. **Unknown:** API support for four cache breakpoints does not establish how many caller slots Claude Code leaves available, or whether caller markers survive its request construction.
4. **Docs, limited scope:** Anthropic explicitly says cached project content consumes less subscription allowance in Claude chat. No Pro-specific cached-input weighting formula for Claude Code was found.
5. **Docs:** subagent messages expose a parent tool-call relationship suitable for nested tool traces. Permission inheritance is more nuanced than simply copying the parent's mode.
6. **Docs:** the hosting guide explicitly states there is no top-level session timeout. Its resource recommendation is provisioning guidance, not an RSS measurement.

These bullets summarize the cited evidence in the sections that follow.

## 1. Automatic and manual compaction

| Control | Documented behavior | Implication for the experiment |
| --- | --- | --- |
| `DISABLE_AUTO_COMPACT=1` | Disables context-limit auto-compaction and idle compaction, overrides `autoCompactEnabled`, keeps manual `/compact`. | Candidate when the application owns the automatic context budget. |
| `DISABLE_COMPACT=1` | Disables all compaction, including `/compact` and rewind summarization. | Stronger candidate if manual compaction must also be blocked. |
| `autoCompactEnabled: false` | Defaults to `true`; `false` disables automatic and idle compaction, while manual `/compact` remains. A disabling setting or environment override cannot be reversed by the other enabling it. | Pass through an explicitly loaded settings source. |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW` | Changes the token window; it is not an off switch. | Do not use an extreme value as a substitute for disabling compaction. |

**Docs:** variable semantics are in [Environment variables](https://code.claude.com/docs/en/env-vars#variables); Boolean setting semantics are in [`autoCompactEnabled`](https://code.claude.com/docs/en/settings-reference#autocompactenabled).

**Docs:** the auto-compact window is capped by the model's context window. A usable environment value outranks `--autocompact`, the saved command value, and `autoCompactWindow`; suffixes such as `200k` require v2.1.304+. The documented environment range is 100K–1M, with clamping or ignored invalid values. `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` can lower the trigger only in applicable early-compacting sessions; it cannot raise it. See [window configuration and value handling](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) and [environment reference](https://code.claude.com/docs/en/env-vars#variables).

**Docs:** `idleCompaction` requires v2.1.290+. Its documented eligibility covers interactive terminals, VS Code, and local/SSH Desktop Code sessions; it is not described as applying to an ordinary `-p` session. See [`idleCompaction`](https://code.claude.com/docs/en/settings-reference#idlecompaction).

**Docs:** the SDK command documentation lists `compact` in `system/init.slash_commands`, demonstrates sending `/compact` after a conversation, and describes `compact_boundary`. Too little history can yield a successful result saying there was nothing to compact, with no boundary. See [Commands in Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/skills#commands-in-agent-sdk-sessions) and [Compact history](https://code.claude.com/docs/en/agent-sdk/skills#compact-history-with-compact).

**Unknown:** exact interaction among these controls, `--restricted`, `client_composed`, and stream-json command dispatch in 2.1.332. Inspect the available command list, then exercise `/compact` on real prior history under each disabling control. An absent boundary on an empty conversation proves little. Do not infer that disabling compaction raises the model's context limit.

## 2. Cache breakpoints and one-hour TTL

**Docs — API contract:** explicit block markers use `cache_control`; one-hour markers use `{"type":"ephemeral","ttl":"1h"}`. There are four breakpoint slots per request. Top-level automatic caching uses one slot. Prefix matching includes everything before the marker; longer TTL markers must precede shorter ones. Entries refresh on reuse, and the documented lookback covers 20 positions. Caching does not remove tokens from the context window. See [API prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), especially [explicit breakpoints](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#explicit-cache-breakpoints) and [mixed TTLs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#mixing-different-ttls).

**Docs — Claude Code policy:** within included subscription usage, the main conversation normally requests one hour. Subagents and most helper requests normally receive five minutes; a server-controlled helper subset is an exception. Usage credits change the main default to five minutes. Explicit per-bucket TTL settings and environment variables require v2.1.242+. `FORCE_PROMPT_CACHING_5M=1` wins over those controls; otherwise the bucket environment value wins over its setting. Subagents start a separate cache rather than reading the parent's. See [Claude Code cache lifetime](https://code.claude.com/docs/en/prompt-caching#cache-lifetime) and [subagent caching](https://code.claude.com/docs/en/prompt-caching#subagents-and-the-cache).

**Docs:** Claude Code puts markers on system blocks and message entries, including mid-conversation system entries. Gateways must preserve them and block-form content. This specifies placement categories, not a fixed marker count. See [gateway feature pass-through](https://code.claude.com/docs/en/llm-gateway-protocol#feature-pass-through).

**Source:** the Python SDK serializes outgoing message dictionaries after `stamp_user_message()`, which returns the dictionary unchanged or copies it to add `client_composed`. There is no cache-field filtering in that path. See [`query.py`, `stamp_user_message` and `stream_input`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/_internal/query.py). This proves only wrapper transport behavior, not that the CLI forwards arbitrary block metadata to inference.

**Unknown:** no official fixed Claude Code breakpoint count or contractual pass-through of user-supplied stream-json `cache_control` was found. Therefore the number of spare slots is unresolved. Acceptance of two or three caller markers alone cannot establish preservation: the CLI might strip, replace, relocate, or coalesce them.

**Inference / experiment handoff:** count markers on the actual outgoing request, recording their positions and TTLs, for baseline and one/two/three caller markers. Repeat after another conversation turn and with Agent enabled. If request capture is unavailable, distinguish “accepted JSON” from “cache behavior observed.” Record `cache_read_input_tokens`, `cache_creation_input_tokens`, and the creation split `ephemeral_1h_input_tokens` / `ephemeral_5m_input_tokens`. Keep the model, tools, settings, and static prefix stable. Mixed TTL ordering can cause a rejection independently of slot count.

## 3. Pro allowance accounting

**Docs, qualified:** the Help Center states that reused cached project content counts less against usage limits, and expired content counts in full again. This is a qualitative subscription claim in the context of Claude projects. It does not specify Claude Code's Pro weighting. See [Usage limit best practices](https://support.claude.com/en/articles/9797557-usage-limit-best-practices).

**Docs:** Claude Code's `/usage` Session cost is an API-oriented estimate, not subscription billing. The plan breakdown is approximate local attribution. The guide also says that a one-line prompt still draws usage for the whole conversation even when history is reread at a cached rate. See [Manage costs](https://code.claude.com/docs/en/costs#using-the-usage-command) and [long-session usage](https://code.claude.com/docs/en/costs#why-usage-climbs-in-a-long-session).

**Docs:** Claude and Claude Code share Pro usage limits. A five-hour allowance period is distinct from the life of a CLI process. See [Claude Code with a paid plan](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan) and [usage versus length limits](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work).

**Unknown:** the exact contribution of fresh input, 5m/1h cache writes, cached reads, output, and helper requests to Pro's five-hour and weekly meters. API pricing and API input-rate-limit exemptions do not establish that formula. In particular, “cache reads cost 10%” is not a documented universal Pro allowance ratio, nor does “cached” mean free.

**Inference / experiment handoff:** a paired warm-versus-cold workload can support a qualitative result, but meter resolution, delayed updates, other account activity, output variation, and cache-write overhead complicate a numerical estimate. Preserve raw response usage separately from plan-meter changes; do not convert an API dollar estimate into a Pro percentage.

## 4. Subagents under restricted mode and nested traces

**Docs:** `--restricted` requires v2.1.248+, removes WebFetch and built-ins executing commands/code, confines built-in file tools, loads only managed settings and `--settings`, and refuses bypass mode. Individually named `--tools` can restore removed tools; explicitly supplied hooks/plugins/MCP may execute commands. This is narrower than an OS sandbox. See [`--restricted` in CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags).

**Docs:** explicit deny rules are evaluated before mode and allow rules, even in bypass mode. `allowedTools` pre-approves tools; it is not a tool-inventory allowlist, and callbacks see only calls not already resolved. See [permission evaluation](https://code.claude.com/docs/en/agent-sdk/permissions#how-permissions-are-evaluated) and [allow/deny rules](https://code.claude.com/docs/en/agent-sdk/permissions#allow-and-deny-rules).

**Docs:** subagents inherit the parent's `plan`, `acceptEdits`, `auto`, or `bypassPermissions` mode. Under a `default` or `dontAsk` parent, a configured subagent mode can apply; a requested bypass escalation is ignored (v2.1.267+). Tool definitions are inherited or narrowed through the subagent tool configuration. Thus “inherits permissions” does not mean every possible subagent mode equals its parent's. See [subagent permission modes](https://code.claude.com/docs/en/sub-agents#permission-modes) and [SDK subagent context](https://code.claude.com/docs/en/agent-sdk/subagents#what-subagents-inherit).

**Docs:** stream-json subagent messages carry `parent_tool_use_id`, pointing to the initiating Agent/Skill call; main messages use `null`. Default output includes child `tool_use` / `tool_result`; `--forward-subagent-text` adds text/thinking. Nested runs can be reconstructed through those IDs. See [Follow subagent messages](https://code.claude.com/docs/en/headless#follow-subagent-messages).

**Source:** the public Python parser preserves `parent_tool_use_id` on user/assistant messages and tool-call/result identifiers. See [`message_parser.py`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/_internal/message_parser.py).

**Source:** control requests carry a `request_id`; `can_use_tool` requests carry `tool_use_id` and optional `agent_id`. The callback context exposes that child identity, and the response returns a permission decision on the matching request. See [`types.py`, control protocol and `ToolPermissionContext`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/types.py) and [`query.py`, `_handle_control_request`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/_internal/query.py).

**Unknown:** exact restricted-mode inheritance and stdio approval routing inside Agent in 2.1.332. Test the child's actual inventory, harmless denied operations, and an operation requiring approval. Load deny rules via `--settings`, because the ordinary project/user settings are excluded by restricted mode. Capture whether the permission request carries an agent identity, whether allow/deny resumes only the intended call, and how the tool trace relates to that request. Also test any configured `acceptEdits` child: mode inheritance rules do not rule out that configuration under a Manual parent.

## 5. Process/session lifetime and resource sizing

**Docs:** Agent SDK hosting maps each session to a CLI subprocess. The guide explicitly says there is no top-level session timeout and no per-subagent wall-clock deadline; the subagent stall watchdog measures silence rather than total runtime. It recommends 1 GiB RAM, 5 GiB disk, and one CPU per freshly started agent as a starting allocation, while warning that memory grows with history/tool activity. These figures do not measure this pinned process's resident memory. See [Hosting: subprocess model](https://code.claude.com/docs/en/agent-sdk/hosting#the-subprocess-model), [resources](https://code.claude.com/docs/en/agent-sdk/hosting#resources), and [known limitations](https://code.claude.com/docs/en/agent-sdk/hosting#known-limitations).

**Docs:** streaming input keeps a session open for further messages; a single-shot query ends after the answer. A result ends a response and need not mean the streaming connection has ended. See [Send messages to a running agent](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode).

**Source:** the Python transport launches stream-json input/output over pipes. Its query code explicitly keeps stdin open for bidirectional controls and closes it when the prompt stream and run finish. See [`subprocess_cli.py`, `_build_command` and `connect`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/_internal/transport/subprocess_cli.py) and [`query.py`, `wait_for_result_and_end_input`](https://github.com/anthropics/claude-agent-sdk-python/blob/6c1b03f920981a5e93efae884a31fadbfabb9418/src/claude_agent_sdk/_internal/query.py).

**Docs:** after stdin closes, print-mode background work normally gets a ten-minute continuous idle-wait cap, subject to documented exceptions. This is an exit-phase wait, not a maximum lifetime of a conversation with stdin open. See [Background tasks at exit](https://code.claude.com/docs/en/headless#background-tasks-at-exit).

**Unknown:** RSS/PSS per idle/warm/busy process, memory growth under this tutor workload, and survival of several idle hours with the real Pro login. No docs guarantee immunity to authentication expiry, network errors, resource exhaustion, or usage limits. Cache expiry and allowance reset are not process expiry.

**Inference / experiment handoff:** sample the process tree, not only the parent PID, after startup, several turns, a representative large Source, and Agent work. Keep stdin open during the multi-hour idle test, then send a short follow-up. Report the observed duration as a lower bound, not proof of infinite lifetime. A live-process cap should use representative peak memory with headroom; the idle timeout is an application policy informed by measurements.

## Remaining questions for pinned-binary synthesis

| Ticket concern | Evidence still needed |
| --- | --- |
| No automatic compaction | Behavior of each off control under the exact restricted stream-json launch; explicit `/compact` availability and dispatch. |
| Source/map/log bookmarks | Baseline and dynamic outgoing marker counts; preservation of two/three caller 1h markers; TTL ordering; actual hits. |
| Pro benefit | Qualitative warm/cold allowance change; any defensible numerical estimate clearly separated from API pricing. |
| Child lockdown | Restricted tool inventory, inherited deny enforcement, stdio approval identity/round-trip, and nested trace links. |
| Helper cap and timeout | Representative process-tree memory plus an hours-long idle/resume observation. |

Documentation research alone resolves none of those binary observations. It does narrow the expected behavior and identifies assumptions that the experiments should challenge.
