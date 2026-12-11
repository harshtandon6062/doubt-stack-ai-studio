# 09: T3 Code extractor, full Chat loaders, Gemini/AI Studio capture, and "New Lesson on this Source"

**What to build:** Capture complete context from AI Chat platforms whose rendered pages drop off-screen turns or tool outputs: direct T3 Code thread extraction, explicit "Load the full chat" and "Add another chat" buttons for claude.ai and ChatGPT, scroll-to-top capture for Gemini and AI Studio, and a "New Lesson on this Source" switcher so the student can start a fresh study pass without overwriting an existing Lesson.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] On T3 Code pages, the helper extracts full thread text via `t3 thread show <threadId> --json` and defensively queries T3's read-only SQLite `turn_items` table to write tool calls, commands, diffs, thinking, and attachment paths into a searchable file inside the Lesson folder—falling back cleanly to CLI text alone if T3's internal schema changes. (Verified with fakes; manual check pending.)
- [x] On claude.ai and ChatGPT pages, an explicit "Load the full chat" button (never run silently in the background) fetches the full conversation tree using the browser session's existing login, capturing unmounted turns, uploaded document text, tool/connector outputs, and Chat web-search citation URLs into the Lesson folder; an "Add another chat" button snapshots another Chat into `<lessonDir>/chats/` for the Lesson library. (Verified with fakes; manual check pending.)
- [x] On Gemini and Google AI Studio pages, capturing the Source scrolls to load earlier turns first before snapshotting page text plus pictures. (Verified with fakes; manual check pending.)
- [x] A "New Lesson on this Source" action creates a fresh Lesson on a Source that already has one while preserving all earlier Lessons; a compact date-ordered switcher lists the Source's Lessons, opens the newest by default, and never starts a duplicate Lesson automatically.
- [x] Captured Chat search-citation URLs are stored on the Lesson snapshot metadata so WebFetch privacy rules can recognize them.
- [x] Verified offline using a fixture SQLite DB + fake `t3` executable, local mock claude.ai/ChatGPT conversation API servers, a lazy-loading Gemini/AI Studio fixture page, and multi-Lesson switcher checks.

## Verification

- `node --test v2/test/chat-sources.test.mjs`: 7 passing checks using the real helper, fake `t3`, read-only fixture SQLite, authenticated local API servers and Chromium.
- `bash v2/test/run-offline.sh`: 112 passing, 0 failing after merging current `main` (including tickets 12, 14 and 15).
- Full Chat drafts and later Doubts bind to immutable full snapshots; a huge captured Chat exercises the existing section contents/window path.
- Topic/Fact-check setup and ticket 15 hand-off tests pass together; tickets 12 and 14 are merged from `main`.
- Manual checks pending: real T3 extraction with the configured executable/database, signed-in Claude/ChatGPT API compatibility and real Gemini/AI Studio timelines. No personal Chrome profile or thread contents were used in the offline fixtures.
