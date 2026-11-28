# Which platform?

Type: grilling
Status: resolved
Blocked by: 01, 02, 05, 08, 11
Map: [Doubt Stack v2](../map.md)

## Question

What does v2 run on?

Candidates:
- stay a claude.ai artifact
- a web app on the Claude API (own key or bring-your-own)
- a local server driving the user's installed `claude` CLI, the way T3 Code does
- a fork of T3 Code with its chat UI replaced by a reading view (see [Could v2 be a fork of T3 Code?](11-fork-t3-code.md))
- a Claude Code mod
- a mix, for example an artifact for the phone plus something richer on the laptop

Weigh: the audience decision; web search; phone use (nice to have, not a must); persistence and reloads; cost; how much server Harsh has to run; and how stable the platform is.

If the platform changes, note what moves with it: prompts in v1 are built by reading the rendered page, and anchors are stored as positions in the rendered page. Whether to put a seam between the app's own logic and the platform (asking Claude, saving Lessons) is part of this decision only if more than one platform is chosen.

## Answer

**A Chrome extension plus a small local helper that runs Harsh's installed `claude` on his Pro plan.** Grilled with Harsh on 28 Nov 2026, after an independent review of the platform proposal from his Google AI Studio session. The review's facts are under Comments.

1. **The goal grew.** v2 is for asking a doubt about anything Harsh is reading, not only Claude's answers: web pages and articles, AI answers on other sites (Google AI Overviews, ChatGPT, Claude.ai, T3 Code), PDFs on the web or on disk, and Google Docs. The aim is to get as close to that as possible; at the very least, a study tool he actually uses. How close each kind of content gets:

   | Content | How a doubt is asked | Close to v1's tap? |
   |---|---|---|
   | Web pages, AI answers on other sites, T3 Code | The extension reads the page text; tap a sentence | Full |
   | PDFs, on the web or on disk | Opened in the extension's own PDF viewer (PDF.js), because Chrome's viewer blocks extensions; local files need "Allow access to file URLs" | Full |
   | Google Docs, Slides and other canvas apps | Drag a box for a screenshot the tutor reads, or paste the text. Docs draws text on a canvas, and the text access Grammarly uses is a private Google allowlist | Capture first, then ask |
   | Apps outside Chrome | A shortcut that grabs the selection or a screenshot | Later |

2. **Platform:** a Chrome extension (Chrome and other Chromium browsers, not Firefox or Safari) plus a local helper that the extension starts through Chrome's native messaging. The helper runs the installed, unmodified `claude` on the Pro plan, locked to reading files, web search and fetching pages, with its own tutor prompt in place of Claude Code's coding prompt. Bring-your-own API key stays the fallback. The v1 artifact stays live as it is, for the phone. Ruled out: the artifact (can't see other pages), a mod (terminal only), a T3 Code fork (works only inside T3 Code), and a hosted API web app (can't read tabs, and local files need a helper anyway).
3. **Storage:** a folder on the laptop, `~/DoubtStack/`, with one sub-folder per Lesson holding the Lesson file plus its captures (screenshots, a copy of the PDF, the source link). The helper searches the files. Each Lesson's folder is also the tutor's working folder, so the tutor can `Read` captured PDFs and screenshots, and later search earlier Lessons (the v1 FastAPI gap). Browser storage was rejected because removing the extension or resetting Chrome erases it. A single SQLite file was rejected as opaque to the tutor. An index can be added later without moving the data.
4. **One dividing line, around asking Claude.** The app hands over the question, its context and its settings, and gets a streamed answer back. `claude` sits behind it now; a bring-your-own key can replace it later. Saving gets no dividing line: the phone is out of scope, a cloud interface would be guessed before its sync needs are known, and the tutor's direct reads of the Lesson folder would go around it anyway. All saving code stays in one module.
5. **What moves with the platform:** prompts are built from saved Turns, never by reading the page. Anchors are stored as the quoted text plus the text around it, against the saved copy, not as positions in the rendered page. This settles "Anchors that survive a new renderer" on the map.
6. **Source:** a Lesson can start from something Harsh was reading, its Source, instead of from his own question. One Source has one Lesson: opening the same page or PDF again reopens it, and a page that changed or was regenerated keeps its old doubts on the saved copy. Lessons from his own question, and deep dives, stay. A "New Lesson on this Source" button lets him start over on purpose (handed to the feature list). Grouping Source Lessons under Topics stays with Topics.

**Risks accepted** (details under Comments): `--bare`, which ignores the subscription login, is due to become the default for `claude -p`, with no date given. Anthropic is moving scripted use off plan limits (the June change was paused). Personal use of the unmodified binary is allowed, and the 12 Nov Usage Policy change targets services, not personal use; handing the tool to friends on Harsh's login is not allowed. If the Pro route breaks, only what sits behind the dividing line changes.

**Handed on**
- [First test version: does the platform work end to end?](12-first-test-version.md): a task, and the one exception to "no v2 code".
- [Where do doubts appear on other sites?](13-where-doubts-appear-on-other-sites.md): a prototype.
- [Which features are in v2?](10-feature-list.md): screenshot and paste capture, the PDF viewer, a shortcut outside Chrome, the tutor searching earlier Lessons, and "New Lesson on this Source".

## Comments

### Facts from the independent review (28 Nov 2026)

Checked on Harsh's laptop (`claude` 2.1.332, Chrome 158), in `pingdotgg/t3code` at `8c42365`, and in Chrome's and Anthropic's docs.

**`claude -p`**
- `--output-format stream-json` needs `--verbose` in print mode; without it the CLI exits with an error. `--include-partial-messages` streams tokens.
- `--allowedTools` only skips permission prompts; it doesn't remove tools. With Harsh's default config, the first turn had 26 tools and 8 MCP servers, including the claude.ai Gmail, Drive and Calendar connectors. `--restricted --strict-mcp-config --tools "WebSearch,WebFetch,Read,Glob,Grep"` gives exactly those 5 tools and no MCP servers, ignores user, project and local settings, and keeps file tools inside the working folders.
- Tokens per turn: about 4.7k locked down, against about 36k with the defaults, so 7–8× more plan usage per doubt.
- `--system-prompt` replaces Claude Code's prompt and works on the Pro login.
- Latency on Haiku: the session starts in 0.2–0.3 s. First token takes 2.7 s in a new process and 1.4 s reusing one (`--input-format stream-json`, with several user turns over stdin). Keep one process per open doubt.
- Images: base64 image blocks over `--input-format stream-json` work (tested). PDFs: save them into the Lesson folder for `Read`. PDF blocks over stdin are untested.
- `--model` and `--effort low|medium|high|xhigh|max` exist. `--resume <id> --fork-session` forks only from the end of a session; forking mid-session is an Agent SDK option (`resumeSessionAt`). Building prompts from saved Turns avoids depending on either.
- `--bare` never reads the login (`Not logged in · Please run /login` on Harsh's laptop). The [headless docs](https://code.claude.com/docs/en/headless) say it "will become the default for `-p` in a future release". Pin the CLI version.
- Policy, from the [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance): nothing prevents "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription", and plan limits "assume ordinary, individual usage of Claude Code and the Agent SDK". The 15 June 2026 move of Agent SDK and `claude -p` usage to a separate credit was paused. Reports of an October change (credits for Max and Team, none for Pro) come from secondary sources only.

**Chrome**
- `CSS.highlights` marks text without changing the page's DOM (Chrome 105+). `CSS.highlights.highlightsFromPoint()` (Chrome 140) and `document.caretPositionFromPoint()` handle taps. The `::highlight()` rule must be in a page-level stylesheet, and it doesn't reach into shadow roots. Highlights are live Ranges, so they vanish when React replaces text nodes or a virtualized row unmounts; re-anchoring by quote is the real work. Using it from a content script is untested.
- [Side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel): one per tab via `setOptions({tabId})`. `open()` needs a user gesture; per the docs a content-script click counts, but call it before any `await` (breakage was reported after Chrome 127). `close()` exists from Chrome 141. There is no width API.
- [Service worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle): stops after 30 s idle. WebSocket messages reset the timer (116+), `connectNative` keeps it alive (105+), and one event can't run past 5 minutes. Extension pages (the side panel, the Lesson page) can hold their own `connectNative` port, which avoids the service-worker timeout.
- [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging): host → Chrome is at most 1 MB per message, Chrome → host 64 MiB. The host lives as long as its port. Content scripts can't call `connectNative`.
- Private Network Access was replaced by the [Local Network Access](https://developer.chrome.com/blog/local-network-access) prompt (Chrome 142). Extensions with host permissions are reported exempt "currently". Native messaging needs no network port at all.
- Chrome's built-in PDF viewer blocks content scripts.
- Google Docs has [drawn text on a canvas since 2021](https://workspaceupdates.googleblog.com/2021/05/Google-Docs-Canvas-Based-Rendering-Update.html); text access for extensions is a private Google allowlist.

**T3 Code (`8c42365`)**
- The chat timeline is virtualized with `LegendList` (`apps/web/src/components/chat/MessagesTimeline.tsx:1501`). Rows carry `data-timeline-row-id`, `data-message-id` and `data-message-role` (lines 1710–1715).
- "A side chat cannot start another side chat." (`apps/server/src/orchestration-v2/ThreadForkService.ts:91`).
- Its Claude adapter uses `@anthropic-ai/claude-agent-sdk` with `pathToClaudeCodeExecutable`.
- At least 1,200 commits landed on `main` in the week to 28 Nov (170+ a day), so a T3 Code site adapter will break often.
- `ORCHESTRATION_PROTOCOL_VERSION = 2`, and the server rejects clients on any other version.

**Failure modes to design for**
- Anchors on other sites: store the quote plus the text around it, watch for DOM changes, and keep a list of orphaned doubts. Google AI Overviews are rebuilt on every visit, so the saved copy is the record.
- The Path on other sites is best-effort, because virtualized threads render only what's on screen. Default context: the sentence, its paragraph, the whole answer and the question it answered.
- SPA navigation doesn't re-run content scripts; listen for history changes.
- KaTeX renders math twice (MathML and HTML); take the TeX from `annotation[encoding="application/x-tex"]`. `Intl.Segmenter` splits wrongly on "e.g." and "Fig. 3".
- Tapping text conflicts with links and selection; use Alt+click, or select and then press a shortcut.
- Chrome starts the helper without the shell's nvm `PATH`. Use absolute paths, and never log to stdout, because stdout carries the messages.

**Security**
- No localhost HTTP or WebSocket server: any page can try `ws://127.0.0.1`, and CORS doesn't cover WebSocket handshakes. Native messaging lets only the extension IDs in `allowed_origins` start the helper.
- Prompt injection: page text is untrusted, and it goes to an agent that can `Read` files and `WebFetch` out. Use `--restricted`, an empty per-Lesson folder by default, deny rules such as `Read(**/.env*)`, and approval for `WebFetch` whenever a repo is attached.
