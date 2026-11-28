# Doubt Stack — handoff for Claude Code

A study reader for learning with Claude. The user reads an answer. When a sentence confuses them, they tap it and their doubt opens right under that paragraph. Doubts can nest inside doubts. A finished doubt folds away once the user scrolls past it. Topics and doubts are saved and can be exported as revision notes.

- **Live version:** https://claude.ai/artifact/MSL1eNKHKbZE65zuQfEEeM (a private claude.ai artifact owned by Harsh)
- **Owner:** Harsh, a CSE student who uses it for placement prep and other study
- **Status:** v1 works. The core flows are tested against a mock (57/57 passing). It has not had much use with the real Claude backend yet.

## Repo layout

```
src/doubt-stack.html    The whole app: markup, CSS and JS in one file (~1,000 lines)
tests/fake_claude.js    Mock of window.claude (sample, db, user, downloads, permissions)
tests/test_flows.py     Playwright end-to-end checks (57 of them)
tests/run.sh            Wraps the page, serves it on :8765 and runs the tests
```

Run the tests with `bash tests/run.sh`. You need python3, the `playwright` pip package with Chromium, and npm. On first run it downloads marked and DOMPurify into `tests/vendor/`.

## Hard constraints (the runtime is a claude.ai artifact, not a normal website)

1. **No `<!doctype>`, `<html>`, `<head>` or `<body>` in the source.** The publisher wraps the file in a skeleton. The file starts with `<title>`, then `<link>`/`<style>`, then markup and scripts. `tests/run.sh` adds a copy of the skeleton for local testing.
2. **CSP allowlist.** Scripts may load only from cdnjs.cloudflare.com, cdn.jsdelivr.net/npm, unpkg.com, cdn.tailwindcss.com and code.jquery.com, pinned to exact versions in UMD builds. Stylesheets may load only from fonts.googleapis.com. No fetch or XHR to anywhere else. Currently loaded: marked 12.0.2 and DOMPurify 3.1.6.
3. **Platform features come only through `await window.claude.use(name)`.** The call resolves `null` when a capability is unavailable, and the page must still work then. Declared capabilities are `sample`, `db`, `user` and `downloads`; `permissions` is built in. Type definitions ship with Anthropic's artifact-capabilities skill (contract 0.2.67). Ask for them if you are changing capability code.
   - `sample(input, opts)` calls Claude on the viewer's own plan. `input` is a string or `[{role, content}]` turns that must start and end on `user`. There is no system prompt, so instructions go in the first user turn. Options used: `onText({text})` (text is the *whole* answer so far), `signal`, `modelTier` (`quick`/`default`/`complex`) and `cache: false`. Errors reject with `{code, message, text?}`. Never retry from a loop.
   - `db` is a Firestore-like store. Even-length paths are documents and odd-length paths are collections. `data/users/<uid>/…` is private per viewer. Use one write at a time per document. A document may be at most 256 KiB.
   - `downloads.save({filename, data})`: plain `<a download>` links do not work in artifacts.
4. **The viewer frame blocks some browser features.** `alert`, `confirm` and `prompt` do nothing, and `window.print` is a no-op. Clipboard writes need a fallback. `localStorage` may throw, so the app uses it only for settings and wraps every access in try/catch.
5. **Theming and layout.** Every colour is a token on `:root`, with dark values in both `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and `:root[data-theme="dark"]`. Keep both in sync. The page must work at 390px width with no horizontal scroll.
6. **Publishing.** If this session has the `Artifact` tool, update the live page in place with `action: "publish"`, `url: <live URL above>`, `file_path: src/doubt-stack.html`, and leave `capabilities` out to keep them. The tool requires reading the artifact first. If this session lacks the tool, hand the finished file back to Harsh to publish from a Claude chat. Never republish without running the tests.

## Architecture (all inside the single IIFE in `<script>`)

### Data model

```js
session = { id, title, created, updated, rootId: 'root', nodes: { [id]: node } }
node = {
  id, parent,              // parent is null for the root (the main lesson)
  seq,                     // 1-based position among siblings; labels like "2.1" come from this chain
  anchor: { turn, block, start, end, quote },  // where in the PARENT's answer the doubt was asked
  turns: [{ q, a, st, err }],  // st: pending | streaming | done | truncated | stopped | error
  open,                    // UI only, not persisted (reloads open everything folded)
  kids,                    // derived by linkKids(), not persisted
}
```

The root node's `turns` are the main lesson's Q&A rounds. A doubt's `turns[0]` is the doubt, and later turns are follow-ups that continue the same doubt without nesting.

### Anchoring

- `AnswerView` renders streamed markdown. Finished markdown tokens are frozen into DOM and stop changing. Each `p, li, pre, h1–h6, .tablewrap` gets `data-blk="<nodeId>|<turn>|<blockIndex>"`. Only the token still being written is re-rendered.
- A tap calls `anchorAtPoint()`, which picks a span of text. In prose that is one sentence (via `Intl.Segmenter`), in `pre` it is one line, and headings, tables and short blocks are taken whole. A text selection becomes a `selection` anchor instead.
- `start`/`end` are character offsets into `blockText(blk)`. That function skips the app's own UI inside a block (`.slot`, `.fn`, `.draft`) and nested lists inside an `li`. If the offsets no longer match, `applyMarks` falls back to searching for `quote`.
- Doubts render into a `.slot` placed right after the block. For an `li`, the slot goes before any nested list.

### Folding

- `withStableScroll(fn)` measures an element at the reading line, runs the DOM change, then scrolls by the difference. **Wrap every layout change above the reader's position in it.** This is what keeps the page from jumping. `html, body { overflow-anchor: none }` is deliberate.
- Auto-fold: `trackSeen()` marks a card once its `.endmark` has been on screen. `foldPassed()` runs 350 ms after scrolling stops and folds any card that has been seen, is not busy, and lies entirely above the header.
- "Got it" folds a card, scrolls its chip to about 20% down the screen, and briefly highlights the next block of the parent text.

### Prompts (`MAIN_RULES`, `DOUBT_RULES`, `buildMainInput`, `buildDoubtInput`)

- **Main lesson:** the rules, then the topic, then the history. A follow-up gets a list of the questions asked so far, but not their answers, so the tutor can adapt.
- **Doubt:** the rules, the lesson (last 4 main turns, clipped), the *ancestor chain only* (sibling doubts are deliberately left out), the quoted passage, its paragraph, the text right after it, and the question. Doubts default to the `quick` tier and the lesson to `default`; both can be changed in Settings.

### Storage

- `data/users/<uid>/<sessionId>` holds meta: `{title, created, updated, doubts, v: 1}`.
- `data/users/<uid>/<sessionId>/nodes/<nodeId>` holds one node, as produced by `nodeDoc()`.
- Writes go through `queueWrite()`, which coalesces them per document, allows one in flight, and retries once on `unavailable`.
- Settings are kept in `localStorage` under `ds.settings`.

## Known gaps and backlog (ordered by likely value)

1. **Delete or edit a doubt.** There is no UI for this yet. Deleting has to remove the whole subtree, renumber labels, and remove the matching db documents.
2. **Ask Claude for the next paragraph only.** Answers are read in full. A "continue" or "go deeper on this section" action that adds to the root might help.
3. **Math rendering.** The prompts currently ban LaTeX. KaTeX from cdnjs would allow it, but it must work with streaming and with anchor offsets.
4. **Revision mode.** Turn saved doubts into a flashcard or quiz pass, since doubts mark the user's weak spots.
5. **Long topics.** Lesson context is clipped (14k characters for the current turn) and the total stays under the 256 KiB sample limit. Long sessions may need summarisation instead of clipping.
6. **Keyboard navigation** between doubts (j/k, Esc to fold the innermost), and better screen-reader announcements while answers stream.
7. **Re-anchoring after a retry.** If a main answer is regenerated, doubts on the old text fall back to quote search or an orphan slot. Consider locking retry once a turn has doubts (the "Try again" button is already hidden in that case).
8. **Search across saved topics.**

## Gotchas already fixed (don't reintroduce them)

- Short `pre` blocks were treated as one whole block instead of being anchored by line. `isPre` is now exempt from the length check.
- The toast covered tap targets. It has `pointer-events: none`.
- `invalid_argument` on db writes can mean the document is too large *or* the viewer cannot write. `pump()` tells the two apart and disables saving in the second case.
- The test helper clicks text using one rect per visual line. Bold text gives several rects per line.

## Working agreements

- **One branch.** Harsh keeps the whole project on `main`. Prototypes and test versions go in their own folders on `main`, not on `prototype/<name>` branches, even where a skill says otherwise.
- Keep it one self-contained HTML file unless there is a strong reason not to.
- Add or extend a check in `tests/test_flows.py` for every behaviour change, and extend `fake_claude.js` when you use a new capability method.
- Copy style: plain, active voice. Errors say what happened and what to do next.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature>/`. Wayfinder claims and resolutions are pushed straight to `main` with Harsh's standing permission. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
