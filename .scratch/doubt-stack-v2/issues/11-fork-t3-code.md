# Could v2 be a fork of T3 Code?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

Could Doubt Stack v2 be built by forking T3 Code (pingdotgg/t3code) and replacing its chat UI with a reading view, keeping its plumbing for talking to several AI providers?

Background: T3 Code is an open-source app that drives the agent CLIs a user already has installed (Claude Code, Codex), so each user brings their own subscription. [Is a product that runs on each user's own Claude plan allowed?](03-product-terms.md) found that it uses the Agent SDK TypeScript package pointed at the user's installed `claude` binary, and that driving the CLI this way is a grey area for a product, tightened by a Usage Policy change on 12 Nov 2026. Harsh's idea: fork it, keep the provider and session plumbing, and swap the UI.

Find out, from primary sources (the t3code repo, its license and docs, and Anthropic's terms where they apply):
1. **License and fork terms.** What license is it under, and what does a fork have to keep or publish?
2. **Architecture.** What is it built with (desktop app, local web server, frameworks)? How is the UI separated from the provider and session layer, and how much of a fork would be rewritten to get a reading view with tap-to-anchor doubts?
3. **Providers.** Which AI providers and CLIs does it support today, and how does each authenticate (subscription login, API key)? Does it stream answers?
4. **What comes for free.** Sessions and history, storage, web search through the agent's own tools, cost tracking, forking a conversation. Note anything Doubt Stack would need that it lacks, such as sending a doubt its own curated context rather than the whole conversation.
5. **Devices.** Does it run only on a computer, or is there a web or phone path (remote access, a hosted mode)?
6. **Health of the project.** How active it is, how often it changes, and how hard it would be to keep a fork in step with upstream.
7. **Terms.** Using a fork personally on Harsh's own subscription versus shipping it to others: what the 12 Nov 2026 Usage Policy change and the Agent SDK terms say for each. Build on 03's findings rather than redoing them.

Note where an answer is inferred rather than stated by a source.

## Answer

Findings: branch `research/fork-t3-code`, file `.scratch/doubt-stack-v2/research/fork-t3-code.md` (not merged). Read at t3code commit `67eebac`, 5 Nov 2026. The code was read, not run.

1. **License:** MIT. A fork only has to keep the copyright notice, and forking is openly invited. Two things are not covered by MIT:
   - The Claude Agent SDK it depends on is "All rights reserved" under Anthropic's Commercial Terms.
   - T3's hosted sign-in and relay are T3's own services, so a fork must run its own.
2. **Architecture:** a large TypeScript monorepo of roughly a million lines.
   - A Node server holds the provider adapters, SQLite storage and the RPC layer.
   - The web UI is React; the chat UI alone is about 37k lines.
   - There is an Electron desktop shell and a React Native phone app.
   - UI and providers are cleanly separated, so a fork would keep the server and rewrite the chat UI.

   **The catch:** there is no one-off call with custom context. Every Claude thread runs with Claude Code's coding system prompt and T3's tools. A doubt would have to be a new thread whose first message carries the chosen context, or a fork carrying the whole history.
3. **Providers:** 11 agent drivers, not model APIs:
   - Claude, through the Agent SDK driving the installed `claude` (sign-in or API key).
   - Codex, Cursor, Grok, OpenCode and others, each with its own login or key, plus any agent from the ACP Registry.

   Answers stream.
4. **Free:** saved history, web search through the agent's own tool, estimated cost, forking from a response, quoting a selected passage back to the agent, and compaction. **Missing:** chosen per-doubt context, a tutor persona, the doubt tree, and export.
5. **Devices:** computer only. The phone app and the web client are remote screens for T3's own UI, so a fork's reading view wouldn't appear in them. The fork's phone path is a phone browser over the local network or Tailscale.
6. **Health:** very active: about 100 commits a day, releases v0.1.0–v0.1.7 between 15 Oct and 3 Nov. It calls itself "very very early", and large refactors land often. Keeping a fork in sync would be hard.
7. **Terms:**
   - **Personal use on Harsh's own plan:** low risk, as long as guest links stay off. They let other people use his subscription.
   - **Shipping it to others:** still the grey area from [Is a product that runs on each user's own Claude plan allowed?](03-product-terms.md). Agent SDK products should use API keys, and the 12 Nov 2026 Usage Policy bans services that "route requests through consumer subscriptions".

**Verdict:** possible, but a poor trade. For personal use, a small local server that calls `claude -p` or the Agent SDK directly gets the same plumbing with a fraction of the code. A fork is not a sound basis for a product.

Not verified: GitHub stars, issues and release notes (GitHub's API was blocked); the line counts are rough; whether tools can be fully turned off and the system prompt replaced; terms for providers other than Anthropic.
