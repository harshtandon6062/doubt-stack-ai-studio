# Can Doubt Stack use Harsh's ChatGPT and Gemini subscriptions, directly or through T3?

Type: research
Status: claimed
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
