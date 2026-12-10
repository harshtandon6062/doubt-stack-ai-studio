# 15: Hand-off — "Send to chat" and "Copy for a deep dive"

**What to build:** Give the student two manual, student-edited hand-off buttons—never auto-sending and never syncing automatically—to feed a Flag, Doubt, or multi-Doubt digest back into an AI Chat ("Send to chat") or start a Deep dive in any AI app ("Copy for a deep dive", plus opening a new Chat tab on AI-chat sites with a back-link when Doubt Stack opened the tab).

**Blocked by:** 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences; 13: Fact-check levels (Off, Notice, Check), Flag UI, and "Check this whole answer or page"

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] "Send to chat" appears on AI-chat Sources (and is hidden on non-chat Sources and on Flags targeting the Tutor's own answers) and drafts text into the Chat's composer—falling back to clipboard + toast if the composer is unavailable—without ever submitting automatically or reading replies back.
- [x] "Send to chat" formats three hand-off shapes accurately:
  - From a Flag: `"You said X, but [source] says Y. Which is right?"`
  - From a single Doubt: the anchored passage, the questions of ancestor Doubts above it, and the student's question.
  - From several ticked Doubts: each ticked question plus its saved one-line Takeaway, ending with `"No need to re-explain these."`
- [x] After drafting via "Send to chat", included Doubts display a persisted `"Asked in the chat"` indicator.
- [x] "Copy for a deep dive" works on any Source (articles, PDFs, Google Docs, Chats) and copies a self-contained context package carrying the Path up to the branch point (passage surroundings, ancestor Doubt chain, and focus topic) using a clipboard fallback where needed.
- [x] On AI-chat pages, "Copy for a deep dive" also offers "Open a new chat on this site"; when Doubt Stack opens that new tab, the resulting Deep dive Lesson records a clickable link back to its originating Doubt (and does not attempt fragile cross-tab guessing when the student pastes manually elsewhere).
- [x] Verified offline in Chromium against mock AI-chat composer and article fixture pages confirming exact draft formatting, zero auto-submission, `"Asked in the chat"` persistence, clipboard package contents, and Deep dive back-link creation on extension-opened tabs.

Implementation: `v2/extension/handoff.js`; offline coverage: `v2/test/handoff.test.mjs`. Live signed-in composer selectors and native clipboard behavior are verified with fakes; manual check pending.
