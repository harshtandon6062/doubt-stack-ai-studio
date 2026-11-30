# Context beyond the page: findings

For [Context beyond the page: what can the tutor see, and how does it get it?](../../issues/14-context-beyond-the-page.md). Worked 29 Nov 2026 on Harsh's laptop.

How each fact was established:
- **Tested:** run here with the pinned `claude` 2.1.332 on the Pro login, T3 Code v0.1.13, and the claude.ai Drive connector. The scripts are in [`probes/`](probes/).
- **Read:** from official docs, or from the source code of open-source exporters. The claude.ai, ChatGPT and Google Docs findings were then checked live on Harsh's login (see [Live checks](#live-checks-on-harshs-login-29-nov-2026)).
- **Not tested:** said where it applies.

Prices are Haiku 5.5 list prices: $0.10 per million input tokens, $0.20 per million for a 1-hour cache write, $0.01 per million for a cache read, and $0.50 per million output. Claude Code's own `modelUsage.costUSD` matched them: 28,014 cached, 795 written and 74 output tokens came to $0.00048.

## 1. Page text (`source.txt`)

- The test version saves `document.body.innerText` (`first-test-version/extension/content.js`).
- **Tested size:** text runs at about 2.5 characters per token on this tokenizer (28,364 chars → 11.2k tokens; 63,376 → 24.7k; 29,994 chars of tool-heavy log → 12.3k).
- **Gaps:** virtualized timelines draw only what is on screen (T3 Code's LegendList; long ChatGPT threads, per the ticket-12 session), and collapsed tool output isn't in `innerText`.
- The 34 prompts discussed in [ticket 14](../../issues/14-context-beyond-the-page.md) were test cases. They show what happened in the tested flows. Study frequency and the need for additional Sources are open questions.

## 2. Sending the whole chat with every doubt (to-find-out 7)

Tested with `probes/transcript-cost.mjs`, which uses the test version's own flags and tutor prompt, each doubt in a fresh process.

| Transcript | Tokens | First doubt (cache write) | Each later doubt (cache read) |
|---|---|---|---|
| Tutor prompt and tools, no page | 4.1k | already cached across processes | ≈ $0.00004 |
| claude.ai chat, `source.txt` (28k chars) | 11.2k | ≈ $0.0022 | ≈ $0.0001 |
| T3 thread, user and assistant text only (63k chars) | 24.7k | ≈ $0.0050 | ≈ $0.0003 |
| Same T3 thread with thinking, commands, tool calls and diffs (1.09M chars) | ≈ 450k (estimated from 2.43 chars/token) | ≈ $0.09 | ≈ $0.0045 |

- **The cache needs an explicit breakpoint.** Claude Code caches only up to the end of the last message. A new doubt has a new question at the end, so it rewrites the whole transcript. Measured: without a breakpoint, each new doubt read back only the 4.1k-token tutor prompt.
- **A `cache_control` block passes through stream-json.** Put the transcript as its own content block with `cache_control: {type: "ephemeral", ttl: "1h"}` and the question in a second block. Later doubts then read 14.5k (claude.ai) or 28k (T3) tokens from cache and write only about 0.8k.
  - The TTL must be `"1h"`. A plain `ephemeral` (5 minutes) fails with HTTP 400 "a ttl='1h' cache_control block must not come after a ttl='5m' cache_control block", because Claude Code's own breakpoints are 1-hour ones on this login.
  - This pass-through is undocumented. The helper should retry once without `cache_control` on a 400.
- **Send the whole page, not the page up to the anchor.** The cache only hits when the start of the message is byte-identical. "Up to the anchor" changes with every anchor, while the whole snapshot is the same for every doubt in the Lesson. It also lets the tutor see the text right after the passage. Mark where the passage is by quoting it, as today.
- **The answer can cost more than the transcript.** Whole doubts with similar input came to $0.0005–0.0075. In the one run whose `modelUsage` was printed, the cost matched the counted tokens exactly. The extra in the other runs is most likely thinking output; that wasn't pinned down.
- Haiku 5.5's context window is 1,000,000 tokens (`modelUsage.contextWindow`). Even the full T3 log would fit, but it costs ~18 times the text alone and buries the conversation in command output. Keep the full log as a file the tutor can `Grep`.

## 3. Pictures

- **Tested, inline:** a stream-json user message with an `image` block (base64 PNG) followed by a `text` block works under the test version's lockdown. A 640×300 diagram plus question cost 1.3k tokens, and the tutor read the labels and arrows correctly.
- **Tested, from the folder:** with `snip-1.png` in the Lesson folder, the tutor `Read` it (allowed by `--restricted`, which confines Read to the folder). The answer was the same, but it took one extra model round trip (2 turns, 9.6k more cached tokens). So send the picture inline, and also save it in the folder for later Follow-ups.
- **Read:** `chrome.tabs.captureVisibleTab` "captures the visible area of the currently active tab". It needs `<all_urls>` or `activeTab` (the test version has `<all_urls>`), and `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` is 2 ([tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)). Cropping to an element's `getBoundingClientRect()` × `devicePixelRatio` happens in the extension.

## 4. T3 Code (to-find-out 5)

**Tested, T3 v0.1.13:**
- **Linking a thread to its provider log works for all three providers.** T3's database `~/.t3/userdata/statev2.sqlite`, table `orchestration_v2_projection_provider_threads`, holds `payload_json.nativeThreadRef.nativeId` for each app thread (`thread_id`). It was checked on 3 threads per provider:

  | Provider | `nativeId` is | Log |
  |---|---|---|
  | Claude | the session ID | `~/.claude/projects/<cwd-slug>/<id>.jsonl` (this very session's thread maps to its own session ID) |
  | Codex | the rollout ID | `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl` |
  | agy (Antigravity) | the conversation ID | `~/.t3/userdata/providers/antigravity/<hash>/antigravity-acp/conversations/<id>.db` (SQLite with protobuf blobs, hard to read) |

- **Better than the provider logs: T3's own items.** Table `orchestration_v2_projection_turn_items` holds every item of every thread in one provider-neutral shape:
  - types `user_message` (with `attachments`), `assistant_message`, `reasoning`, `command_execution` (`input`, `output`), `dynamic_tool` (MCP and other tool calls, `toolName`, `input`, `output`), `web_search` (`patterns`, `results`), `file_change` (`diffStr`), `subagent`, `compaction`
  - present for Claude, Codex and agy threads alike
  - order comes from `orchestration_v2_turn_item_positions.ordinal`
  - The largest command output was 16.7k chars and the largest tool output 146k. Whether T3 cuts very long outputs wasn't checked.
  - `probes/t3-transcript.py` builds both transcripts from it.
- **`t3 thread show <id> --json --messages N`** is the supported route, but it gives text only (`role`, `runId`, `text`). Its flags are `--messages`, `--json` and `--base-dir`; there is nothing for items.
- **Attachments:** a `user_message` attachment's `id` is `<threadId>-<uuid>`, and the file is `~/.t3/userdata/attachments/<id>.png` (checked on one).
- **Size, for one long thread ("Choose the next ticket to start"):** text 63k chars; with everything 1.09M chars. Tool calls were 464k, commands 315k, diffs 126k, thinking 112k and web search 11k.
- **Stability:** the database is internal (119 migrations so far; the `orchestration_v2_*` tables replaced an older `projection_thread_*` set that is now empty). T3 ships about daily ([Could v2 be a fork of T3 Code?](../../issues/11-fork-t3-code.md)). Read it read-only, check the expected columns first, and fall back to `t3 thread show` when they're missing. Asking T3 for an items flag on `t3 thread show` is the durable fix.

## 5. claude.ai's internal API (to-find-out 1)

**Read from exporter code, not tested on Harsh's login:**
- **Endpoint:** `GET /api/organizations/{org}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true`. It's fetched from the claude.ai page with `credentials: 'include'`; the session cookie is the only auth.
  - The org ID comes from the `lastActiveOrg` cookie or `GET /api/organizations` (the org whose `capabilities` include `chat`).
  - Sources: agarwalvishal/claude-chat-exporter `fetchConversationData()`; agoramachina/claude-exporter `chrome/content.js` `detectOrgId`, `fetchConversation()`; stack2030 exporter `buildConversationApiUrl()`, tested by its maintainer "as of 2026-07".
- **What it gives:**
  - The whole tree: `chat_messages[]` with `uuid`, `parent_message_uuid`, `sender`, `content[]`, `attachments[]`, `files[]`, and `current_leaf_message_uuid` for the visible branch.
  - `content[]` blocks: `text`, `thinking`, `tool_use`, `tool_result`, `server_tool_use`, `web_search_tool_result`.
  - **Uploaded documents' text** in `attachments[].extracted_content`.
  - Images and PDFs in `files[]`: `file_kind`, `preview_url`, `document_asset.url`.
  - Artifacts as `tool_use` named `artifacts` or `create_file`.
- **Not found in any exporter:** connector (Gmail, Drive) tool results, and Project knowledge (only `GET /api/organizations/{org}/projects` lists projects). `render_all_tools` changes nothing any exporter checks.
- **Checked live:** yes, and it includes connector results in full. See Live checks below.

## 6. ChatGPT's `backend-api` (to-find-out 2)

**Read from pionxzh/chatgpt-exporter's code (latest commit 28 Nov 2026), not tested on Harsh's login:**
- **Auth:** `GET /api/auth/session` returns `accessToken`, sent as `Authorization: Bearer` (plus `Chatgpt-Account-Id` for a workspace). Then `GET /backend-api/conversation/{id}` (`src/api.ts`: `_fetchSession`, `fetchApi`, `conversationApi`).
- **Shape:** `mapping` is a tree of nodes, and `current_node` marks the visible branch. Each message has `author.role`/`author.name`, `recipient`, `content.content_type` (`text`, `code`, `execution_output`, `multimodal_text`, `tether_quote`, `tether_browsing_display`, `thoughts`, `reasoning_recap`, and others), and `metadata` (`attachments`, `citations`, `content_references`).
- **Tool results are in the JSON, but exporters drop them.** `shouldSkipMessageInExport` skips messages to a tool (`recipient` other than `all`) and tool-role messages unless they hold an image. A code comment says non-image attachments' content "lives in hidden tool messages, which exports skip". That matches Capsule Hub keeping only user and assistant text. `author.name` values typed are `browser`, `python`, `file_search`; connector names were not found.
- **Files:** images are `image_asset_pointer` with `sediment://file-…`. Downloads go through `GET /backend-api/files/download/{id}?post_id=&inline=false`, which returns a signed `download_url`.
- **Checked live:** yes, tool messages and attachment IDs are present. See Live checks below.

## 7. Gemini and AI Studio (to-find-out 3)

- **Gemini:** the only official export is Google Takeout ("My Activity" → "Gemini Apps"), a zip of all chats, uploads and media ([support.google.com/gemini/answer/16920332](https://support.google.com/gemini/answer/16920332)). It is a batch archive, not per chat on demand. There's no documented per-chat API, and the internal `batchexecute` RPC is undocumented.
- **AI Studio:** the quickstart says only "save your prompt to work on later and share with others" ([aistudio.google.com/docs/ai-studio-quickstart](https://aistudio.google.com/docs/ai-studio-quickstart)). Nothing official says where prompts are stored or covers Build mode. This matches the ticket-12 session's Drive check: no AI Studio files.
- **Proposed starting point:** page text plus pictures. If a long Gemini chat hasn't loaded its older turns, the extension could scroll to the top before capturing (untested). Decide whether more is needed from real study use.

## 8. Google Docs (to-find-out 4)

- **Tested, Drive connector:** `read_file_content` with the ID from the `docs.google.com/document/d/<id>/…` address returned the Doc as Markdown-like text (bold, bullet lists kept). It was checked on one of Harsh's Docs; only the format was looked at.
- **Read, export link:** Drive's export supports `text/plain` and `text/markdown` for Docs, limited to 10 MB ([export formats](https://developers.google.com/workspace/drive/api/guides/ref-export-formats), [files.export](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export)). The `docs.google.com/document/d/<id>/export?format=md` form isn't on Google's pages, but it is the same export and is widely used.
- **Read, cookies:** "Requests from an extension to a third-party are treated as same-site if the extension has host permissions for the third-party. This means `SameSite=Strict` cookies can be sent. … does not apply if third-party cookies are blocked." ([storage and cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)). So the extension's service worker, which has `<all_urls>`, should be able to fetch the export with Harsh's login, unless he blocks third-party cookies.
- **Checked live:** the export works with the login, but it redirects to `googleusercontent.com` (see Live checks). Still untested: the fetch from inside the extension, and how a snip box feels. That belongs to the prototype for [Where do doubts appear on other sites?](../../issues/13-where-doubts-appear-on-other-sites.md) or the spec.

## 9. Connectors under lockdown (to-find-out 6)

**Tested with `probes/mcp-status.mjs` and `probes/connector-call.mjs`:**
- **`--restricted` alone loads only the claude.ai connectors.** Gmail, Google Drive, Google Calendar, Google Sheets and Claude Docs were all `connected`, and none of the plugin servers (`plugin:data:*`) loaded, because `--restricted` ignores user settings, where plugins are enabled. The test version's `--strict-mcp-config` drops the connectors too. `ENABLE_CLAUDEAI_MCP_SERVERS=0` drops only the connectors.
- **They connect in the background, about 3 s after start.** The `system/init` message lists them as `pending` with no tools. A doubt sent at once may not have them. Wait until the `mcp_status` control request (`{type: "control_request", request: {subtype: "mcp_status"}}`) reports `connected`, or start the process ahead of time.
- **`--disallowedTools` trims servers and tools.** A whole server goes by its prefix (`mcp__claude_ai_Google_Calendar`), and a single tool by its full name (`mcp__claude_ai_Gmail__send_message`). Trimmed to Gmail `search_threads`, `get_thread`, `get_message`, `download_gmail_attachment` and Drive `search_files`, `read_file_content`, `download_file_content`, `get_file_metadata`, the tool list held exactly those 8 tools. In an earlier run with only `send_message`, `create_draft` and `trash_thread` removed from Gmail, the model, asked to send mail, reported no send tool.
- **Every connector call arrives as a permission request on stdio.** With `--permission-prompt-tool stdio`, a Gmail `search_threads` call came as `control_request {subtype: can_use_tool, tool_name: "mcp__claude_ai_Gmail__search_threads", input}`. A `deny` reply held: the tool result was the denial and no mail was read. Nothing put connector tools in the settings `allow` list, so each call asked.
- **A deny list isn't enough on its own.** A write tool that a connector adds later would show up. The helper's permission handler should allow only named read tools and deny everything else without asking the student.
- **Tool definitions are expensive on Haiku.** Requests without connectors were 1.1k tokens; with the 8 read tools, 15.0k; with all 72 connector tools, 63.5k, on every request (cacheable). `ENABLE_TOOL_SEARCH=true` or `auto` did not defer them on Haiku in 2.1.332.

## 10. GitHub

claude.ai's GitHub integration only adds repo files to a chat or Project, and doesn't reach the CLI (from the ticket-12 session). `gh` is logged in on the laptop. If needed, the helper can run fixed read-only commands (`gh api repos/<o>/<r>/contents/<path>`, or a shallow clone into the Lesson folder) and let the tutor read files. The test prompts did not measure demand for this integration.

## 11. Safety notes

- The test version's rule holds: the tutor only reads files in its folder, and the helper (or extension) fetches. Nothing above needs the tutor to run `t3`, `gh`, `sqlite3` or a site API.
- **Private pages are already a source.** Harsh asked doubts on a Gmail page, so `source.txt` can hold email text while WebSearch is auto-allowed.
  - A WebSearch query goes to the search backend, not to a site the page controls, so it is a weak leak channel.
  - WebFetch is the real one, and it already asks each time. The approval card should show the full URL and point out any query string, because a URL can carry page text out.
- If connectors arrive later: run them in a separate fetch step with only the read tools, so the tutor process never holds connector tools. Approve every call, and have every web call in a doubt ask once private data is in its folder.

## Live checks on Harsh's login (29 Nov 2026)

Run by Claude in the T3 Code browser, which is logged in to claude.ai, ChatGPT and Google. Each check printed only counts and field names, never content. The two downloaded Doc copies were deleted afterwards.

**claude.ai, 25 most recent chats (385 messages): the API gives more than the exporter code showed.**
- Message fields: `uuid`, `text`, `content`, `sender`, `index`, `created_at`, `updated_at`, `truncated`, `attachments`, `files`, `sync_sources`, `parent_message_uuid`. The conversation has `current_leaf_message_uuid` for the visible branch.
- Blocks: `text` 445, `thinking` 436, `tool_use` 587, `tool_result` 587, `image` 27.
- **Connector results are there in full.** `tool_use` and `tool_result` carry `integration_name`. Results came from Gmail (`get_thread` 33, `search_threads` 15, `get_message` 5, `download_gmail_attachment` 6), Drive, Sheets, Claude Docs, memory, past-chat search, WebSearch and WebFetch, and Claude's code tools. `tool_result.content` is a list of `text` items.
- **Tool results are big:** 2.27M chars over 25 chats, about 90k chars (≈ 36k tokens) per chat on average and 469k in the largest. Send them as a file the tutor can search, not in the prompt.
- **Uploads:** 7 attachments with `extracted_content` (49k chars in total, 48k in one). `files[]` held 27 images, 24 blobs and 6 documents. `image` blocks point at a `file_uuid`.
- Projects: none of the 25 chats was in a Project, so the Project docs endpoint is still untested.

**ChatGPT, 20 most recent chats (489 nodes; one returned 404):**
- Message fields: `id`, `author`, `create_time`, `update_time`, `content`, `status`, `end_turn`, `weight`, `metadata`, `recipient`, `channel`.
- **Tool messages are in the JSON:**
  - by `author.name`: `web.run` 18, `container.open_image` 19, `file_search` 10, `python` 7, `api_tool` 7 (apps and connectors)
  - by content type: `tool:text` 25, `tool:execution_output` 26, `tool:multimodal_text` 6, `tool:tether_browsing_display` 4
  - 157k chars of tool output in total
- **Attachments:** 53, each with `id`, `name`, `mime_type`, `size`, `library_file_id`. There were 65 `image_asset_pointer` parts.
- **Search metadata:** `search_result_groups`, `citations` and `content_references` appear in `metadata`.
- Reasoning appears as `assistant:thoughts` (30) and `assistant:reasoning_recap` (29).

**Google Docs export link: works with the login.**
- `docs.google.com/document/d/<id>/export?format=txt` and `format=md` both downloaded the Doc (2.4 kB each). The `md` copy keeps bold and lists; the `txt` copy is plain with a BOM.
- **The link redirects to `doc-…-docstext.googleusercontent.com`.** A `fetch()` from a docs.google.com page fails because CORS blocks the redirect. An extension service worker with `<all_urls>` isn't bound by CORS, and the cookie rule above covers it, so the fetch should work from the extension. That last step is still untested inside the extension itself; if it fails, use the Drive connector.

**What this changes:** the site APIs are the way to get *what the chat read* (its Gmail threads, files, searches) without Doubt Stack running connectors itself. When "Load the full chat" is built, it replaces connectors for this job, and the connector work can stay out entirely.

## Probes

Run them from an empty folder (or set `LESSON_DIR`). They use the pinned binary, or `CLAUDE_BIN` if set, and make small Haiku calls on the Pro plan.

- `mcp-status.mjs '<flags json>' ['<env json>']`: which MCP servers load. No model call.
- `connector-call.mjs '<flags json>' '<prompt>' allow|deny`: lockdown plus connectors. Logs the tool list, permission requests and usage.
- `transcript-cost.mjs <file> '<question>' plain|blocks|blocks-cc`: transcript token cost, and whether it caches.
- `image-input.mjs inline|file`: a picture sent inline, or read from the folder.
- `t3-transcript.py <threadId> <out-dir>`: text-only and full transcripts of a T3 thread, and its provider log ID.

## Sources

- Chrome: [storage and cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies), [network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [tabs.captureVisibleTab](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)
- Google: [Drive export formats](https://developers.google.com/workspace/drive/api/guides/ref-export-formats), [files.export](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export), [export Gemini Apps data](https://support.google.com/gemini/answer/16920332), [AI Studio quickstart](https://aistudio.google.com/docs/ai-studio-quickstart)
- claude.ai exporters: [agarwalvishal/claude-chat-exporter](https://github.com/agarwalvishal/claude-chat-exporter) (`claude-chat-exporter.js`, `CLAUDE.md`), [agoramachina/claude-exporter](https://github.com/agoramachina/claude-exporter) (`chrome/content.js`, `chrome/utils.js`), [stack2030/claude-web-chat-conversation-exporter](https://github.com/stack2030/claude-web-chat-conversation-exporter)
- ChatGPT exporter: [pionxzh/chatgpt-exporter](https://github.com/pionxzh/chatgpt-exporter) (`src/api.ts`, `src/exporter/markdown.ts`, `src/utils/citations.ts`), commit `0cf6b87`, 28 Nov 2026
- Local: `claude` 2.1.332 `--help`; T3 Code v0.1.13 `t3 thread show --help` and `~/.t3/userdata/statev2.sqlite` (read-only); `~/.claude/projects/`, `~/.codex/sessions/`
