# Doubt Stack v2 — Specification

Status: ready-for-agent
Map: [Doubt Stack v2](map.md)

## Problem Statement

When studying from an AI Chat, technical article, documentation page, PDF, or Google Doc, the student frequently hits a confusing sentence, formula, diagram, or questionable claim. Asking clarifying questions inside the original Chat pollutes the main conversation and breaks reading flow; switching to a separate AI window loses the passage and forces manual copy-pasting; and reading passively without checking claims lets a confident Chat or article teach wrong facts convincingly.

Doubt Stack v1 proved the core reading-companion workflow inside a claude.ai artifact, but it is trapped inside a single artifact page. It cannot attach to external web pages, other AI Chats, PDFs, or Google Docs; it cannot inspect local code folders, screenshots, or earlier Lessons; it cannot run code to test a claim; and it reloads poorly without durable local storage.

The student needs a personal study reader that works on anything they are reading in Chrome on their laptop, keeps their Doubts anchored right where they paused, checks whether to trust passages as closely as they choose, and saves every Lesson durably on disk without taking over from the original Chat.

## Solution

Doubt Stack v2 is a Manifest V3 Chrome extension paired with a local native messaging helper running the student's installed, unmodified `claude` CLI on their Pro subscription (with a clean dividing line around the Tutor backend so other backends can slot in later). Its job is:

> "Doubt Stack makes sure you understand what you're reading, and checks whether to trust it as closely as you choose. Whatever you're reading (a Chat, an article, a PDF) stays the main thread, and Doubt Stack answers your doubts about it without taking over."

On any page where Chrome permits extension access, the student Alt+clicks a sentence, selects text, picks an image/region, or targets a whole answer or Source to open a Shadow DOM Doubt card right beneath the paragraph. Doubts can nest inside Tutor answers, continue with Follow-ups, stack as tabs on the same passage, sit in a Held doubt tray until ready, or run as disposable `/btw` questions. When a host page repeatedly removes a card, clips it, unmounts its passage, or is an unsupported surface (such as a canvas or code editor), the card seamlessly moves to Chrome's side panel with all draft and streaming state intact.

Every Lesson is stored as its own folder under `~/DoubtStack/` with immutable Source snapshots, attached library items, traces, and an append-only Doubt log built for cache-first Full context on Sonnet 5.5 by default. The Tutor can search the web, fetch approved pages, read other Lessons and attached folders, run read-only connectors or GitHub reads, and execute code inside a fail-closed bubblewrap sandbox writing only to the Lesson's disposable `scratch/` folder—with all real tool approvals rendered exclusively in extension-owned panel UI. Fact-check levels (Off, Notice, Check, Watch) surface evidence-backed "Tutor disagrees" Flags, two manual hand-off buttons (Send to chat and Copy for a deep dive) bridge back to AI Chats without ever auto-sending, and Topics, a full-tab Lesson reader, search, and Takeaway-driven revision summaries turn accumulated Doubts into lasting study material.

## User Stories

### Anchoring and Asking Doubts

1. As a student, I want to Alt+click any sentence on a web page, AI Chat, or article to open a Doubt card right under that paragraph, so that I can ask about a confusing line without losing my place.
2. As a student, I want to select any text span and press a keyboard shortcut or choose "Ask a doubt" from the context menu, so that I can anchor a Doubt to an exact phrase or multi-sentence passage.
3. As a student, I want Alt+clicking a sentence inside a link to capture the sentence instead of navigating away, so that I can ask about linked text without leaving the page.
4. As a student, I want sentence anchoring to keep abbreviations like "e.g." and "Fig. 3" intact, anchor code blocks line by line regardless of block length, skip hidden DOM copies and embedded `<style>` tags, and extract TeX cleanly from KaTeX elements, so that my Anchor quote matches what I actually read.
5. As a student, I want anchoring on a streaming AI answer to capture by sentence rather than taking an unfinished short paragraph whole, so that my Anchor does not accidentally grab half of the next sentence.
6. As a student, I want to ask a Doubt anchored to an entire AI answer or the entire Source, so that I can ask broad questions like summarizing an answer or checking an entire section.
7. As a student, I want to anchor a Doubt to a picture, SVG diagram, chart, or video frame using either an element picker or a dragged snip box over the visible tab, so that I can ask about visual material as easily as text.
8. As a student, I want picture-region Anchors to record the underlying element, relative box offset/size, nearby text, and video timestamp (when applicable), so that the highlight box redraws on reopen or falls back cleanly to the side panel with the saved picture if the element disappears.
9. As a student, I want to Alt+click or select any passage inside a Tutor's answer to open a nested Doubt directly beneath that paragraph, so that I can drill down recursively until a concept clicks.
10. As a student, I want to ask a Follow-up inside an existing Doubt to add another Turn to the same thread, so that I can refine an explanation without creating unnecessary nesting.
11. As a student, I want to ask multiple separate Doubts on the same passage via tabs inside one inline slot and a "+ New doubt on this line" button, so that tapping an already-marked line both reveals existing Doubts and makes starting another effortless.
12. As a student, I want to anchor and write a Held doubt without sending it immediately and manage all Held doubts in a dedicated tray (Send, Send All, Edit, Drop), so that I can capture questions while reading and batch or discard them if later paragraphs answer them.
13. As a student, I want each Doubt to display a short, legible question title alongside its hierarchical label (such as `2.1`), so that I can scan folded Doubts and tabs at a glance.
14. As a student, I want to delete any Doubt (removing its entire nested subtree) with an Undo toast lasting about 10 seconds while keeping remaining sibling numbers stable, so that I can clean up unwanted threads without invalidating references to earlier Doubt numbers.
15. As a student, I want to start a `/btw` Doubt that receives only the Tutor's standing rules and preferences (never the Source or Lesson) and automatically deletes itself and its nested children when I explicitly close it ("Got it" or ×), with a ~10-second Undo toast and a "Keep" button to promote it into an ordinary Doubt, so that quick unrelated side questions never clutter my Lesson or invalidate its cache.
16. As a student, I want scrolling past a `/btw`, switching tabs, or closing the browser to leave an open `/btw` intact until I explicitly close it, and to persist open `/btw` Doubts against crashes while keeping them out of the Doubt log, exports, and revision summaries unless promoted via Keep, so that I never lose an active side question accidentally.
17. As a student, I want to reopen a Source and land right where I left off with all prior Doubts, marks, and answers intact, so that multi-session study feels continuous.
18. As a student, I want to stop a streaming Tutor answer at any time and retry an interrupted or failed Turn in place, so that I stay in control of slow or disconnected answers.

### Inline Cards, Placement, Fallback, and Visuals

19. As a student, I want Doubt Stack to work on any website where Chrome permits extension access without requiring me to maintain a site allowlist, so that I can immediately ask Doubts on whatever I open while studying.
20. As a student, I want live inline Doubt questions, answers, and drafts to render in a Shadow DOM card right below the anchored block (and before any nested list inside an `<li>`), so that cards size, scroll, and flow naturally with the page.
21. As a student, I want inline cards to work inside nested frames such as claude.ai artifacts (`srcdoc`, `about:blank`, and fallback-origin frames), with context-menu captures routed to the originating frame, so that interactive explainers and artifacts work like ordinary pages.
22. As a student, I want inline card styling to load via constructed stylesheets resilient to strict page CSP, match the host page's light or dark background color rather than only the OS theme, and use `display: flow-root` with `!important` layout guards, so that cards stay readable and narrow beside floating figures instead of colliding with them.
23. As a student, I want keyboard and mouse events to stop at the Shadow DOM card boundary, so that typing inside a card on sites like ChatGPT or claude.ai never leaks keystrokes into the host site's composer.
24. As a student, I want plain-text emails separated by `<br><br>` to place inline cards at the paragraph break rather than below the entire email signature, so that studying from emails feels natural.
25. As a student, I want layout tables (such as HTML newsletters) to place inline cards inside the table cell under the paragraph, and data tables or PR diffs to insert a full-width row beneath the clicked row (falling back to the side panel if the site redraws rows), so that cards never jump screens away after a huge table.
26. As a student, I want code editors like Monaco, CodeMirror, and Ace to be detected automatically and routed to the side panel (or a card outside the editor), so that absolutely positioned editor lines never draw over a Doubt card or fight Alt+click multi-cursor gestures.
27. As a student, I want a card removed by a host page re-render to be reinserted promptly with the active editor and caret position restored, and if the page removes it 5 times within 30 seconds, clips/overflows it, or unmounts its passage, I want it to move automatically to the side panel, so that aggressive SPAs and virtualized lists never lose my work.
28. As a student, I want moving a Doubt between an inline card and the side panel (or scrolling a virtualized row away and back) to preserve my exact unsent draft, streaming answer, and Turn identity without starting a duplicate Turn, so that fallback transitions are invisible and lossless.
29. As a student, I want a Setting to place all Doubts in the side panel by default (including when I want sensitive content kept out of the host page DOM), so that I can opt out of inline cards whenever I prefer.
30. As a student, I want each nesting level to have its own distinct color rail, label chip, and depth dots, so that deep chains like `3 → 3.1 → 3.1.1` are immediately clear by eye.
31. As a student, I want the side panel to offer two layouts as a Setting—References (default, showing each Doubt headed by its quote with click-to-scroll and saved paragraph fallback when missing from the page) and Copy (showing the saved Source reader at panel width with inline Doubts)—so that I can choose the view that best fits the current Source.
32. As a student, I want the side panel to list Doubts in page order by default, follow my reading position on the page automatically (pausing when I manually scroll the panel and offering a "Follow page" resume button), scroll and highlight newly opened Doubts, and offer "Newest first" as a Setting, so that panel navigation stays synchronized with the page.
33. As a student, I want a Setting (on by default) to clear any leftover browser text selection on the host page when I start typing in the side panel, so that stale blue page selections are not mistaken for Doubt Stack marks.
34. As a student, I want finished Doubts to fold automatically once I have seen their end mark and scrolled them completely above the header (as a Setting, on by default), while also allowing manual folding via "Got it" (which smoothly returns focus and highlights the next parent block), so that my reading surface stays uncluttered.
35. As a student, I want layout changes above my reading line to preserve my viewport scroll position (and newly opened cards on bottom-pinned chats like T3 Code to scroll into view), so that opening or folding Doubts never makes the page jump unexpectedly.
36. As a student, I want Tutor answers to render mathematical notation using KaTeX—even while streaming—without breaking sentence Anchor offsets across formulas, so that math-heavy study reads cleanly and remains fully anchorable.

### Context Model, Tutor Voice, and Prompt Caching

37. As a student, I want every Doubt to use Full context by default (the Source plus the append-only Doubt log), with an "Only this thread" toggle to send only the Source and this Doubt's Path when answers drift, and a `/btw` button for standing-rules-only questions, so that the Tutor has rich awareness of my Lesson without forcing me to manage complex modes.
38. As a student, I want the draft input to display the active Context mode clearly and every saved/rendered answer (including folded chips and exports) to display a visible mode tag (`Full`, `This thread`, or `btw`), so that I always know what context produced an answer.
39. As a student, I want every Tutor answer to end with a concise one-line Takeaway generated as part of the same answer (with no extra model call), so that long Lessons can collapse older entries cheaply and revision summaries and hand-offs have ready-made summaries.
40. As a student, I want the Tutor to follow a cache-first prompt layout with a single 1-hour cache bookmark at the end of the append-only Doubt log, automatic compaction switched off, and a configurable token budget (default ~60–80k tokens) that collapses the oldest half of the Doubt log to question + Takeaway in one batch when exceeded, so that long Lessons stay accurate, fast, and economical on my Pro plan.
41. As a student, I want huge Sources (over ~50k tokens, such as long PDFs or tool-heavy T3 threads) to be split into sections with one-time Haiku one-line summaries forming a contents page, sending the contents page plus the section around my Anchor and its neighbours while letting the Tutor search the rest of the saved Source on demand, so that massive Sources never push the Tutor into degraded long-context quality.
42. As a student, I want Follow-ups inside an open Doubt to reuse that Doubt's warm Tutor process (prepending any new Doubts asked elsewhere in the Lesson since the last Turn) and rebuild cleanly from saved Turns if the process was evicted or settings changed, so that Follow-ups respond rapidly while remaining consistent with the rest of the Lesson.
43. As a student, I want the Tutor to default to Sonnet 5.5 (configurable in Settings along with reasoning effort), to refer to whatever wrote the Source in the third person ("the chat says…", "the article…", using "I" only for its own earlier answers), and to reuse the passage's own terminology (adding a common synonym once in brackets if helpful), so that the Tutor never confuses me by impersonating the Source's author.
44. As a student, I want a personal `~/DoubtStack/preferences.md` file editable from Settings and sent with the Tutor's standing rules at the cached top of every prompt, so that I can tune the Tutor's explanation style persistently across all Lessons.

### Fact-Checking, Flags, and Watch

45. As a student, I want four Fact-check levels—Off, Notice (default), Check, and Watch (opt-in)—with a default level in Settings and an "Ask for a level on each new Lesson" toggle (on by default), so that I can match verification rigor to what I am studying.
46. As a student, I want the Tutor at Notice level to flag a passage only when it spots a problem while answering, and at Check level to check every Doubt's passage and open with an explicit verdict (`Holds`, `Tutor disagrees`, or `Couldn't check`), so that I can demand verification on critical study material.
47. As a student, I want every Flag to require checkable evidence (a quoted line from a cited source with link, two quoted passages showing an internal contradiction, or full runnable code/calculation), to read the full saved Source before flagging, and to appear as a "Tutor disagrees" block (never "Correction") containing the quoted claim, evidence, and one line on what the Tutor thinks is right—falling back to at most a plain "I'm not sure this holds, because…" line without evidence—so that Flags are trustworthy and verifiable.
48. As a student, I want Fact-check rules (Notice, Check, and Watch) to cover the Tutor's own earlier answers as well as the Source (with Send to chat hidden on Flags against Tutor text), so that mistakes by the Tutor itself are caught too.
49. As a student, I want a Flagged passage to keep a visible mark until I click Dismiss, and Dismiss to suppress further Flags on that passage within the Lesson, so that resolved warnings stay out of my way.
50. As a student, I want opt-in Watch mode to scan each completed AI Chat response, scan an article once when a Lesson starts, or scan visible scrolled sections of a long PDF using a two-stage pipeline (configurable claim-lister model defaulting to Haiku, configurable claim cap defaulting to 12, configurable judge model defaulting to one tier above the Tutor—Opus for Sonnet/Opus Tutors, Sonnet for Haiku Tutors—and configurable cap defaulting to 3 margin marks per response), prioritizing material mistakes and suppressing repeated warnings across Source and Tutor text, so that Watch catches real errors without burying me in trivial noise.
51. As a student, I want a "Check this whole answer or page" button that works at any Fact-check level (including Off), creates a Doubt anchored to the whole answer or Source, checks all material claims without Watch's 3-mark cap, lists each claim as `Holds`, `Tutor disagrees`, or `Couldn't check`, and marks Flagged passages on the page, so that I can audit an entire response on demand.

### Hand-Off to Chat and Deep Dives

52. As a student, I want a "Send to chat" button on AI-chat Sources that composes a draft into the Chat's input box—never sending automatically—from either a Flag ("You said X, but [source] says Y. Which is right?"), a single Doubt (passage, ancestor questions, and question), or multiple ticked Doubts (questions plus one-line Takeaways ending with "No need to re-explain these"), and marks the Doubt "Asked in the chat", so that I can update the Chat cleanly when needed without auto-cluttering it.
53. As a student, I want a "Copy for a deep dive" button on any Source that copies a self-contained context package carrying the Path up to that point so I can paste it into any AI app, plus an option on AI-chat pages to open a new Chat tab on the same site (linking the new Deep dive Lesson back to its originating Doubt when Doubt Stack opened that tab), so that I can explore tangents deeply without turning Doubt Stack into a chat app.
54. As a student, I want a "New Lesson on this Source" action that preserves my previous Lesson(s) on the same Source and lets me switch among them by date (opening the newest by default while never auto-creating duplicates), so that I can revisit a Source cleanly for a fresh study pass.

### Tools, Lesson Library, Privacy, and Bash Sandbox

55. As a student, I want the Tutor to run WebSearch automatically without asking in any Lesson, so that fact-checking and current technical lookups stay fast and uninterrupted.
56. As a student, I want WebFetch to open freely in public Lessons and for URLs coming from my own question, the Tutor's search results, or the Chat's own citations, while prompting for approval in extension-owned panel UI for any other URL in a private Lesson, so that untrusted text in private Lessons cannot exfiltrate my data.
57. As a student, I want each Lesson to have a Lesson library listing attached files, local folders/repos, captured pictures, other Chats, other Lessons, and connectors, with an `@` reference picker in the Doubt box showing stable numbered handles (like `@pic-4`) and auto-generated titles without thumbnails, so that I can point the Tutor at relevant context on demand without bloating every prompt.
58. As a student, I want single attached files, pictures, and fetched other Chats to be snapshotted into the Lesson folder (linking very large files instead), while attached folders/repos and other Lessons are read live in place and connector results are fetched on demand without persisting emails to disk, so that storage stays clean and predictable.
59. As a student, I want picture titles to be written automatically by the Tutor during the first Doubt that uses a picture (showing "Picture N" beforehand) and to be renamable by me, so that `@` references stay human-readable at zero extra model cost.
60. As a student, I want a Setting (on by default) allowing the Tutor to read my other saved Lessons read-only (listing Lessons in the same Topic first) and showing each read in the trace—or restricting it to explicitly `@`-referenced/attached Lessons when off—so that concepts learned in earlier Lessons carry forward naturally.
61. As a student, I want a Lesson to be automatically classified as private whenever its Source is private (my own Chat, email, Google Doc, local PDF) or any private library item is attached (local files/folders, connectors, other Lessons), determined at attach time so approval behavior never shifts mid-Doubt, so that privacy safeguards are predictable.
62. As a student, I want read-only claude.ai connectors (Gmail, Google Drive, Google Calendar, Google Sheets, Claude Docs) and T3 thread reads to be off by default with an on/off toggle per Lesson or question and explicit Allow/Deny approval per call in the side panel—never exposing send, write, or delete tools—so that the Tutor can inspect my connected context safely.
63. As a student, I want read-only GitHub repository access to run through fixed read-only `gh` commands executed by the helper rather than giving the Tutor or sandbox my GitHub token, so that I can verify claims against repos safely.
64. As a student, I want a sandboxed Bash tool (off by default) that fails closed if bubblewrap/AppArmor is unavailable, confines reads to the Lesson, attached folders (minus secrets like `.env`, keys, `.ssh`, `.aws`, `.config/gh`), and explicit tool runtimes, restricts persistent host writes strictly to the Lesson's disposable `scratch/` folder, runs without per-command prompting when reads are confined (with time and memory limits), and records every command and write in the trace, so that the Tutor can run calculations and test code safely.
65. As a student, I want optional Settings (both off by default) for package installs from PyPI and npm into `scratch/` (asking approval for each install) and "Internet in Bash" (asking approval once per new domain per Lesson, remembering both Allow and Deny decisions across processes, and showing a privacy warning in private Lessons), with all blocked network calls recorded in the trace, so that I can verify real libraries or endpoints safely when needed.
66. As a student, I want a Setting (off by default) to enable subagents (the Agent tool) for parallel verification and tool chains, inheriting restricted boundaries and approval routing and displaying child tool calls nested inside the "What I did" trace, so that heavy checks can run faster when I am willing to spend more plan allowance.
67. As a student, I want all real tool approval requests and Allow/Deny controls to appear strictly in extension-owned side panel UI (with inline cards only directing me to the panel), so that host-page scripts can never forge approvals or intercept permission decisions.
68. As a student, I want a "What I did" trace inspector on every Tutor answer showing what context was sent, Tutor thinking, each tool call (including nested subagent calls), tool outputs, Allow/Deny decisions, `scratch/` writes, and blocked network attempts, so that I can inspect exactly how an answer or Flag was produced.
69. As a student, I want a setup/diagnostics screen showing pinned `claude` status, shortcut status, and guided one-time AppArmor setup steps for the Bash sandbox, so that I can get everything running cleanly on my laptop.

### Sources Beyond the Page

70. As a student, I want T3 Code Lessons to read full thread text directly from T3 (overcoming virtualized timelines) and save tool outputs/diffs/thinking into a searchable file in the Lesson folder, asking confirmation before attaching the T3 thread's project folder, so that Doubts on T3 threads have complete context.
71. As a student, I want explicit "Load the full chat" and "Add another chat" buttons on claude.ai and ChatGPT Sources to fetch full conversation trees, attachments, tool/connector outputs, and search citations into the Lesson folder on demand, so that long virtualized or tool-heavy Chats can be studied completely without background scraping.
72. As a student, I want web and local PDFs to open in Doubt Stack's own PDF.js viewer with a real selectable text layer for sentence Anchors, inline or panel Doubts, and local file access, so that PDFs work like web pages despite Chrome's built-in viewer blocking extensions.
73. As a student, I want Google Docs to open by default via PDF export in Doubt Stack's PDF.js viewer (preserving exact layout and sentence Anchors) with a DOMPurify-cleaned HTML reader copy as a reflowing alternative and a "Reload from Doc" button to pick up later edits, so that canvas-rendered Docs become fully anchorable without manual screenshotting.
74. As a student, I want Gemini and AI Studio Sources to scroll to load earlier turns before capturing page text plus pictures, so that as much of the visible conversation as possible enters the saved snapshot.

### Reliability, Persistence, Organisation, and Revision

75. As a student, I want every Turn routed by an immutable `turnId` and `attempt` against captured Lesson/Doubt references, with drafts scoped per tab and canonical Source URL, so that delayed saves, tab switches, or same-tab navigation never misroute a draft, answer, or approval.
76. As a student, I want double-submitting a new Doubt or pressing Enter during a streaming Follow-up to leave the active Turn untouched, and closing the panel or restarting the helper to checkpoint partial answers and recover unfinished Turns as `interrupted` with one-click Retry, so that I never lose work in progress.
77. As a student, I want two Chrome windows studying the same Lesson to merge their changes losslessly under cross-process locking, atomic writes, and rolling backups, with corrupt files recovered from backup or failing loudly without overwriting my data, and Lessons larger than Chrome's 1 MB native messaging cap to transfer transparently in chunks, so that my study archive stays uncorrupted.
78. As a student, I want hash-routed SPAs (`#/…`, `#!…`) to get distinct Lessons while ordinary section anchors (`#section`, `#L42`, `#:~:text=…`, `#page=…`) reopen the same Lesson, and every Doubt to stay bound to the immutable Source snapshot captured when it was asked, so that regenerated AI answers or edited pages never detach old Doubts from their original text.
79. As a student, I want to organize Lessons into Topics (each Lesson belonging to one Topic or none, movable any time), with the new-Lesson card pre-filling a Topic guess (earlier Lessons on the same site/Chat, else a quick Haiku match against existing Topic names, never inventing a Topic, and skippable without blocking my first Doubt), and with "New Lesson on this Source" and Deep dive Lessons inheriting their parent's Topic, so that my archive stays organized with almost zero friction.
80. As a student, I want a full-tab Lesson tab rendering the saved Source with all marks, Flags, and inline Doubts, so that I can revise saved Lessons even if the original web page is offline, changed, or couldn't host inline cards.
81. As a student, I want instant Revision summaries per Lesson or per Topic built directly from saved Takeaways and Flags (with links back to each passage and zero model cost), plus an optional "Write me a summary" button and Markdown export, so that revising weak spots before exams or interviews takes seconds.
82. As a student, I want keyboard navigation (`j`/`k` between Doubts, `Esc` to cancel a draft or fold the deepest open Doubt), a jump list of Doubts plus a jump to the end of the Source, and full-text search across all saved Lessons, so that I can move rapidly across a large study library.

## Implementation Decisions

### Platform, Packaging, and Native Messaging Architecture

- **Chrome Extension (MV3) + Local Native Messaging Helper:** The system consists of a Chrome extension (content scripts running with `all_frames: true` and `match_origin_as_fallback: true`, background service worker, side panel, PDF viewer page, and full-tab Lesson reader page) communicating with a local Node.js native messaging host registered via Chrome's `NativeMessagingHosts` manifest with a fixed extension ID in `allowed_origins`.
- **No localhost HTTP or WebSocket server:** All extension-to-helper communication travels over Chrome native messaging stdio (4-byte little-endian length prefix + UTF-8 JSON). The helper must never log to stdout (logs go to a helper log file).
- **Bidirectional message chunking:** A native framing module splits any payload exceeding a safe target (~450 KB) into chunk envelopes in both directions and reassembles them transparently, ensuring Lessons and captures larger than Chrome's 1 MB host→extension limit never fail or truncate.
- **Service worker and port lifecycle:** Extension pages (side panel, Lesson tab) hold native messaging ports directly where appropriate, and the background worker coordinates tab/frame routing and calls `sidePanel.open()` synchronously inside user-gesture handlers before any `await`. Reconnecting after service-worker idle shutdown must never discard active drafts or duplicate running Turns.
- **Pinned `claude` CLI:** The installer copies the verified `claude` binary into Doubt Stack's local data directory, records absolute paths to `node` and `claude` in helper config (since Chrome launches helpers without shell nvm `PATH`), and launches the CLI with `DISABLE_AUTOUPDATER=1`, `DISABLE_COMPACT=1`, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.

### Dividing Line: Tutor Backend Module

- **Single provider abstraction:** All model calls sit behind one Tutor backend module interface. Callers supply `{ key, lessonId, doubtId, turnId, attempt, cwd, contentBlocks, systemPrompt, model, effort, toolPolicy, sandboxPolicy, mcpConfig }` and receive a typed event stream (`start`, `first`, `text`, `thinking`, `tool`, `tool_result`, `tool_error`, `permission`, `limits`, `done`, `error`), plus `permissionReply(key, requestId, decision, turnId)`, `stop(key, turnId)`, `isRunning(key, turnId, attempt)`, `activeTurns()`, `forget(key)`, and `closeAll()`.
- **Process pool policy:** One warm `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio --no-session-persistence --disable-slash-commands` process per open Doubt, capped initially at **4 live warm processes** with **10-minute idle eviction** (never evicting a process with an active Turn or active background subagent). When evicted, closed, or when model/effort/policy changes, the next Turn spawns a fresh process and rebuilds prompt blocks from saved Turns.
- **Error detection:** Check both `result.subtype` and `result.is_error` on CLI result frames (API errors such as 400 cache-breakpoint failures can arrive with `subtype: "success", is_error: true`).
- **Rate-limit reporting:** Forward `rate_limit_event` windows/utilization to the UI for awareness without asserting unverified Pro quota discount formulas.

### Storage, Persistence, and Reliability Module

- **Filesystem layout:** All persistence lives in one Lesson store module rooted at `~/DoubtStack/`:
  - `~/DoubtStack/preferences.md` — user's persistent Tutor instructions.
  - `~/DoubtStack/topics.json` — Topic registry (IDs, names, ordering).
  - `~/DoubtStack/<lessonId>/` — one directory per Lesson containing:
    - `lesson.json` and rolling backup `lesson.json.bak`
    - `source.txt` (original captured Source text, never clobbered)
    - `snapshots/snap-<hash12>.txt` (immutable content-addressed Source snapshots)
    - `pictures/` (captured PNGs for picture Anchors and library pictures)
    - `files/` (snapshotted single attached files; oversized files linked by path in metadata)
    - `chats/` (snapshotted other Chats fetched via "Add another chat" or "Load the full chat")
    - `traces/<turnId>-a<attempt>.json` (per-Turn raw thinking, tool calls/results, permissions, blocked network events)
    - `scratch/` (the Tutor's disposable workbench: scripts, outputs, `scratch/tmp/`, `scratch/cache/`, installed packages; excluded from revision/export).
- **URL canonicalization and Source identity:** A shared URL-normalization module preserves hash routes (`#/…`, `#!…`, path/query hashes) as distinct Sources while stripping ordinary section fragments (`#section`, `#L42`, `#:~:text=…`, `#heading=…`, `#page=…`) so scrolling or deep-linking sections reopens the same Lesson. Multiple Lessons on the same Source are supported explicitly via "New Lesson on this Source" and listed by date in a switcher (newest opens by default).
- **Concurrency, atomicity, and corruption protection:** Every save acquires a cross-process `.lock` file with dead-PID/stale-age recovery, loads disk state under the lock, writes `lesson.json.bak` from the last valid file, writes new contents via temp file + `fsync` + atomic rename, and structurally merges concurrent edits from multiple Chrome windows. Corrupt `lesson.json` files auto-recover from a valid backup (preserving a timestamped `.corrupt` copy) or throw `LESSON_CORRUPT` loudly so the UI pauses asking rather than silently overwriting user data.
- **Immutable Turn routing and crash recovery:** Every Turn carries a UUID `turnId` and monotonic `attempt`. Synchronous submit locks guard new drafts and Follow-ups against double submission. The helper checkpoints active streaming text periodically (~1.2 s), flushes active Turns to `interrupted` on graceful shutdown, and reconciles orphaned `pending`/`streaming` Turns on load when no live backend process owns them.
- **Decision-rich Lesson/Doubt/Turn schema (adapted from the reliability prototype):**

```json
{
  "id": "2026-12-04-hash-tables-a1b2c3d4",
  "title": "Hash Tables",
  "topicId": "algorithms",
  "privacy": "private",
  "factCheckLevel": "Notice",
  "source": {
    "kind": "chat | article | pdf | gdoc | t3 | screenshot",
    "url": "https://...",
    "canonicalKey": "a1b2c3d4",
    "title": "...",
    "originLink": { "lessonId": "...", "doubtUid": "..." },
    "sectionsIndex": [{ "id": "s1", "title": "...", "summary": "...", "startChar": 0, "endChar": 12000 }]
  },
  "library": [
    { "handle": "@pic-1", "kind": "picture | file | folder | chat | lesson | connector", "title": "Picture 1", "path": "pictures/pic-1.png", "private": true }
  ],
  "snapshots": [{ "id": "snap-...", "file": "snapshots/snap-....txt", "capturedAt": "...", "bytes": 14200 }],
  "counter": 4,
  "doubts": [
    {
      "id": "d1",
      "uid": "uuid",
      "parent": null,
      "seq": 1,
      "kind": "normal | btw",
      "status": "active | held | deleted",
      "title": "Why power-of-two table size?",
      "snapshotId": "snap-...",
      "snapshotFile": "snapshots/snap-....txt",
      "anchor": {
        "kind": "sentence | selection | line | whole-answer | whole-source | picture",
        "quote": "...",
        "prefix": "...",
        "suffix": "...",
        "paragraph": "...",
        "after": "...",
        "picture": { "handle": "@pic-1", "selectorHint": "...", "relBox": { "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.3 }, "videoTime": null }
      },
      "turns": [
        {
          "id": "turn-uuid",
          "attempt": 1,
          "mode": "full | thread | btw",
          "factCheckLevel": "Notice",
          "q": "...",
          "a": "...",
          "takeaway": "...",
          "sources": [{ "title": "...", "url": "..." }],
          "flags": [{ "id": "flag-uuid", "claim": "...", "evidence": "...", "correctionHint": "...", "dismissed": false, "target": "source | tutor" }],
          "askedInChat": false,
          "st": "pending | streaming | done | stopped | interrupted | error",
          "traceFile": "traces/turn-uuid-a1.json"
        }
      ]
    }
  ],
  "dismissedFlags": [{ "quoteHash": "...", "dismissedAt": "..." }]
}
```

### Context Model, Prompt Assembly, and Caching Module

- **Modes and defaults:**
  - **Full context (default):** Source + append-only Doubt log + tail pointing at this thread and Anchor.
  - **Only this thread (Path):** Source + ancestor Doubts along this Path only + tail.
  - **Btw (`/btw`):** Standing Tutor rules + `preferences.md` + this question (and its own Follow-ups/children within the Btw subtree) only. Zero Source text, zero Doubt log, zero Lesson library reads unless explicitly promoted via Keep.
  - Mode selection inherits sensibly per thread/Follow-up, is always changeable before sending, and every Turn records and displays its mode (`Full`, `This thread`, `btw`).
- **Cache-first prompt order (most stable to most volatile):**
  1. System prompt: Tutor role, voice rules (third-person author naming, reuse passage terms), Fact-check evidence contract, Takeaway format instruction, safety/untrusted-content rules, and `~/DoubtStack/preferences.md`.
  2. Tool definitions (stable for the current Lesson tool configuration).
  3. Source block(s): whole saved Source snapshot for normal Sources; for huge Sources (>~50k tokens), the Haiku-generated contents page followed by the full text of the Anchor's section and its immediate neighbours, with instructions to search `source.txt` for other sections. Never edit the Source block to mark the Anchor.
  4. Append-only Doubt log: every non-deleted, non-Btw Doubt in creation order, **one content block per log entry**, containing label, thread/passage reference, question, answer, short sources list, and Takeaway—never raw tool outputs or thinking.
  5. **Single explicit cache bookmark:** Place exactly **one** caller `cache_control: { type: "ephemeral", ttl: "1h" }` marker at the end of the Doubt log (or at the end of the Source when the log is empty). Pro login reserves three internal Claude Code markers out of the API's four-marker ceiling; never send two or more caller markers. Respect the API's 20-block lookback window and implement an automatic-cache-only rebuild fallback if a cache-marker HTTP 400 occurs (restarting the process cleanly without historical markers).
  6. Tail block (always uncached, always last): focus pointer ("answering in thread 2 → 2.1 on this passage; use other Doubts only to stay consistent"), Anchor quote/paragraph/after (or inline picture block), active Fact-check level instructions, current thread repeated in full if collapsed by budget, and the student's question.
- **Doubt log token budget and batch collapse:** When the Doubt log exceeds the configurable token budget (default ~60–80k tokens), collapse the oldest half of full entries in one batch into compact `question + Takeaway` blocks. Collapsing in batches preserves identical prefixes across subsequent Doubts rather than invalidating the cache on every Turn.
- **Warm Follow-up synchronization:** When sending a Follow-up to an existing warm process, prepend a compact delta of any new Doubts created in the Lesson since that process's previous Turn (and trigger a fresh rebuild if deletions, batch collapses, or settings changes invalidated the prefix).
- **Deletion and Keep semantics:** Deleting a Doubt marks its subtree `deleted` (excluded from future Doubt logs, triggering at most one prefix rewrite from that point onward, while preserving sibling numbers). Closing a `/btw` via "Got it" or × deletes its subtree without touching the Doubt log (zero cache invalidation); clicking **Keep** promotes it to `normal`, appends it to the Doubt log, and switches subsequent Follow-ups to Full context.
- **Takeaway extraction:** The Tutor prompt instructs the model to end every answer with a structured Takeaway marker parsed by the helper/UI so it is stored cleanly on the Turn without a second inference call.

### Inline Card Surface, Anchoring, Placement, and Fallback Module

- **Card surface (Shadow DOM + Extension-owned Approvals):**
  - Inline questions, answers, nested Doubts, multi-Doubt tabs, and drafts render inside a Shadow DOM host inserted into the page.
  - Inline Shadow DOM content is explicitly treated as readable and changeable by host-page scripts; authoritative Lesson/Turn/draft state lives in extension/helper memory and disk, never hidden DOM payloads, and host DOM mutations must never overwrite saved answers or grant permissions.
  - **All real tool approval requests and Allow/Deny controls render strictly in extension-owned side panel UI**, bound to the pending `requestId` and `turnId` over extension runtime messaging. An inline card displays a compact banner/button directing the student to the panel and cannot grant approval itself.
- **Site scope:** Active on any site where Chrome permits extension access, with no Doubt Stack site allowlist or starter-site restriction.
- **CSS & Theme isolation:** Load card CSS via `CSSStyleSheet` (`adoptedStyleSheets`) to survive strict site CSPs. Enforce `:host` layout rules with `!important` and `display: flow-root !important` so cards do not slide underneath floated elements. Detect host page light/dark appearance from computed background luminance rather than relying solely on OS `prefers-color-scheme`.
- **Event containment & focus recovery:** Stop propagation of keyboard, input, composition, pointer, and click events at the Shadow DOM boundary so host sites (ChatGPT, claude.ai, etc.) never hijack typing. When a MutationObserver detects host-page removal of a mounted card, reinsert it promptly and restore the previously focused editor and caret offset.
- **Anchoring & highlight engine:**
  - Use `CSS.highlights` (shared with the isolated world) for non-invasive page marks without mutating host DOM text nodes; match visible text nodes first and ignore `<style>`/`<script>`/hidden copies.
  - Sentence segmentation protects common abbreviations (`e.g.`, `i.e.`, `Fig. 3`, decimals), anchors `<pre>` by single line regardless of short length, extracts TeX from KaTeX `annotation[encoding="application/x-tex"]`, and disables the short-block whole-capture rule whenever the target block is actively mutating (streaming AI answer).
  - Re-anchor marks on DOM mutation/virtualized row remount using quote + prefix/suffix fuzzy matching against the saved snapshot; avoid silently re-attaching an old Doubt to a regenerated answer whose surrounding context changed materially, showing it in the panel against its saved snapshot instead.
- **Site-aware placement rules:**
  - Standard blocks: immediately after the block; inside `<li>`, immediately before any nested `<ul>`/`<ol>`.
  - Plain-text `<br><br>` containers (e.g., Gmail plain text): split logical paragraphs at double `<br>` boundaries and insert inline at that break.
  - Tables: inside the cell under the paragraph for layout tables (HTML newsletters); as a full-width inserted `<tr>` beneath the clicked row for data tables/PR diffs, falling back to the side panel if the site redraws rows.
  - Code editors: detect `.monaco-editor`, `.cm-editor`, `.CodeMirror`, `.ace_editor` and route directly to the side panel (or an exterior card outside the editor).
- **Automatic side-panel fallback triggers:** Move a card seamlessly to the side panel (preserving draft, caret/text, and active Turn) when:
  1. The host page removes the card 5 times within 30 seconds;
  2. The card overflows or is clipped by a fixed-height container (virtualized row);
  3. Its anchored passage is not currently mounted in the DOM (unmounted virtualized row or regenerated answer);
  4. The surface is a canvas (e.g., raw canvas app) or detected code editor;
  5. The student enables the "Always use side panel" Setting.
- **Scroll stability and auto-fold:**
  - Wrap layout mutations above the viewport's reading line in scroll-position compensation using explicit instant scrolling (never letting host `scroll-behavior: smooth` lag behind streaming). During streaming, allow growth downward while the reader is inside the answer and only compensate once the card's bottom edge passes the viewport middle reading line. On bottom-pinned containers (e.g., T3 Code), scroll newly opened cards into view.
  - Auto-fold on scroll (Setting, on by default): track when a card's end mark has been visible; 350 ms after scroll settles, fold non-busy seen cards lying completely above the header. Manual "Got it" folds the card, scrolls its chip near the upper fifth of the viewport, and briefly highlights the next parent block.

### Fact-Checking, Watch Scanner, and Hand-Off Module

- **New-Lesson setup card:** When starting a new Lesson, display a non-blocking card (skippable immediately; never blocks typing/sending the first Doubt) combining:
  - Fact-check level picker (pre-filled with Settings default, shown when "Ask for a level on each new Lesson" is on—default on).
  - Topic picker (pre-filled via: existing Topic of earlier Lessons on the same site/Chat → else one quick Haiku match of Source title against existing Topic names → else "No Topic"; never invents a Topic; allows creating a new Topic inline).
- **Flag rendering and dismissal:** Render Flags as a distinct "Tutor disagrees" block (never "Correction") with quoted claim, verifiable evidence, and one-line Tutor assessment, plus a persistent passage mark and a Dismiss button that records the passage hash in `dismissedFlags` to block repeat Flags.
- **Watch two-stage orchestrator:**
  - Triggers when a Lesson's Fact-check level is `Watch`: on each newly finished Chat response (debounced completion detection), once on Lesson start for articles, on newly scrolled sections for long PDFs, and on finished Tutor answers.
  - Stage 1 (Claim Lister): lightweight model (Setting, default Haiku) extracts up to N checkable factual/numerical/API/complexity claims (Setting, default 12).
  - Stage 2 (Judge): stronger model (Setting, default one tier above Tutor—Opus for Sonnet/Opus Tutor, Sonnet for Haiku Tutor) evaluates only the extracted candidates against the full saved Source/answer and optional web search/sandbox evidence, strictly enforcing the checkable-evidence rule, ranking by materiality, suppressing already-flagged or dismissed duplicate claims across Source and Tutor text, and emitting at most M margin marks per response (Setting, default 3; zero if no material issue).
- **"Check this whole answer or page" action:** Creates a Doubt anchored to the whole answer or Source at any Fact-check level (including Off), bypassing Watch's 3-mark cap to return structured `Holds` / `Tutor disagrees` / `Couldn't check` verdicts and painting marks for every Flag.
- **Hand-off builders:**
  - **Send to chat** (AI-chat Sources only): composes formatted text into the Chat composer via site adapter (or copies with toast if composer unavailable) from a Flag, single Doubt, or ticked multi-Doubt digest with Takeaways; never clicks Send; marks included Doubts `askedInChat = true`; hidden on Flags targeting Tutor answers.
  - **Copy for a deep dive** (any Source): copies the Path context package to clipboard (with fallback copy mechanism); on AI-chat sites also offers opening a new Chat tab on the same site, passing a transient tab correlation token so the resulting Lesson records `originLink` back to the originating Doubt only when Doubt Stack opened the tab.

### Tools, Lesson Library, Privacy, and Bash Sandbox Module

- **Privacy classification:** A Lesson's `privacy` is `private` if its Source is private (AI Chat, Gmail/email, Google Doc, local PDF, T3 thread) or any private library item is attached (local files/folders, connectors, other Lessons). Public web pages and public GitHub repos alone remain `public`. Classification updates immediately when items are attached, never mid-Turn.
- **Tool gating policy:**
  - **WebSearch:** Always allowed without asking in all Lessons.
  - **WebFetch:** Allowed without asking in `public` Lessons and in `private` Lessons for URLs extracted from the student's question, Tutor WebSearch results, or captured Chat web-search citations. Any other URL in a `private` Lesson triggers a side-panel Allow/Deny approval prompt.
  - **Read-only connectors (Gmail, Drive, Calendar, Sheets, Claude Docs):** Off by default; toggleable per Lesson or question. Launch without `--strict-mcp-config` only when enabled, wait for `mcp_status` readiness, enforce an explicit **allowlist** of read-only MCP tool names (blocking all write/send/draft/delete/label tools), and route every call through side-panel Allow/Deny approval.
  - **GitHub read-only access:** Executed exclusively by the helper via fixed read-only `gh` commands on demand; the Tutor/sandbox never receives GitHub tokens or arbitrary `gh` CLI access.
  - **Read/Glob/Grep & Lesson library:** The Tutor receives a compact library index (handles, kinds, titles) and reads items on demand. Reading other saved Lessons is a Setting (on by default, same-Topic Lessons listed first); when off, only explicitly attached or `@`-referenced Lessons are readable. Attached local folders (and T3 project folders only after explicit user confirmation) are read-only—never use `--add-dir` or `additionalDirectories` (which grant writes); enforce explicit secret-file deny rules (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `.ssh`, `.aws`, `.config/gh`, `.git-credentials`, `.netrc`, `.npmrc`) inside every readable root.
  - **Subagents (`Agent` tool):** Off by default (Setting). When enabled, specify explicit child tool policies inheriting all secret denies, directory boundaries, and stdio approval routing; correlate nested trace entries via `parent_tool_use_id`, `tool_use_id`, and `agent_id`; track background child completion separately from the parent's initial `result` frame.
- **Bash sandbox (fail-closed bubblewrap policy, from the sandbox probes):**
  - Off by default (Setting). Runs without per-command prompting when reads are confirmed confined (falling back to per-command approval if confinement cannot be guaranteed), subject to per-command timeout and memory limits.
  - Launch the CLI with `cwd` set to `<lessonDir>/scratch/` so implicit cwd write permissions cannot touch saved Lesson files; add `denyWrite` on saved Lesson files as defense in depth (never `denyWrite` the entire Lesson directory, which blocks nested `scratch/`).
  - Create `<lessonDir>/scratch/tmp/` and a short private symlink alias (`/tmp/ds-<rand>/t -> <lessonDir>/scratch/tmp`, mode `0700`) passed as both parent `TMPDIR` and `CLAUDE_CODE_TMPDIR` (reopening read access to the short alias's parent dir) so Claude's Unix socket paths stay within length limits while resolving into `scratch/`. Clean up the alias on process exit and verify canonical paths to block outward symlinks.
  - Redirect runtime caches (`XDG_CACHE_HOME`, `GOCACHE`, `npm_config_cache`, `PIP_CACHE_DIR`) into `scratch/cache/`.
  - Launch with a strict environment variable allowlist (`PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `TERM`, `XDG_RUNTIME_DIR`, plus cache/temp/control vars)—never inheriting arbitrary tokens or credential-agent sockets.
  - **Decision-rich fail-closed sandbox settings shape (from the Bash sandbox probe):**

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "excludedCommands": [],
    "filesystem": {
      "denyRead": ["/", "**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/.ssh/**", "**/.aws/**", "**/.config/gh/**", "**/.git-credentials", "**/.netrc", "**/.npmrc"],
      "allowRead": ["<lessonDir>", "<shortTmpAliasParent>", "<attachedReadOnlyFolders...>", "/usr", "/bin", "/lib", "/lib64", "/etc/ssl", "/etc/resolv.conf", "/etc/nsswitch.conf", "/etc/hosts", "/etc/passwd", "/etc/group", "<pinnedNodeRoot>", "<explicitToolRuntimes...>"],
      "denyWrite": ["/tmp/claude-<uid>", "<lessonDir>/lesson.json", "<lessonDir>/lesson.json.bak", "<lessonDir>/source.txt"]
    },
    "network": {
      "strictAllowlist": true,
      "allowedDomains": [],
      "deniedDomains": [],
      "allowAllUnixSockets": false
    }
  }
}
```

  - **Package installs & Internet in Bash (both Settings, off by default):**
    - Package installs allow `pypi.org`, `files.pythonhosted.org`, and `registry.npmjs.org` into `scratch/`, prompting approval per install command.
    - Internet in Bash sets `strictAllowlist: false`, handling `control_request` events for `tool_name: "SandboxNetworkAccess"` (`input: { host }`). The helper retains **both allowed and denied** domain decisions per Lesson across all CLI processes, coalesces concurrent asks for the same domain, seeds new processes with prior decisions, adds a privacy warning on the panel approval card in `private` Lessons, and logs blocked network attempts into the "What I did" trace.
  - **AppArmor setup screen:** Checks whether `/usr/bin/bwrap` can create unprivileged user namespaces, inspects existing `/etc/apparmor.d` attachments to avoid conflicts, displays the exact scoped profile and root actions (`install -o root -g root -m 0644 ... /etc/apparmor.d/bwrap` and `apparmor_parser -r /etc/apparmor.d/bwrap`), and verifies sandbox startup afterwards.

### Source Extractors, PDF Viewer, Lesson Tab, and Revision Module

- **Saved copy cleanup:** Strip site citation UI chips (e.g., claude.ai chips) and extract HTML email layout tables as flowing paragraphs rather than monospace pipe-delimited data tables.
- **T3 Code extractor:** Read thread messages via `t3 thread show <threadId> --json` and defensively query T3's read-only SQLite `turn_items` table (falling back cleanly to CLI output if T3's internal schema changes) to save tool calls, diffs, and thinking into a searchable file in the Lesson folder.
- **claude.ai and ChatGPT explicit fetchers:** Triggered only by the student clicking "Load the full chat" or "Add another chat"; fetch full conversation JSON using the browser session's auth to capture unmounted turns, attachments, tool/connector outputs, and search citations (feeding citation URLs into the WebFetch auto-allow list).
- **PDF.js viewer:** Bundled extension viewer page for web and local PDFs (guiding the user to enable Chrome's "Allow access to file URLs" for local files), exposing PDF.js's text layer to the same sentence Anchor and inline/panel Doubt engine.
- **Google Docs integration:** By default, the extension service worker fetches the authenticated PDF export and opens it in the PDF.js viewer; an alternative mode fetches the HTML export sanitized through DOMPurify as a reflowing reader view. Both include a "Reload from Doc" action creating a fresh immutable snapshot without overwriting earlier Doubts' bound snapshots.
- **Gemini & AI Studio:** Scroll to top before snapshot capture to load older turns, plus full support for picture Anchors.
- **KaTeX streaming renderer:** Render Markdown (via pinned Marked + DOMPurify) and math (via pinned KaTeX) incrementally by freezing completed top-level tokens into stable DOM nodes and updating only the active tail token, preserving Anchor offsets across rendered formulas.
- **Lesson tab, Revision summaries, and Search:**
  - The Lesson tab renders any saved Lesson's Source snapshot with highlights, Flags, and inline Doubts, and is reused at narrow width for the side panel's Copy layout.
  - Revision summaries compile per Lesson or per Topic directly from saved Takeaways and Flags (zero model calls), with deep links back to each passage, an optional "Write me a summary" model action, and Markdown export via Chrome download API.
  - Full-text search indexes and searches Lesson titles, Sources, Doubts, answers, and Takeaways across `~/DoubtStack/` in the helper.

### Suggested Build Order

1. **Milestone 1 (Core v2 Foundation):** Live Shadow DOM inline cards + side-panel fallback + extension-owned tool approvals + full reliability bar (immutable `turnId`, locking/merging, backup/corrupt recovery, >1 MB chunking, hash-routed Sources, immutable snapshots, interrupted-Turn recovery).
2. **Milestone 2 (Context, Doubt Lifecycle & Visuals):** Full context + single-bookmark append-only Doubt log + Takeaways + token-budget collapse + `DISABLE_COMPACT=1` + "Only this thread" + `/btw` + Delete/Undo/stable numbering + multi-Doubt tabs + Held doubts tray + per-level colors + auto-fold on scroll + KaTeX streaming + `preferences.md`.
3. **Milestone 3 (Sources Beyond the Page):** Picture Anchors (snip box & element picker) + PDF.js viewer + Google Docs (PDF & HTML modes) + T3 Code extractor + "Load the full chat" / "Add another chat" + Gemini/AI Studio scroll capture + "New Lesson on this Source".
4. **Milestone 4 (Tools, Lesson Library & Sandbox):** Lesson library & `@` references + cross-Lesson reading + Privacy classification + WebFetch citation/question rules + fail-closed Bash sandbox + package installs & Internet-in-Bash domain approval memory + read-only connectors + helper `gh` GitHub reads + subagents + "What I did" trace + setup/AppArmor screen.
5. **Milestone 5 (Trust & Hand-Off):** Fact-check levels (Off/Notice/Check/Watch) + new-Lesson card + Flag UI & Dismiss + Watch two-stage scanner + "Check this whole answer or page" + Send to chat + Copy for a deep dive (with extension-opened tab back-link).
6. **Milestone 6 (Organisation & Revision):** Topics + Lesson tab + Copy panel layout + Revision summaries & Markdown export + keyboard navigation (`j`/`k`/Esc, jump list) + cross-Lesson search.

## Testing Decisions

### What Makes a Good Test

- Tests verify **external, user-observable behavior** only: what renders in Shadow DOM cards and the side panel, what is saved to `~/DoubtStack/`, what prompt blocks and tool policies are passed across process boundaries, whether approvals gate tool execution, and whether OS sandbox boundaries block forbidden reads/writes/network calls.
- Tests must **not** assert on internal helper function calls, private state shapes, or brittle CSS class names.
- All core reliability, UI, context-building, fact-checking, and approval flows must run **offline, fast, and deterministically** without a Claude Pro subscription, internet access, or the student's personal Chrome profile.

### Testing Seams

Keep the number of test seams minimal, preferring the highest existing seam in the codebase:

1. **Primary seam — the Tutor CLI subprocess boundary (one seam covering almost the entire system):**
   - Just as the first test version swaps `claudePath` to a deterministic fake `claude` CLI speaking the exact `stream-json` stdio protocol (`system/init`, `stream_event`, `assistant`, `user`, `control_request` for `can_use_tool` / `SandboxNetworkAccess`, `control_response`, `rate_limit_event`, `result`), v2 tests drive the **real** extension UI, **real** native messaging framing/chunking, **real** helper OS process, **real** Lesson store, **real** prompt/cache-block builder, and **real** Watch/approval orchestrators against an enhanced fake Tutor binary.
   - The fake Tutor binary supports deterministic test directives (streaming chunks, slow streaming, simulated crashes, Takeaway emission, `WebFetch`/connector/`SandboxNetworkAccess` approval requests, nested `parent_tool_use_id` subagent events, Watch Stage 1/Stage 2 JSON outputs, cache-marker 400 simulation, and echoing received content blocks/cache markers/system prompts for verification).
2. **Narrow boundary fixtures (only for external Source integrations outside the Tutor CLI):**
   - Local HTTP fixture servers for static articles, CSP/Trusted Types pages, virtualized/re-rendering SPA pages, nested `srcdoc` frames, code editors (Monaco/CodeMirror), plain-text & newsletter HTML emails, PR diff tables, KaTeX math, mock Google Docs export redirects, and mock claude.ai/ChatGPT conversation API payloads.
   - Fixture SQLite database and fake `t3` / `gh` executables injected via helper config for T3 Code and read-only GitHub extraction tests.
3. **Opt-in live host & sandbox verification suite (separate from offline CI):**
   - Runs the real pinned `claude` binary and AppArmor-profiled `bwrap` against temporary synthetic Lesson folders with planted canary secrets and obedience-prompt tests to verify that OS/CLI lockdown flags—not model politeness—enforce read confinement, scratch-only host writes, `failIfUnavailable`, and network blocking.

### Modules and Behaviors to Test

- **Lesson store & native messaging framing:** Atomic writes, cross-process locking, two-window structural merges (including colliding ID remaps and Turn attempt/state precedence), rolling backup recovery, loud `LESSON_CORRUPT` refusal, >1 MB bidirectional chunking under Chrome's 1 MB frame ceiling, hash-route vs section-fragment URL canonicalization, immutable per-Doubt snapshots, interrupted-Turn checkpointing/reconciliation, and Topic/search indexing.
- **Context builder & Tutor backend:** Prompt block ordering, single 1-hour `cache_control` placement (never >1 caller marker), 20-block lookback & HTTP 400 marker-error rebuild fallback, `DISABLE_COMPACT=1` launch env, append-only Doubt log + batch half-collapse at token budget, huge-Source contents-page + neighbour windowing, Follow-up warm process reuse vs eviction rebuild, Btw total exclusion & Keep promotion, Delete subtree + stable sibling numbering, and immutable `turnId`/`attempt` isolation under delayed saves and double submits.
- **Inline Shadow DOM cards, placement & fallback (real Chromium + unpacked extension):** Alt+click sentence/selection/link/code-line/KaTeX/streaming Anchors; Shadow DOM event containment against host composers; microtask reinsertion + caret/editor preservation; automatic panel fallback on 5 removals/30 s, clipped virtualized rows, missing/regenerated passages, canvas, and Monaco/CodeMirror editors; lossless draft/stream preservation across card↔panel moves and tab switches; nested `srcdoc` frames; `<br><br>` email and layout/data table placement; scroll stability and auto-fold; KaTeX streaming without Anchor drift.
- **Tools, privacy & approvals:** Extension-owned panel approval enforcement (forged host DOM clicks or `window.postMessage` cannot approve); public vs private Lesson classification; WebFetch auto-allow rules (question/search/Chat citations vs prompted unknown URLs in private Lessons); read-only connector allowlist & per-call approval; `SandboxNetworkAccess` per-Lesson allowed+denied domain memory & concurrent coalescing; subagent nested trace correlation; and the opt-in real-CLI Bash sandbox boundary suite.
- **Fact-checking, Watch, Hand-off & Revision:** Off/Notice/Check/Watch prompt rules and UI states; Flag rendering and Dismiss suppression; Watch two-stage extraction/judging cap & repeat deduplication; "Check this whole answer or page" uncapped verdict output; Send to chat draft formatting (never auto-sending) & Copy for a deep dive package/tab back-link; Takeaway-only Revision summaries & Markdown export; PDF.js viewer & Google Docs PDF/HTML load + Reload from Doc.

### Prior Art in the Codebase

- Offline Node test suite for Lesson store locking/merging, URL canonicalization, >1 MB chunk framing, and real helper OS process + fake Tutor CLI turn routing and crash recovery (established in the first test version's reliability tests).
- Offline Chromium browser tests driving the real extension side panel against a real helper OS process and fake Tutor CLI without a personal Chrome profile (established in the first test version's offline panel suite).
- Full unpacked-extension Playwright/Chrome E2E tests against local HTML fixture pages (static articles, virtualized re-rendering chat lists, CSP/Trusted Types, nested `srcdoc` frames, and scroll-stability regressions from the first test version and the card-surface prototype).
- Automated Bash sandbox probe assertions verifying fail-closed startup, root read deny + explicit allowlists, scratch-only host writes, package registries, and `SandboxNetworkAccess` approvals (35 checks from the sandbox probe suite).
- Playwright end-to-end user-flow tests covering anchoring, nested Doubts, folding, stable scroll, and export (v1's 57-check flow suite).

## Out of Scope

- **Anchoring between lines** (cross-paragraph spans or "up to here" markers).
- **Editing an already-sent Doubt** (Follow-ups and Delete + Undo cover corrections).
- **Forking a Lesson as its own feature** (covered by "Copy for a deep dive" and "New Lesson on this Source").
- **Removed Context modes:** `Path + index` and standalone `No context` as a mode (replaced by `Full context`, `Only this thread`, and `/btw` + Keep).
- **"One chain at a time" side-panel layout** (only `References` and `Copy` ship in v2).
- **Flashcards or quiz generation** from Doubts.
- **Additional model backends in v2:** Bring-your-own API key (BYOK), ChatGPT/Codex (`codex app-server`), GPT as Watch's checker, and Gemini (`agy`). The single Tutor backend dividing line is preserved so BYOK and Codex can be added later.
- **Gemini and AI Studio internal APIs** beyond scroll-to-top page text and pictures.
- **System-wide OS shortcut outside Chrome** (Wayland blocks global hotkeys/screenshots cleanly; pasting screenshots covers outside-Chrome content).
- **Tutor writing to the student's own code/document folders** (writes are restricted solely to `<lessonDir>/scratch/`).
- **Automatic Chat syncing or auto-sending** (hand-offs are always manually reviewed and sent by the student; replies are not auto-read back).
- **"Watch everything I browse"** outside an explicit Lesson.
- **Doubt Stack site allowlist or further inline-card isolation hardening:** Deferred by explicit user decision to prioritize working functionality on any Chrome-accessible site first, keeping authoritative state outside the page DOM and real tool approvals inside extension-owned panel UI.
- **Phone / mobile support:** The v1 claude.ai artifact stays live as-is for phone use; no v1 bug fixes are included.
- **Multi-user product, hosted backend, or shared login** (personal tool first).
- **Teach-skill-inspired features** (dropped).
- **Native Claude Code `/voice` dictation:** Explored independently in a separate optional prototype and not a prerequisite or requirement for v2.

## Further Notes

- **Accepted platform & policy risks:**
  - Anthropic's headless docs note `--bare` (which ignores subscription login) may become the default for `claude -p` in a future release; pinning the verified `claude` binary and keeping the single Tutor backend dividing line mitigates this.
  - Exact Claude Pro allowance weighting for cache reads vs fresh writes is unquantified (bounded trials support a real benefit, but API list-price ratios must not be presented as Pro quota percentages).
  - Internal APIs for "Load the full chat" on claude.ai and ChatGPT and T3 Code's SQLite `turn_items` schema are undocumented and may change; all are isolated behind explicit user actions or defensive fallbacks so core page-snapshot study never breaks.
  - Inline Shadow DOM cards are intentionally page-readable and page-mutable under the 4 Dec 2026 site-scope decision; users needing page-inaccessible display for sensitive content can toggle the side-panel-only Setting.
- **Next step:** Run `/to-tickets` against this spec to break it into buildable implementation tickets, starting with the first implementation milestone (live Shadow DOM cards, extension-owned panel approvals, panel fallback, and full Lesson/Turn reliability).
