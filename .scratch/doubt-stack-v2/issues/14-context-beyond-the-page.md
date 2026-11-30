# Context beyond the page: what can the tutor see, and how does it get it?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

When Harsh asks a doubt about an AI chat, that chat may have used things Doubt Stack can't see:
- uploaded documents and images
- GitHub repos and project files
- connector results, such as emails it read through Gmail
- earlier parts of the thread that the page hasn't drawn

The tutor also can't use the chat's tools, for example to fetch more emails. For each source, find out:
- what it gives
- how Doubt Stack can get it
- what it costs in tokens and in effort
- what risk it adds

Then recommend which sources v2 should support.

Not part of this question: what the tutor is sent from inside the Lesson (Path, Path + index, Full context). [Context model inside a Lesson](06-context-model-in-a-lesson.md) settled that. This ticket is about the *Source* side: the page, the chat behind it, and the user's own data.

## Findings so far (28–29 Nov 2026, from the ticket 12 session)

**What the test exercised.** Harsh wrote the 34 saved prompts to test the extension. They show how it behaved in those cases. How often each case comes up during real study is still unknown.
- None failed because of a missing connector or attachment. On a Gmail page, the tutor checked the sender's domain from the page text.
- About 9 were about the page or chat itself: "did u read the full claude chat?", "summarize the t3 chat", "y didn't u, you should do that by default". The tutor has the full page in `source.txt` but reads it only when it decides to.
- One needed a YouTube video's content, which isn't in the page.
- On ChatGPT, the tutor answered in the first person as if it were ChatGPT, which confused him.

**Sources, from easiest to hardest:**

1. **Rendered page text.** The test version already captures it (`source.txt`). Gaps: virtualized chats (T3 Code, long ChatGPT threads) draw only what's on screen, and collapsed tool output isn't in `innerText`.

2. **Pictures.** Today only text reaches the tutor. `chrome.tabs.captureVisibleTab` cropped to an element's box works for any visible element: images from other sites, SVG flowcharts, canvas charts, video frames. `claude -p` accepts images in stream-json input.
   - Picking elements could work like AI Studio's Build-mode element picker (chips).
   - SVG diagrams also give their labels as text.
   - Picking is for when the *anchor itself* is a picture. The rest of the context still comes from the context mode.
   - **Google Docs** draws the document on a canvas, so nothing can be Alt+clicked. Use a dragged box (snip) for the anchor, and get the document's text through the export link (`docs.google.com/document/d/<id>/export?format=txt`, fetched with the user's login; untested) or through the Drive connector.

3. **Each site's internal API, with the user's login.**
   - **ChatGPT:** `backend-api/conversation/<id>` returns the whole thread. Files come from `backend-api/files`. Capsule Hub uses this; see below.
   - **claude.ai:** very likely has a similar internal conversation API. Not checked.
   - **Gemini:** no clean API. Its internal `batchexecute` RPC is obscure. Export tools mostly scrape the page and scroll, and some say attachments go missing.
   - **Google AI Studio:** the account is harshtandon6062@gmail.com. Its Drive, read through the claude.ai Drive connector, has no "Google AI Studio" folder and no files of AI Studio's prompt type (`application/vnd.google-makersuite.prompt`). Forum reports say Chat-mode prompts are saved to Drive, but Harsh uses Build mode. Build mode keeps each app's chats and versions inside AI Studio, and its GitHub tab can sync the code. So the way in is the page itself, or AI Studio's internal API (untested).
   - All of these APIs are undocumented, change without notice, and are grey under the sites' terms.
   - **What an API gives:** the full thread, the tool results recorded in it, and uploaded files.
   - **What it doesn't give:** the ability to call those tools again, the site's hidden system prompt, or its memory of the user.

4. **The user's own tools, through `claude -p`.**
   - `claude mcp list` shows the **claude.ai connectors Gmail, Google Drive, Google Calendar, Google Sheets and Claude Docs, all connected** on Harsh's login. The test version switches them off on purpose (`--strict-mcp-config`).
   - claude.ai's **GitHub integration is not a tool connector.** It adds repo files to a chat or project ("Claude reads file names and contents only: it doesn't see commit history, pull requests, or issues"), so it doesn't reach the CLI. `gh` is logged in on the laptop (account harshtandon6062). Read-only GitHub access could come through the helper, or through GitHub's MCP server in read-only mode.

5. **T3 Code**, which runs Claude, Codex and agy (Antigravity's CLI):
   - `t3 thread show <threadId> --json --messages N` returns the thread's messages from the running server. The thread ID is in the page address (`/<environmentId>/<threadId>`). Each message has only `role`, `runId` and `text`: **no tool calls, no reasoning, no attachments.**
   - Attachments are on disk as `~/.t3/userdata/attachments/<threadId>-*.png`.
   - The Claude sessions T3 runs are logged in `~/.claude/projects/<cwd>/<session>.jsonl`, with `tool_use`, `tool_result`, `thinking` and `image` blocks. This session's log had 193 tool calls, 150 thinking blocks and 16 images.
   - How to link a T3 thread to its session log isn't checked yet. Codex and agy logs aren't checked either.
   - **Antigravity's desktop IDE is not a browser page**, so the extension can't work inside it. `~/.gemini/antigravity` holds only its `bin` folder. Harsh reaches it through T3 Code.

**Capsule Hub by Tilantra (v2.17, from its unpacked code):**
- **Chat text:**
  - ChatGPT: read through `backend-api/conversation` with the user's cookies. It keeps only user and assistant text, so tool and search results are dropped.
  - Other sites: scraped from the page, sometimes by loading the chat in a hidden iframe.
- **Images and files:** scraped per message on paid tiers. On ChatGPT it opens the file viewer and clicks Download. It also takes Gmail and Outlook attachments and NotebookLM sources.
- **Not found in its code:** connector or tool outputs, Project knowledge, GitHub repos.
- **Where the data goes:** everything is uploaded to `backend.tilantra.com`, which stores the capsule and writes a summary. Sign-in is with Google. Its Web Store disclosure lists personal communications and authentication information.
- **Injection:** it types the summary into the target chat's box and drops the files into it.

**Safety.** Private data, untrusted pages and outbound web access in one tutor make a dangerous mix: a hidden line on a page could make the tutor read Gmail and leak the result through a WebFetch URL or a WebSearch query. WebSearch is auto-allowed in the test version. Rules proposed so far:
- The extension or helper fetches each source into the Lesson folder, and the tutor only reads files. The tutor never gets `t3`, `gh` or a site API itself; `t3 thread send` could drive the user's agents.
- Connector tools are read-only. Send, draft, trash and label stay blocked.
- The user approves every connector call.
- After a doubt reads private data, every web call in that doubt asks first.

**Other routes:**
- An "Ask in the original chat" button that pastes the quote, the chain of doubts leading to it, and the question into the chat's composer. It gets all of the chat's context and tools, but clutters that thread, and the answer lands in the chat. The extension could read it back off the page. This shares one mechanism with "Tell the chat" and a deep dive into a new chat; how far that hand-off goes is part of [What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md).
- Sending the page or chat up to the anchor by default would fix the gap Harsh actually hit.

## To find out

1. **claude.ai:** what the internal conversation API returns: tool results, the text of attachments, Project knowledge. Test it with Harsh's login.
2. **ChatGPT:** whether `backend-api/conversation` includes connector and tool results and file IDs. Test it.
3. **Gemini, and AI Studio Build mode:** whether page text plus screenshots is enough, or whether an internal API is worth it.
4. **Google Docs:** whether the export link works from the extension, and how a snip box feels.
5. **T3:** how to link a thread to its provider session logs (Claude, Codex, agy), and whether that is stable enough to use.
6. **Connectors under lockdown:** whether `claude -p --restricted` can load only the claude.ai Gmail and Drive read tools (without the plugin MCP servers), and whether calls to MCP tools arrive as permission requests on stdio.
7. **Token cost:** for a full chat transcript up to the anchor, with and without the prompt cache.

The answer should be a table of source → what it gives → how to fetch it → risk → cost, plus a recommended v2 set.

## Answer

Findings, sources and the probe scripts are in [`research/context-beyond-the-page/`](../research/context-beyond-the-page/findings.md) on `main`. Worked 29 Nov 2026 with the pinned `claude` 2.1.332, T3 Code v0.1.13 and the claude.ai Drive connector. The claude.ai and ChatGPT APIs were read from exporter code, then checked live on Harsh's login (see Comments).

**The tests exposed a gap in how the tutor uses page text it already has.** The research recommends sending the saved page snapshot for questions that use Source context, adding pictures, and reading T3 threads directly. The tests establish technical feasibility and show examples of the gap. Whether and when to ship those features, site APIs, connectors, and GitHub is for [ticket 10](10-feature-list.md).

| Source | What it gives | How Doubt Stack gets it | Risk | Cost (Haiku 5.5) | v2? |
|---|---|---|---|---|---|
| Page text | What's drawn on screen | `innerText` into `source.txt` (have it), sent when the question uses Source context | untrusted text (lockdown already handles it) | ~2.5 chars/token: a claude.ai chat ≈ 11k tokens, ≈ $0.002 the first time, ≈ $0.0001 per later doubt with a 1-hour cache breakpoint | **yes** |
| Pictures (image, SVG, chart, video frame, snip) | the anchor when it's a picture | `captureVisibleTab` cropped, PNG sent inline and saved in the folder | low | ≈ 1.3k tokens for 640×300 | **yes** |
| T3 Code thread | full text past the virtualized timeline; tool calls, commands, diffs, thinking, attachments | text: `t3 thread show --json`; the rest: T3's own database (`turn_items`), read-only by the helper, into a file the tutor can `Grep` | internal schema changes often | text ≈ 25k tokens for a long thread; all tool output ≈ 450k (keep as a file) | **yes** (text by default, tool output as a file) |
| Google Docs | the document text the canvas hides | snip for the anchor; text from `export?format=md` fetched by the extension with the login, or the Drive connector (tested) | low; export link undocumented | the Doc's length | **yes** (export link; check below) |
| claude.ai internal API | whole tree, tool results, uploaded documents' text (`extracted_content`), files, artifacts | `/api/organizations/{org}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true`, cookie only | undocumented, grey under terms, may change | full thread incl. tool results | later, when the page proves short |
| ChatGPT `backend-api` | whole tree, tool messages (exporters drop them), attachments, files | `/api/auth/session` token, then `/backend-api/conversation/{id}`; files via `/backend-api/files/download/{id}` | same | same | later, the fix for long virtualized threads |
| Gemini, AI Studio | nothing more than the page | no per-chat API; Takeout is a batch zip; nothing official for AI Studio | n/a | n/a | page text + pictures to start; open whether more is needed ([ticket 10](10-feature-list.md)) |
| Connectors (Gmail, Drive, …) | what the chat read: mail, files | `claude -p --restricted` without `--strict-mcp-config` loads only the claude.ai connectors; trim to read tools; each call is a stdio permission request | highest: private data next to web access | **15k tokens per request** for 8 read tools (63k for all 72); +3 s start | open: decide from real study use in [ticket 10](10-feature-list.md) |
| GitHub repos | files the chat used | helper runs fixed read-only `gh` commands into the folder | low if the helper runs them | the files read | open: decide from real study use in [ticket 10](10-feature-list.md) |
| Ask in the original chat | everything the chat has, tools included | paste a package into the chat's box | clutters the thread | free | belongs to [What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md) |

**Recommended v2 set:**
1. **Use the whole saved snapshot when the question's context mode includes the Source.** Send it as the first content block with `cache_control: {type: "ephemeral", ttl: "1h"}`, and put the question in a later block so those doubts share the cached start. The spec sets the size cap, when the tutor may use `Read`/`Grep`, and what it sees if the snapshot is partial or caching fails. See [ticket 10](10-feature-list.md).
2. **Pictures** from an element picker or snip box, sent inline (reading the file from the folder costs an extra round trip) and kept in the Lesson folder.
3. **T3 threads read from T3, not the page:** the full text by default, and tool output as a file the tutor can `Grep`.
4. **Google Docs** text through the export link, with the Drive connector as the fallback only if the link fails.
5. **The tutor talks about the chat, not as its author.** [What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md) owns the wording.
6. **Later, behind evidence:** a "Load the full chat" button for claude.ai and ChatGPT when the page is missing turns; connectors as a separate fetch step with read tools only, every call approved, and web calls asking once private data is in the folder; GitHub through the helper.

**The seven to-find-outs:**
1. **claude.ai:**
   - From exporter code: tool results, `extracted_content` for uploads, `files[]` with preview URLs, artifacts.
   - Project knowledge and connector results were not found in any exporter.
   - Not run on Harsh's login.
2. **ChatGPT:**
   - From exporter code: tool messages and file IDs are in the JSON, and exporters skip them.
   - Connector results were not found.
   - Not run on Harsh's login.
3. **Gemini and AI Studio Build:** page text plus pictures is the proposed starting point. The test prompts did not establish whether this covers real study needs.
4. **Google Docs:**
   - The Drive connector returns a Doc as Markdown-like text (tested).
   - Chrome sends cookies on an extension's request to a host it has permission for, unless third-party cookies are blocked, so the export link should work. The fetch itself isn't tested.
   - The snip box's feel is for the prototype or spec.
5. **T3:**
   - `nativeThreadRef.nativeId` in T3's `provider_threads` table maps a thread to its Claude session ID, Codex rollout ID or agy conversation ID (checked on 3 threads each).
   - T3's own `turn_items` table already holds every item for all three providers in one shape.
   - That schema is internal, so read it defensively and fall back to `t3 thread show`.
6. **Connectors under lockdown:**
   - Yes: `--restricted` alone loads the five claude.ai connectors and no plugin servers.
   - `--disallowedTools` trims servers and tools.
   - Calls arrive as `can_use_tool` on stdio, and Deny held.
   - Connectors start `pending`, so wait for `mcp_status` before the first doubt.
   - The helper should allow-list tool names, not rely on the deny list.
7. **Token cost:**
   - A whole chat is 11–25k tokens of text (≈ $0.002–0.005 the first time).
   - With an explicit 1-hour breakpoint, later doubts read it from cache for ≈ $0.0001–0.0003.
   - Without one, every new doubt pays for the whole transcript again.


## Comments

### Live checks on Harsh's login, 29 Nov 2026

Claude ran the checks in the T3 Code browser, which was logged in, printing counts only. Details are in [findings](../research/context-beyond-the-page/findings.md#live-checks-on-harshs-login-29-nov-2026).
- **claude.ai (25 chats):**
  - The API returns every tool call and result in full, **including connector results** (Gmail `get_thread` and `search_threads`, Drive, Sheets), tagged with `integration_name`. They are big: about 36k tokens per chat on average.
  - Uploads' `extracted_content` is present.
  - Project docs are untested, since none of the 25 chats was in a Project.
- **ChatGPT (20 chats):**
  - Tool messages are present (`web.run`, `python`, `file_search`, `api_tool` for apps and connectors, `container.open_image`), with 157k chars of output.
  - Attachments come with IDs, and `search_result_groups` and `citations` are in the metadata.
- **Google Docs:**
  - `export?format=md` and `format=txt` work with the login.
  - The link redirects to `docstext.googleusercontent.com`, so only the extension's service worker (not page code) can fetch it. That last step is untested.

**What this changes:** the v2 set stays the same. For later, "Load the full chat" becomes the way to see what the chat read, its emails and files included, so Doubt Stack never needs to run connectors itself.

### Amended 30 Nov 2026 (project review)

- **Correction.** The 34 saved prompts were written to test the extension. They show how it behaved in those cases, not how often each case comes up in real study. The tested behaviour still stands: the tutor didn't read `source.txt` unless asked to. Conclusions about demand ("no doubt needed a connector", "page text is enough for Gemini") are open, and [ticket 10](10-feature-list.md) decides them.
- **Changed decision.** Recommendation 1 used to say the whole page goes with every doubt. It now sends the saved snapshot only when the question's context mode includes the Source, so that [No context](06-context-model-in-a-lesson.md) sends no Lesson or Source text. The v2 spec defines which modes include the Source.
