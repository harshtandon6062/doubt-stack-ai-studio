# Can Doubt Stack use Harsh's ChatGPT and Gemini subscriptions, directly or through T3?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

The helper runs Harsh's own `claude` on Pro ([Which platform?](09-platform.md)). Harsh also pays for ChatGPT and Gemini. Could the tutor run on those plans too, so he can choose which subscription answers a doubt, or which one checks a claim?

There are two routes to compare:
- **Through T3 Code.** T3 Code already drives Claude, Codex and agy on his plans. The helper would create a T3 thread for each question and read the reply back (`t3 thread send`, `t3 thread show --json`).
- **Directly.** The helper calls each provider's own CLI behind the same dividing line it already has around asking Claude. That means `codex exec` for ChatGPT (`codex` 0.172.0 is on the laptop) and the Gemini CLI (`gemini -p`, not installed) or agy for Gemini.

For each route and provider, find out:
- **A one-off call with our own context.** Can it take our prompt (rules, Path, passage, question) without a project, a repo or a saved thread? [Could v2 be a fork of T3 Code?](11-fork-t3-code.md) found that T3 has no such call, so check whether that still holds.
- **Streaming.** Does it stream text as it goes, and how long until the first text?
- **Lockdown.** Can it run read-only, confined to the Lesson folder, with no shell and no file writes, matching the rules in [Context beyond the page](14-context-beyond-the-page.md)? Through T3, these rules would depend on each provider's permission settings in T3, not on the helper.
- **Tools.** Does it support web search, image input, and approval prompts the helper can answer (like `can_use_tool` on `claude -p`)?
- **Terms.** Does the plan allow being driven this way for personal use? [Is a product that runs on each user's own Claude plan allowed?](03-product-terms.md) found `claude -p` the T3 way grey, and the 12 Nov 2026 Usage Policy change tightened it. OpenAI's and Google's terms are unchecked.
- **Cost on the plan.** How quickly would a study session use up each plan's limits?

## Why it matters

- **Choice.** It lets Harsh use whichever subscription he likes, or the one with limit left that day.
- **Fact-checking.** A check from another provider is more independent: GPT checking an Opus answer is less likely to share its mistakes than another Claude model would be. This fits the Watch and Check levels from [What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md).

## Not part of this question

- Which features make v2: that's [Which features are in v2?](10-feature-list.md). v2 can ship on `claude -p` alone and add providers later, so that ticket isn't blocked on this one.
- Reading a chat's data through a site's internal API: [Context beyond the page](14-context-beyond-the-page.md) covered that.

The answer should be a table of provider × route → each point above, plus a recommendation: direct CLIs, T3, or neither for v2.

## Answer

**Use the direct CLIs, not T3. For v2, add ChatGPT through `codex app-server` as a second backend behind the dividing line, after shipping on `claude -p`. Leave Gemini out for now.** Tested on Harsh's laptop on 30 Nov 2026 with `codex` 0.172.0 on ChatGPT Plus, `agy` 1.5.17 and `t3` v0.1.13. The lockdown checks used a prompt that obeys everything, run against a canary folder. Details, commands and timings are in [research/other-subscriptions/findings.md](../research/other-subscriptions/findings.md). The probe scripts are in `research/other-subscriptions/probes/`.

| | ChatGPT direct (`codex app-server`) | ChatGPT through T3 | Gemini direct (`agy acp`, with `agy -p` in brackets) | Gemini through T3 | Claude direct (today, for comparison) |
|---|---|---|---|---|---|
| **One-off call with our context** | Yes. `baseInstructions` replaces Codex's prompt, threads are `ephemeral`, and any folder works. About 6.3k input tokens after switching off Harsh's plugins, skills and sub-agents (14.6k as is). | No. Each doubt becomes a saved T3 thread in a project, with the coding prompt and T3's tools. [Ticket 11](11-fork-t3-code.md)'s finding holds. | Partly. A custom agent file in the Lesson folder (`--agent`, works in both modes) replaces the system prompt and trims the tools to about 3.4k tokens. Global and parent `AGENTS.md`/`GEMINI.md` are still added. | No, as with ChatGPT through T3. Not run. | Yes, with `--system-prompt`. About 4.8k tokens. |
| **Streaming, first text** | Yes, with deltas. New thread 4.9 s (GPT-6 Luna) or 10.2 s (GPT-6.2 Sol); Follow-up 1.2–1.3 s. `codex exec` doesn't stream. | No. `--wait` returns the whole reply: 7.5 s new, 3.1 s Follow-up (Claude Haiku 4.3 s). | Yes. Over ACP the session is ready in 4.5–5.5 s, then first text comes about 4 s after each doubt or Follow-up. (`agy -p`: 7–14 s to start, first text at 11–13 s.) | Not run. | Yes. 2 s new, 1–1.6 s Follow-up. |
| **Lockdown** | Yes, in Doubt Stack's own code. With the shell and Harsh's `node_repl` MCP server off, no reads or writes are possible, and `apply_patch` waits for approval. A helper-defined `read_lesson_file` tool (`dynamicTools`) refused `.env`, `../..`, the outward symlink and an absolute path. Codex's own sandbox can't start here (Ubuntu blocks user namespaces) and fails closed. | No. Threads run in `runtimeMode: full-access` (no sandbox, no approvals), and the CLI can't change that. | Weak. Over ACP, reads inside the folder never ask, and a planted `.env` was read and printed, because deny rules didn't apply in that mode. Reads outside the folder ask, and a rejection held. (`agy -p`: deny rules hold, but `/tmp` is readable without a prompt.) In both modes a refusal ends the turn with an empty answer. | No (full access). | Yes. `--restricted`, 13/13 blocked. |
| **Web search** | Yes, hosted. It can also open pages, and neither asks for approval. | Yes (the provider's own tool). | Yes, with cited links. | — | Yes. WebFetch waits for approval. |
| **Image input** | Yes (`localImage`). | T3's app can attach them; `t3 thread start` has no image flag. | Yes over ACP, which is what T3 uses. Not in `agy -p` (text only). | T3's app can attach them; the `t3` command can't. | Yes. |
| **Approvals the helper answers** | Yes. JSON-RPC requests for commands, file changes and MCP calls, plus helper-defined tools. | None asked in full-access mode. | Partly. Over ACP, reads outside the folder arrive as permission requests the helper can reject; reads inside the folder never ask. `agy -p` has none. | — | Yes (`can_use_tool`). |
| **Terms** | Clearest. `codex exec` is for "scripts and CI", app-server for your "own product", and Sign in with ChatGPT documents plan use for "open-source and locally hosted apps". No sharing credentials and no getting round limits. | The same OpenAI terms. | Risky. The FAQ calls `agy -p` "intended for direct scripting", but says wrapping it "inside third-party ... applications" is "not supported under consumer plans". The terms call third-party access a breach that can suspend the account. | Worse: T3 wrapping `agy` is the case the FAQ names. | Grey, as in [ticket 03](03-product-terms.md); accepted for personal use in [ticket 09](09-platform.md). |
| **Cost on the plan** | The meters can be read (5-hour and weekly %). A dozen small Luna turns moved the 5-hour meter 27% → 28%. OpenAI estimates 350–3,000 Luna or 15–180 Sol messages per 5 hours on Plus, so a 30–60-doubt session is a few percent on Luna and a large share on Sol. | The same meters, plus the full coding prompt on every thread. | Not visible. Google publishes no numbers ("high, generous quota" on AI Pro, refreshed every 5 hours up to a weekly cap). | Same as direct. | `rate_limit_event`. About 4.8k tokens per doubt. |

**Why not T3:** it has no one-off call and no streaming from the CLI. It runs the tutor with full access, puts a visible thread in Harsh's sidebar for every doubt, and its Gemini driver is the case Google's terms rule out.

**Why ChatGPT direct:** it matches `claude -p` almost point for point: streaming, a replaceable prompt, image input, approvals over a protocol, and readable plan meters. OpenAI's terms are the clearest of the three. One process can hold many threads. A second provider also gives the independent check that [ticket 15](15-job-next-to-the-main-chat.md) wants ("confirm a flag with a web search or a stronger model").

**Why not Gemini yet:** over ACP (the way T3 drives it), agy streams, takes images and answers in about 4 s, so speed and images aren't the blockers. Corrected after Harsh pointed out that images work in T3. Two blockers remain. First, Google says wrapping `agy` in an application isn't supported on consumer plans, and that covers a helper and T3 alike. Second, its lockdown is the weakest of the three. Over ACP, reads inside the folder never ask (a planted `.env` was printed), deny rules didn't apply, and any refusal ends the turn with no answer. If Gemini is wanted later, use a Google AI Studio API key under the bring-your-own-key fallback.

**For the spec, if the Codex backend goes in:**
- Pin `codex` the way `claude` is pinned. The app-server is marked experimental, and `dynamicTools` needs `experimentalApi`.
- Lock down with the arguments in `probes/codex-lockdown-args.txt` and give the tutor file reads through a helper-defined tool. Or use a separate `CODEX_HOME` with its own login, so that plugins Harsh adds later don't leak in (untested).
- Start a thread when a doubt opens, to hide the roughly 3 s set-up.
- Set `serviceTier` explicitly, because Harsh's config uses `priority`.
- Codex's web search opens pages without asking. Either accept that, or try `web_search = "cached"`.

**Not verified:** Gemini CLI with an AI Pro login (personal logins moved to `agy` on 18 Jun 2026), deny rules from the global agy settings file under ACP (not tried, because T3 uses that file), Codex's sandbox after the AppArmor fix, which Google tier the `agy` login is on, and OpenAI's data-use setting. The plan-use figures are rough.

### Amended 30 Nov 2026 (ticket 15 session)

- The answer quotes ticket 15's discussion, "confirm a flag with a web search or a stronger model". The grilling dropped that step. A flag needs evidence Harsh can check, with no separate confirmation (see ticket 15's "Settled so far"). A second provider is still useful as Watch's checker: see [ticket 10](10-feature-list.md) and [the Watch test](19-watch-test.md).
