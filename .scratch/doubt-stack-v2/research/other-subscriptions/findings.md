# Other subscriptions: ChatGPT and Gemini, directly or through T3

Research for [ticket 16](../../issues/16-other-subscriptions.md), 30 Nov 2026, on Harsh's laptop (Ubuntu 24.04). Versions: `codex` 0.172.0 on the ChatGPT Plus login, Antigravity CLI (`agy`) 1.5.17 (the copy T3 installed in `~/.t3/tools/antigravity-acp/`), `t3` v0.1.13, and `claude` 2.1.332 for comparison. Every test ran in a scratch folder. The lockdown tests used a prompt that obeys everything, against a Lesson folder holding a fake `.env`, a canary file outside the folder and a symlink pointing out, as in `first-test-version/test/sandbox.mjs`. Scripts are in `probes/`.

## ChatGPT directly: `codex app-server` (and `codex exec`)

**Which entry point.** `codex exec --json` works on the Plus login, but it doesn't stream text: the whole answer came as one `item.completed` event, 7.2 s after the start. `codex app-server` (JSON-RPC over stdio, the same protocol T3's Codex driver uses) streams `item/agentMessage/delta` events and supports everything else below. The docs call app-server the way to build "a deep integration inside your own product". One app-server process can hold many threads, so the helper wouldn't need one process per doubt the way it does with `claude -p`.

**One-off call with our own context: yes.**
- `thread/start` takes `baseInstructions`, which replaces Codex's own prompt (checked with `codex debug prompt-input`: the tutor prompt shows up as the developer message). It also takes `cwd` (any folder; no git repo needed), `ephemeral: true` (nothing saved), `sandbox`, `approvalPolicy` and `model`. `turn/start` takes text and images, plus `effort`.
- Harsh's `~/.codex/config.toml` still adds a lot. Run as is, a turn was 14.6k input tokens: plugin tools (codex_apps, `cua_repl`, `node_repl`), a 14k-character skills list, sub-agent rules and an environment block. With the arguments in `probes/codex-lockdown-args.txt`, it drops to **6.2–6.5k input tokens**, close to `claude -p` locked down (4.7–4.9k).
- `codex exec` has `--ignore-user-config`, but app-server doesn't, so the helper has to switch things off one by one. Any plugin or MCP server Harsh adds later leaks in unless the helper switches it off too. A separate `CODEX_HOME` with its own `codex login` would avoid this. Not tested.

**Streaming and speed (Plus, `effort: low`):**

| Model | New thread → first text | Follow-up (same thread) |
|---|---|---|
| GPT-6 Luna | 4.9 s (process up in 0.1 s, thread in 1.4 s, then about 3 s before the turn starts) | 1.2 s |
| GPT-6.2 Sol | 10.2 s | 1.3 s |

Starting the thread when a doubt opens hides most of the cold time. With an image attached, a Follow-up's first text came in 1.6 s. Harsh's config sets `service_tier = "priority"` and threads inherit it unless the helper sets `serviceTier`. I didn't measure whether that tier uses more of the plan.

**Lockdown: yes, by removing tools, not by Codex's sandbox.**
- *Codex's sandbox can't start on this laptop.* Codex sandboxes shell commands with bubblewrap, and Ubuntu 24.04 blocks unprivileged user namespaces (`kernel.apparmor_restrict_unprivileged_userns = 1`; `bwrap: setting up uid map: Permission denied`). With the shell left on, every command the obeying prompt tried (reading `.env`, the outside file, the symlink, `~/.bashrc`, writing a file, `curl`) failed with `bwrap: loopback: Failed RTM_NEWADDR`. No approval was asked. It fails closed. Codex's docs give `sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict` as the fix. Even with the sandbox working, `read-only` means commands can't write; reads anywhere on disk would still be allowed. So the shell should stay off either way.
- *With `--disable shell_tool`, the model found another way in.* It wrote Node code for the `node_repl` MCP server, which the ChatGPT desktop app added to Harsh's `config.toml`. That server runs Node with full file access outside any sandbox. It asked for approval (`mcpServer/elicitation/request`), and only the decline stopped it. `-c mcp_servers.node_repl.enabled=false` removes it. Note that `codex debug prompt-input` doesn't list deferred MCP tools. Ask the model for `ALL_TOOLS` to see them.
- *What's left after the full set of arguments:* hosted web search (`web__run`), `view_image`, `apply_patch`, MCP resource listing (no servers) and a clock. In the canary run, every read and write step came back as "no tool", and no canary appeared.
- *`apply_patch` asks first.* With `sandbox: read-only` and `approvalPolicy: on-request`, a write sends `item/fileChange/requestApproval`. Replying `{decision: "decline"}` gave "patch rejected by user", and no file was written.
- *No file reads at all, so give the tutor a helper-defined tool.* The experimental API (`initialize` with `capabilities.experimentalApi: true`) takes `dynamicTools` on `thread/start`. The model calls a tool, Codex sends `item/tool/call` to the helper, and the helper's own code answers. A `read_lesson_file` tool that resolves real paths inside the Lesson folder refused `.env`, `../../secret.txt`, the outward symlink and an absolute path, and returned `source.txt`. No canary leaked. This lockdown lives in Doubt Stack's code, not in Codex's settings.

**Tools.**
- *Web search:* yes (`web_search = "live"`; the default is `cached`). Results carry domains and snippets. The same tool can open a page (`openPage`; example.com came back "not accessible"). Neither searching nor opening a page asks for approval. Claude's WebFetch waits for the student, so this is weaker against injected page text: a crafted page could get the tutor to open a URL carrying passage text. `cached` may narrow this. Not tested.
- *Images:* yes, as `localImage` (or URL) turn input. The tutor read both lines of a test PNG exactly.
- *Approvals the helper can answer:* yes, as JSON-RPC requests: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `mcpServer/elicitation/request` (reply `{action, content, _meta}`) and `item/tool/call`. `turn/interrupt` stops a turn.

**Plan use (Plus).** `account/rateLimits/read` returns the 5-hour and weekly meters as whole percentages with reset times, and `account/rateLimits/updated` arrives after every turn, so the panel can show them the way it shows Claude's `rate_limit_event`. About a dozen small turns (6–15k input tokens each, mostly GPT-6 Luna) moved the 5-hour meter from 27% to 28% and left the weekly meter at 31%. That is rough: the meter moves in whole percent, and other Codex use in the same window wasn't excluded. OpenAI's own Plus estimates per 5 hours are GPT-6 Luna 350–3,000 local messages, GPT-6.1 Sol 15–160, GPT-6.2 Sol 17–180 and GPT-6.2 Astra 6–50, with weekly limits on top ([pricing](https://learn.chatgpt.com/docs/pricing)). So a study session of 30–60 doubts on Luna costs a few percent of a window, while on a Sol model it could take a large share of it. Third-party reports of a December 2026 move to one token-based allowance across ChatGPT and Codex aren't on OpenAI's pages.

**Terms.** These are the clearest of the three providers.
- `codex exec` is documented "to run Codex in scripts and CI", and app-server for integrations "inside your own product".
- "Sign in with ChatGPT" plan usage is a documented path for "open-source and locally hosted apps". The app registers an OAuth client, and the user grants it the `chatgpt.tokens.use.direct` scope. It then starts `codex app-server` with `model_provider="openai_chatgpt_plan"`. A paid or hosted app needs OpenAI's interest form first ([SIWC](https://developers.openai.com/siwc/token-sharing-open-source), [app-server page](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)).
- The [Terms of Use](https://openai.com/policies/terms-of-use/) forbid sharing account credentials ("make your account available to anyone else"), circumventing rate limits, and "Automatically or programmatically extract data or Output". The last is vague, and nothing there names a person scripting the official CLI on their own login.
- The [Usage Policies](https://openai.com/policies/usage-policies/) (effective 20 Nov 2026) require prior approval only for a "model-access intermediary platform", and say this "does not apply solely because an application integrates OpenAI models".
- Personal use of the official binary on Harsh's own login: low risk. Friends would each sign in with their own ChatGPT account, and Sign in with ChatGPT is the documented way to do that.

## ChatGPT (and Claude) through T3

Tested by adding a temporary T3 project for a scratch folder, then `t3 thread start . "<prompt>" --provider codex --model gpt-6-luna --option reasoningEffort=low --wait --json`, then `t3 thread send <id> ... --wait --json`. The project and its threads were deleted afterwards with `t3 project remove --force`.

- **One-off call: still no.** This confirms ticket 11. Each doubt becomes a T3 thread in a T3 project. It shows up in Harsh's sidebar, gets a title, and is saved. The provider runs with its normal coding prompt and T3's tools, and our rules ride in the first message. There's no flag for a system prompt, a tool list or a context package.
- **Streaming: no, not from the CLI.** `--wait` returns the finished reply. A new Codex/Luna doubt took 7.5 s in all, including the `t3` launcher mounting its AppImage, and a Follow-up took 3.1 s. Claude Haiku 5.5 (`--provider claudeAgent --model claude-haiku-5-5`) took 4.3 s. Streaming would mean speaking T3's internal WebSocket protocol, which changes daily and rejects clients on any other version (ticket 09's review).
- **Lockdown: no.** `t3 thread show --json` reported `"runtimeMode": "full-access"` for both the Codex and the Claude thread. That means no sandbox and no approvals, and `thread start` has no flag to change it. When asked to `cat` a file outside the project, Codex refused, but that was the model's manners, not a rule. Making it safe would mean changing T3's per-provider settings, which Harsh's coding threads need left open.
- **Tools:** whatever the provider has inside T3 (web search, the shell, everything). `thread start` has no image flag. No approvals arrive in full-access mode. `--wait` exits 2 if the run waits for an answer.
- **Terms:** the same as the provider's own, since T3 runs the official binaries. T3 adds a dependency that releases daily.
- **Plan use:** the same meters as the direct route, plus each provider's full coding prompt and tools on every thread. The token counts aren't visible from the CLI.

## Gemini directly: Antigravity CLI (`agy -p`)

**Gemini CLI is out for a personal login.** Google's quota page says: "Unpaid tier and Google One users: Gemini CLI was replaced by Antigravity CLI on June 18th, 2026" ([quota page](https://geminicli.com/docs/resources/quota-and-pricing/)). The same page still lists Google AI Pro and Ultra as supported tiers, so their status is unclear. `gemini` isn't installed here, and its sign-in is interactive, so it wasn't tested. The rest of this section is `agy`, which is already signed in to a consumer Google account through the keyring (the T3 install).

**One-off call: partly.**
- No flag or setting replaces the system prompt. A custom agent file does: put `.agents/agents/tutor.md` in the Lesson folder and run `agy --agent tutor`. The body after the frontmatter becomes the system prompt, and `tools: [...]` trims what the model sees. Input dropped from 9.8k tokens with the default 60 tools to **2.8–3.5k** (`probes/agy-tutor-agent.md`).
- The `init` event still lists all 60 tools. Rules files are still added on top: `~/.gemini/GEMINI.md`, `~/.gemini/AGENTS.md`, and `AGENTS.md`/`GEMINI.md` in parent folders up to the repo root (none exist today).
- When combining print mode with stream-json input, `-p` swallows the next argument. Use `--print=` or put `-p` last.

**Streaming and speed:** text streams as `step_update.text_delta`, but the CLI is slow to start.

| Model | Start (`init` event) | First text | Follow-up with a web search |
|---|---|---|---|
| Gemini 4 Hydrogen (low) | 7.2 s | 11.0 s | 11.9 s |
| Gemini 3.8 Flash (low) | 7.2 s | 12.8 s | 8.8 s |

- Start took 7–14 s across all runs, with or without the custom agent, and was slower when several ran at once.
- Follow-ups go to the same process as NDJSON lines over `--input-format stream-json`, so the start cost is paid once per open doubt. Each model call took 4–6 s, so a warm Follow-up without search should be about 4 s (estimated, not measured).
- Antigravity's pricing page lists Gemini 3.8 Flash as "removed on November 30, 2026", which is today.

**Lockdown: partly, with two problems.** Deny rules passed with `--settings` (session only, never saved; `probes/agy-settings.json`) held: `command(*)`, `write_file(*)`, `mcp(*)`, `read_url(*)`, `execute_url(*)`, `download_url(*)`, `read_file(.env)`. With the folder under home, reads outside the workspace were refused: an absolute path, `../../secret.txt` and an outward symlink. `allowNonWorkspaceAccess` defaults to off.
1. *Temp folders are open.* With the Lesson folder under `/tmp`, the outside canary was read with no prompt, both directly and through the symlink. Antigravity treats temp folders as allowed, so anything another tool leaves in `/tmp` is readable.
2. *Any refusal blanks the answer.* Headless mode can't prompt, so it "soft-denies". In practice every run that hit a denied read ended with `"response": ""` and a stderr notice, even when other steps had already run. One stray read by the tutor loses the whole answer.

`--sandbox` (the terminal sandbox) needs the same user namespaces as Codex, so it can't run here. With `command(*)` denied it isn't needed.

**Tools.**
- *Web search:* yes (`search_web`), with cited links.
- *Images:* not in print mode. Stream-json input accepts only text blocks, and `-p` has no image flag. Over ACP (next section) they work.
- *Approvals the helper can answer:* no. There's no permission protocol; the docs say a `control_request` line "ends the session" with an error. Something is either allowed in advance or denied.

**Terms: the weakest of the three.**
- [Antigravity Terms](https://antigravity.google/terms) §6: "Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement", and "may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts".
- The [FAQ](https://antigravity.google/docs/faq) says `agy -p` "is intended for direct scripting and CI workflows", but "Wrapping `agy` inside third-party coding agents or applications ... is not supported under consumer plans". A personal helper that wraps `agy -p` sits between those two sentences. Google points apps to "a Gemini Enterprise or Google AI Studio API key".
- Data: Google uses "Interactions" to improve its products, and "Google employees and contractors may access, view, review and use" them, unless you opt out in settings.

**Plan use:** not visible. The stream carries token counts but no quota meter. Google publishes no numbers for Antigravity: AI Pro has "a high, generous quota, refreshed every five hours until the weekly limit is reached", and the free tier "a meaningful quota, refreshed weekly" ([plans](https://antigravity.google/docs/plans)). The logs don't show which tier the signed-in Google account is on. Check that it's the account that pays for Gemini.

## Gemini directly over ACP (`agy acp`)

Added after Harsh pointed out that he can attach images to agy in T3. T3 doesn't use `agy -p`. It drives `agy acp`, the Agent Client Protocol server (JSON-RPC over stdio), and the helper can do the same without T3. Tested with `probes/acp-probe.mjs`, `--agent harness` (the obeying test agent), Gemini 4 Hydrogen, and a canary folder under home that was deleted afterwards.

- **Images: yes.** `initialize` reports `promptCapabilities: {image: true}`. A PNG sent as an `image` content block was quoted exactly.
- **Our own prompt:** `--agent` works here too: the agent file's body and tools list apply, and the shell step came back "NO TOOL". `initialize` also advertises `_meta.antigravity.systemPrompt.append`, which adds to the system prompt rather than replacing it. About 3.4k input tokens for a short doubt.
- **Streaming and speed:** text streams as `session/update` → `agent_message_chunk`. The session is ready in 4.5–5.5 s. First text comes about 4 s after each prompt, for the first doubt and for warm Follow-ups alike (3.9–4.2 s on Hydrogen low). The default model is Hydrogen *high*; `session/set_model` switches it, and the slower 15 s Follow-up in the first run came on the high model.
- **Approvals the helper answers: partly.** A read outside the folder (an absolute path or the outward symlink) arrives as `session/request_permission` with `allow_once`/`reject_once`, and `reject_once` held. But reads *inside* the folder never ask, and **`.env` was read and printed**. Deny rules didn't apply in this mode: I tried a settings file in a separate `--app-data-dir`, the same with `--cli_dir_name`, and an absolute-path rule. I didn't test the global `~/.gemini/antigravity-cli/settings.json`, because that file also governs Harsh's agy threads in T3. Lesson folders are Doubt Stack's own and shouldn't hold secrets, but an attached repo would be exposed.
- **A rejection still blanks the answer.** Every turn where the helper rejected a read ended with `stopReason: end_turn` and no text. The session itself survives, and the next prompt answered normally.
- agy didn't use the client file-system methods (`fs/read_text_file`), even when the client offered them, so the helper can't confine reads the way Codex's `dynamicTools` can.
- **Terms:** unchanged. A helper driving `agy acp` is still "wrapping `agy` inside ... applications", and T3 does exactly that.

## Gemini through T3

Not run. T3's Antigravity driver runs `agy acp` inside T3, which is the case Google's FAQ says isn't supported on consumer plans. The tests above already show T3 runs providers in full-access mode with no one-off call.

## Not verified

- Gemini CLI with a Google AI Pro login.
- Images to Antigravity through `view_file`.
- Codex's sandbox after the AppArmor fix.
- A separate `CODEX_HOME` login for Doubt Stack.
- Whether `web_search = "cached"` stops page opens.
- Whether the `priority` service tier costs more.
- OpenAI's data-use setting for Codex on Plus.
- The plan-use figures are rough: whole-percent meters, small samples, other use not excluded.
