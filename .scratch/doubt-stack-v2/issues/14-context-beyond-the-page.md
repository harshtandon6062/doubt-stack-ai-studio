# Context beyond the page: what can the tutor see, and how does it get it?

Type: research
Status: claimed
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

**How big the gap is.** Harsh's 34 saved questions from the test version (`~/DoubtStack/`):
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
