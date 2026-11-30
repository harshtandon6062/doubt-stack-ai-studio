# Which features are in v2?

Type: grilling
Status: claimed
Blocked by: 09, 15
Map: [Doubt Stack v2](../map.md)

## Question

Given the platform, which of Harsh's ideas go into v2, and which wait?

Ideas so far:
- Topics (groups of Lessons)
- asking from anywhere, and side questions
- several doubts on one passage
- anchoring between lines
- forking a Lesson
- revision summaries
- short question titles
- jumping to checkpoints or the end
- web search
- preferences (a CLAUDE.md for the tutor)
- handling long Lessons
- reopening where you left off
- deleting or editing a doubt (v1 backlog)
- held doubts: anchor and write a doubt without sending it, then send, edit or drop it later (from [Context model inside a Lesson](06-context-model-in-a-lesson.md))
- the context-mode selector (Path, Path + index, Full context) and the mode tag on answers (same source)
- deep dives: a new thread from a point in a Lesson, carrying the Path (same source; overlaps with forking a Lesson)
- asking about content beyond Claude's answers (from [Which platform?](09-platform.md)): screenshot-box and paste capture for canvas apps like Google Docs, the extension's own PDF viewer for web and local PDFs, and a shortcut that works outside Chrome
- the tutor searching earlier Lessons in `~/DoubtStack/` (same source; the v1 FastAPI gap)
- "New Lesson on this Source": start a fresh Lesson on a Source that already has one (same source)
- context from beyond the page: full chat transcripts, uploaded files, connectors such as Gmail and Drive, T3 Code threads. [Context beyond the page](14-context-beyond-the-page.md) recommends the saved page snapshot for questions that use Source context, pictures, T3 threads read from T3, and Google Docs text through the export link. A "Load the full chat" button for claude.ai and ChatGPT, connectors, and GitHub are further options
- picking a picture as the anchor: an image, flowchart, chart or video frame, through an element picker or a snip box (same source)
- a "What I did" trace on each answer: what the tutor was given, its thinking, each tool call and what came back, and your Allow/Deny decisions (asked for by Harsh while testing [the first test version](12-first-test-version.md))
- handing context to the chat, one mechanism with three uses, always edited and sent by Harsh himself: "Ask in the original chat" (the quote, the doubt chain and the question, when only the chat has the context; from [Context beyond the page](14-context-beyond-the-page.md)), "Tell the chat" (a digest of chosen doubts and their takeaways), and "Copy for a deep dive", which copies the package to start a deep dive in any AI app, so it works on articles and PDFs too; Doubt Stack never hosts the deep dive itself (Harsh, 29 Nov) (from [What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md), which also decides how far this goes)
- the tutor flags a claim that looks wrong, only with evidence you can check, shown as "Tutor disagrees" rather than a correction (same source)
- the tutor reuses the passage's own terms, and talks about the chat rather than as its author (same source; the second part is from ticket 14's finding that it answered as ChatGPT)
- asking about a whole answer, not just one sentence. The test prompts included this case. Its priority in real study is still open (same source)
- tools the tutor can use when asked (Harsh, 29 Nov: keep every ability `claude -p` has, trim later): read-only connectors (Gmail, Drive, Calendar) behind an on/off switch per Lesson or question, each call shown with Allow/Deny, never the send, write or delete tools. Ticket 14 measured about 15k extra tokens a request with the 8 read tools loaded (cached after the first). While connectors are on, WebFetch also asks first, so a page or email can't make the tutor send your data out
- a folder as context: point a Lesson at a local folder or a cloned GitHub repo, and the tutor can read it with Read, Grep and Glob confined to that folder (no Bash, no GitHub connector), so a doubt on a chat or T3 thread about your code can check the actual file
- a Lesson tab: a full browser tab, a reader like v1, for reading saved Lessons during revision. Doubt Stack is not a chat app: Lessons and deep dives start in any AI app, tools and several sources included, with Doubt Stack on top (Harsh, 29 Nov; fits ticket 15's proposed role)
- running commands (Bash) to check a claim, for ticket 15's "code you can run" evidence: off by default, inside Claude Code's sandbox (persistent writes only in the Lesson's `scratch/`, no network) with `sandbox.failIfUnavailable` so it refuses to run unsandboxed, and each command shown with Allow/Deny. Checked on Harsh's laptop, 29 Nov: the pinned `claude` 2.1.332 has the sandbox, but Ubuntu's AppArmor stops bubblewrap from starting, and without `failIfUnavailable` commands silently run unsandboxed. Fixed 30 Nov in [ticket 20](20-bash-sandbox-setup.md): the scoped profile is installed; the sandbox, fail-closed behavior, confined reads, scratch writes/caches, registry limits and helper domain approvals are tested. The helper must apply the tested policy and retain both allowed and denied domains
- the side panel's three layouts for doubts that aren't on the page: References (default), Copy, and One chain at a time. Harsh wants all three as a Setting; whether all three ship in v2 is for this ticket (from [Where do doubts appear on other sites?](13-where-doubts-appear-on-other-sites.md))

Graduate any fog on the map that this decision makes specifiable.

## Comments

### Follow-up from the project review

- The 34 prompts in [ticket 14](14-context-beyond-the-page.md) were written to test the extension. Use those results to understand capture and context behavior. Decide which Source integrations to ship from study needs and implementation cost.
- In the v2 spec, spell out what each mode may include from the Source and earlier Turns, how it handles a partial capture or a long Lesson, and what changes when a Follow-up reuses a tutor process. Make the [No context decision](06-context-model-in-a-lesson.md) apply to both what is sent and what the tutor can read.
- Before a tutor can use private Source context, include approval for both WebSearch and WebFetch in the implementation criteria.
- For the first implementation milestone, verify that a doubt and a nested doubt reopen with their original passage and answers after switching tabs. See [Lesson reliability](17-lesson-reliability.md) and [inline-card implementation](18-inline-card-isolation-and-fallback.md).

### From the ticket 15 grilling, 30 Nov 2026

- **The hand-off item above is now two buttons.** "Send to chat" merges Ask in the original chat and Tell the chat, and drafts from a flag, one doubt, or several ticked doubts. "Copy for a deep dive" stays separate. See [ticket 15](15-job-next-to-the-main-chat.md).
- **Fact-check levels as a Setting:** Off, Notice (default), Check and Watch. They cover the tutor's own answers as well as the Source. The Setting holds a default level (Notice) plus an "Ask for a level on each new Lesson" toggle, on by default. This replaces the "tutor flags a claim" item above. Watch’s [test is resolved](19-watch-test.md); see the graded result below.
- **GPT as Watch's checker,** after the Codex backend from [ticket 16](16-other-subscriptions.md) lands. It's more independent when checking a chat that Claude wrote. Public pages only, because Codex's web search opens pages without asking, which breaks the approval rule for private Source context. Sol uses a large share of the Plus limit, while Luna uses only a few percent.
- **Sidebar order is open; Harsh hasn't chosen.** The test version shows the newest doubt first (`first-test-version/extension/panel.js:299`). v1 used page order.
  - Newest first: the doubt you just asked is at the top. But the panel runs backwards against the page, the labels and revision.
  - Page order: it matches the page, the labels and how the Path and the index count "earlier". But a doubt asked later about an earlier section lands mid-list, so the panel has to scroll to it.
  - In v2 most doubts sit in cards on the page, so this only matters for doubts in the panel.
- **For the spec, caching when a mode sends part of the Source:** a cache read lands only where an earlier request saved a breakpoint, at a boundary between blocks. A Source cut at each passage in one block therefore never reuses the cache. If the spec cuts at the passage, send the Source in fixed sections (by heading or about 2k tokens) up to the section holding the passage. If it sends the whole snapshot, this doesn't apply.


### Watch test result from ticket 19, 30 Nov 2026

Harsh graded all nine flags on the original 11 saved Lessons. Haiku → Sonnet produced 5 real catches and 3 trivial flags, with zero false flags; Haiku → Opus produced only 1 trivial flag. Sonnet meets ticket 19's starting bar. Its five useful flags cover four distinct issues, with one repeated across the page and a tutor answer. The cheaper split did better on this corpus; keep **opt-in Watch eligible for v2 with Haiku → Sonnet as the tested candidate**, rather than requiring Opus or dropping Watch for noise. This ticket still decides the release scope. [Full graded result, measurements and limits](../prototypes/watch-test/review.md).

For the spec: suppress repeat warnings and prioritize material mistakes. A strict evidence requirement alone still allowed three trivial Sonnet flags. The trial did not measure missed errors and does not prove future performance or that Sonnet is always the better checker. Off / Notice (default) / Check stay as settled in ticket 15. No Watch implementation was added by this experiment.

### Settled so far in the grilling, 30 Nov 2026 (ticket still open)

- **Shape of the answer (Q1):** a plain yes/no list: each idea is either in v2 or not. No release tiers. Build order inside v2 is left to the spec (and [ticket 18](18-inline-card-isolation-and-fallback.md) proceeds against the yes list).
- **Asking doubts (Q2):**
  - **In:** asking from anywhere (a sentence, a selection, a whole answer or the whole Source), side questions as a No-context doubt, several doubts on one passage (ticket 7's tabs in one slot plus "+ New doubt on this line"), held doubts with their tray, deleting (subtree, Undo, labels keep their numbers) and editing a doubt, short question titles, and reopening where you left off.
  - **Also in: `/btw`, kept alongside No context + Delete.** It's the same as a No-context doubt, except that its whole subtree is deleted automatically once it's closed. This partly reverses [ticket 6](06-context-model-in-a-lesson.md)'s "retire `/btw`": No context + Delete stays, and `/btw` is a shortcut on top of it. What counts as "closed" is Q3.
  - **Out:** anchoring between lines (a span across several lines, or "up to here"). A normal text selection covers most of it, and cross-paragraph selections are fiddly on other sites.
- **When a `/btw` is deleted (Q3):** only when Harsh closes it himself ("Got it" or ×). Folding it by scrolling, switching tabs or closing the browser leaves it alone. An Undo toast shows for about 10 s, the same as Delete. A **Keep** button turns it into an ordinary No-context doubt that stays. While it's open it is saved like any doubt (so a crash doesn't lose it), but it is never in another doubt's Index or Full context, and never in exports or revision. `GLOSSARY.md` gains **Btw**, and [ticket 6](06-context-model-in-a-lesson.md) has an amendment.
- **Context and hand-off (Q4):**
  - **In:** the context-mode selector (No context, Path, Path + index as the default, Full context) and the mode tag on every answer; Send to chat; Copy for a deep dive, plus "open a new chat on the same site" on AI-chat pages; "New Lesson on this Source", where the old Lesson is kept, a small switcher lists the Source's Lessons by date, the newest opens by default, and a second Lesson is never started automatically.
  - **A deep-dive Lesson links back to its doubt only when Copy for a deep dive opened the new tab itself.** That is the only case where the link is cheap and reliable. This settles the map's open deep-dive question.
  - **Out:** forking a Lesson as its own feature. Doubt Stack isn't a chat app, so Copy for a deep dive covers it.
- **Fact-checking (Q5):**
  - **In:** Off, Notice (default) and Check, with the Setting and the "Ask for a level on each new Lesson" toggle (ticket 15); Watch, opt-in per Lesson, with at most 2–3 margin marks per response, and ticket 19's fixes in the spec (suppress repeated warnings, show only material mistakes).
  - **Models are a Setting.** Harsh picks the Tutor's model and Watch's model. By default Watch's judge is one level above the Tutor: a Haiku Tutor gets a Sonnet judge (the split ticket 19 tested), and a Sonnet Tutor gets an Opus judge. Ticket 19's only Opus run flagged less and missed Sonnet's real catches, which is one reason to keep the choice open. Q6 settles the details.
  - **Out:** GPT as Watch's checker. It needs the Codex backend, which [ticket 16](16-other-subscriptions.md) put after v2, and it only works on public pages.
- **Fact-checking details (Q6):**
  - **"Check this whole answer or page" is in.** It's a button that makes a doubt anchored to the whole answer or page with "check this" filled in. The reply lists the claims that matter, each marked Holds, Tutor disagrees (with evidence) or Couldn't check. Flags also mark their passages. It works at any level, Off included, and it reports everything, unlike Watch.
  - **Watch's two models are both Settings:** the one that lists claims (default Haiku) and the judge (default one level above the Tutor). With Opus as the Tutor, the judge is Opus too.
  - **Watch's cap is a maximum, not a threshold:** one real problem gives one mark, and none gives no marks. Above the cap, only the most material are shown. The cap exists because Watch runs unasked on every response: a page full of marks gets ignored, including the one that matters, and ticket 19 showed the evidence rule alone still let 3 of 8 trivial flags through, so the judge has to rank. "Check this whole answer or page" has no cap.
  - **Both numbers are Settings (Q7):** the marks per response (default 3) and the claims the lister may hand the judge (default 12, as in ticket 19).
  - **Why Watch has two steps (Q7; tickets 15 and 19 adopted it without writing this down):**
    1. *Cost.* Most sentences are explanation, not checkable claims. The cheap lister cuts a response to about 12 candidates (numbers, API names, complexities), and the judge spends its effort and web searches only on those. The saving is smaller than it sounds: in ticket 19 the judge still read the whole text (about 250k input tokens against Haiku's 58k), so what's saved is mostly the judge's searching and checking.
    2. *Opposite jobs.* The lister should be generous (miss nothing) and the judge strict (flag only with evidence). One prompt asking for both pulls both ways and tends to nitpick or skim.
    3. *Focus.* A judge with a short list checks each item properly; one told to "find anything wrong" skims.
    - *Cost of the split:* a claim the lister misses never reaches the judge. Ticket 19 capped the list at 12 and didn't measure misses. Making the lister's model and its claim count Settings is the remedy: raise them when you want fewer misses and accept the cost.
- **Tools (Q7, in progress):**
  - **In, from the Q7 table (Harsh: "yes aside from these questions"):** web search and WebFetch; read-only connectors (Gmail, Drive, Calendar) off by default, with a switch per Lesson or question, Allow/Deny on each call, and never the send, write or delete tools; a folder as context (now an item in the Lesson library, Q8); running commands (Bash), sandboxed and off by default; the "What I did" trace on each answer.
  - **Subagents (the Agent tool) are in**, as a Setting, off by default. The reason is speed: long jobs like verification ("Check this whole answer or page", Watch's judging) and chains of tool calls run in parallel instead of one after another. The cost is a bigger share of the Pro limit. Subagent tool calls show nested in the "What I did" trace. Whether `--restricted` and the deny rules hold inside a subagent is checked in [ticket 21](21-context-plumbing-checks.md).
  - **The sandbox setup is its own task:** [ticket 20](20-bash-sandbox-setup.md) (AppArmor profile for bubblewrap, plus checking reads, writes and network). Resolved 30 Nov: [setup and tested policy](../probes/bash-sandbox/README.md), including runtime temp redirection and the helper's domain-decision cache. It doesn't block anything on the map.
  - **WebFetch without asking:** for a URL from Harsh's own question, the Tutor's search results or the Chat's citations (the rule claude.ai's own web fetch uses: those are real indexed pages, so they can't carry data built into them). Any other URL, including one planted in the Source, asks in a private Lesson and opens freely in a public one (Q8).
  - **The Tutor never writes to Harsh's folders.** It explains a fix and Harsh, the Chat or Claude Code makes it. It writes freely, without asking, in the Lesson's `scratch/` subfolder only, never in the Lesson's saved files. Writes show in the "What I did" trace.
  - **GitHub through the helper:** the helper runs fixed read-only `gh` commands itself and the Tutor only asks for "file X from repo Y". The sandbox never gets Harsh's token.
  - **"Internet in Bash" is in**, as a Setting that's off by default. It needs reads confined to what the Tutor may read ([ticket 20](20-bash-sandbox-setup.md) checks this). Each new domain asks once; in a private Lesson the prompt warns that the Lesson has private items (Q8). Blocked network calls show in the "What I did" trace, for example "Network blocked: `curl api.example.com` (domain not approved)".
  - **Links the Chat cited from its own web search** open without asking, like the Tutor's own search results (the claude.ai and ChatGPT APIs carry those tool results, per [ticket 14](14-context-beyond-the-page.md)). Any other link in a Source still asks.
  - **Bash runs without asking when reads are confined** to what the Tutor may read (ticket 20 checks this), with a time and memory limit for runaway commands. Each command still shows in the "What I did" trace. If reads can't be confined, each command asks. Package installs from PyPI and npm always ask, since they open the network and run the package's code.
  - **`scratch/`** is a subfolder of the Lesson folder (`~/DoubtStack/<lesson>/scratch/`): the Tutor's workbench for scripts it writes to test a claim, their output, installed packages and tool caches. It's the only place the Tutor writes, so a bad command can't damage the Lesson's saved files. It's disposable and not part of revision.
  - **Lesson library and `@` references (proposed by Harsh; details in progress).** Each Lesson lists what the Tutor can reach (attached files and folders, captured pictures, other Lessons, other chats, connectors). The Tutor gets a short index and reads an item only when a doubt needs it. Typing `@` in the text box points it at an item. The `@` picker shows numbers and auto titles, **no thumbnails**.
- **Library details, privacy and other Lessons (Q8):**
  - **What's copied into the Lesson folder:** pictures (`<lesson>/pictures/`), single attached files as a snapshot (`<lesson>/files/`; very large files are linked instead), and other chats fetched once as a snapshot (`<lesson>/chats/`). Not copied: folders and repos (path in `lesson.json`, read live), other Lessons (read in place), connector items (read on demand and listed in the trace, so mail isn't written to disk).
  - **What the Tutor reads:** this Lesson's folder; folders Harsh attached (a T3 Source's project folder only after he confirms); other Lessons (see below); connectors only through their read tools. Never the rest of the home folder, and never secrets even inside attached folders (`.env`, keys, `.ssh`…). **What it writes:** only this Lesson's `scratch/`; `lesson.json` is written by the helper alone. Bash gets the same read set and writes only to `scratch/`.
  - **Picture titles:** the Tutor writes a picture's title while answering the first doubt that uses it (no extra call), and Harsh can rename it. The number (`@pic-4`) is the real handle. A picture no doubt has used yet shows as "Picture 4".
  - **Private and public Lessons.** A Lesson is private when its Source is private (Harsh's own chat, email, a Google Doc, a local PDF) or when a private item is attached (local files and folders, connectors, other Lessons). Public items (a public page or repo) don't count. The trigger is attaching, not reading, so behaviour doesn't change mid-doubt. Being private changes only two things: WebFetch asks for URLs outside the question, search results and Chat citations, and Internet in Bash's domain prompts carry a warning.
  - **Searches never ask, in any Lesson.** A query goes to the search provider, not to an attacker, so a planted "search for <your data>" leaks nothing to them. This overrides the project review comment above that asked for WebSearch approval with private context. The real exfiltration routes are a fetched URL and Bash's network, and both are covered.
  - **Reading other Lessons is a Setting, on by default.** The Tutor sees a list of all Lessons and reads any of them read-only when a doubt needs it, each read shown in the trace. Off, it reads only Lessons Harsh `@`s or attaches. This fixes v1's FastAPI case and covers the "Tutor searches earlier Lessons" idea.
  - **[Ticket 20](20-bash-sandbox-setup.md) stays one ticket, `ready-for-agent`:** the agent prepares the AppArmor profile, asks Harsh for his `sudo` password once, then runs the checks.
- **Context beyond the page (Q9):**
  - **In:** T3 Code threads read from T3 (full text, tool output as a file the Tutor can search); "Load the full chat" and "add another chat" for claude.ai and ChatGPT, as buttons only (undocumented internal APIs: may break, grey under the terms); read-only Google Sheets, Claude Docs and T3 thread reading as library items; Doubt Stack's own PDF viewer for web and local PDFs, built on PDF.js (Mozilla's open-source viewer, Apache 2.0), whose text layer takes anchors.
  - **Out:** Gemini and AI Studio beyond page text and pictures (no per-chat API; Doubt Stack scrolls to the top first so older turns load); a shortcut outside Chrome to snip any app (Wayland blocks global screenshots and hotkeys without permission dialogs; pasting a screenshot covers most of it).
- **Pictures, Google Docs and huge Sources (Q10):**
  - **Pictures as anchors are in:** a snip box over any region of the page (pixels of the visible tab, not outside Chrome) and an element picker for images, charts and videos. A region is saved as the element it sits on plus the box's offset and size relative to it, with nearby text (and the timestamp for a video). On reopen the box is redrawn there and the card opens under that element; if the element can't be found, the doubt moves to the side panel with its picture. Less precise than text: a reflow can shift the box a little.
  - **Google Docs opens as a PDF export in the PDF.js viewer** by default (exact look, a real text layer for sentence anchors, no extra viewer to build). An HTML-export reader copy, cleaned with DOMPurify, is the reflowing alternative. Both are copies: "Reload from Doc" picks up later edits. Comments aren't included.
  - **Huge Sources get cut:** above a size limit (about 50k tokens; for example a 300-page PDF, or a T3 thread with its tool output at about 450k), the Tutor gets the table of contents plus the chapter around the anchor, and searches the rest of `source.txt` when it needs to. This partly settles the map's "Long Lessons" fog.
  - **Still open:** the caching design for what's sent (Q11).
- **[Ticket 20](20-bash-sandbox-setup.md) is resolved (30 Nov, another session):** reads can be confined, so Bash runs without asking as agreed in Q7. Points for the spec: the helper must remember domain approvals and denials itself and carry them across the Lesson's processes for "asks once"; `--add-dir` grants writes, so library folders need another read path; secrets inside attached folders still need explicit denies; inherited environment variables must be cleaned.
- **Default Tutor is Sonnet 5.5 (Q12).** With the "one level up" rule from Q5, Watch's judge defaults to Opus 5.5 and its claim lister stays Haiku 5.5; all three remain Settings. Note for the context design: Sonnet 5.5 is $2 / $10 per million tokens (cache read $0.10, 1-hour cache write $4), 20 times Haiku 5.5's input price; Opus 5.5 is $4 / $20 (cache read $0.20). All three have a 1M-token window. Haiku 5.5's price rises above 100k-token prompts ($0.50 / $2.50).
