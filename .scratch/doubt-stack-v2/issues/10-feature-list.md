# Which features are in v2?

Type: grilling
Status: open
Blocked by: 09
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
- context from beyond the page: full chat transcripts, uploaded files, connectors such as Gmail and Drive, T3 Code threads (see [Context beyond the page](14-context-beyond-the-page.md) for what's feasible)
- picking a picture as the anchor: an image, flowchart, chart or video frame, through an element picker or a snip box (same source)
- a "What I did" trace on each answer: what the tutor was given, its thinking, each tool call and what came back, and your Allow/Deny decisions (asked for by Harsh while testing [the first test version](12-first-test-version.md))
- "Ask in the original chat": send the quote, the doubt chain and the question to the chat itself, when only it has the context (from [Context beyond the page](14-context-beyond-the-page.md))

Graduate any fog on the map that this decision makes specifiable.
