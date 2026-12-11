# Doubt Stack v2

Live Shadow DOM inline Doubt cards on any website, automatic side-panel fallback, and extension-owned tool approvals.

## Structure

- `helper/` — Local native-messaging host (`com.doubtstack.helper`), Lesson store (`~/DoubtStack/`), and isolated Tutor backend (`tutor-backend.mjs`).
- `extension/` — Chrome MV3 extension (`manifest.json`, `coordinator.js`, `background.js`, `sentence.js`, `surface.js`, `shadow-card.js`, `content.js`, `panel.html/css/js`).
- `test/` — Offline reliability tests (`reliability.test.mjs`), headless browser UI/fallback/approval tests (`ui-offline.test.mjs`), fixture pages (`pages/`), and real unpacked-extension Chrome E2E (`e2e-chrome.mjs` / `run-e2e.sh`).

## Running offline tests (no Chrome or Claude login required)

```bash
bash v2/test/run-offline.sh
```

## Running unpacked-extension Chrome E2E locally

With the offline fake Tutor (no Claude API cost):

```bash
bash v2/test/run-e2e.sh
```

With real Claude Code CLI:

```bash
bash v2/test/run-e2e.sh --real-claude
```

## Manual local installation

1. Install the native helper:
   ```bash
   bash v2/helper/install.sh
   ```
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select `v2/extension/`.
3. Open any article, docs page, or AI chat and **Alt+click** any sentence (or select text and press `Alt+Shift+D`).

## PDFs and Google Docs

Open the extension on a Google Doc to read its authenticated PDF export in the
bundled PDF.js viewer. For web or local PDFs, choose **Open PDF / Google Doc reader**
in the side panel. The reader also accepts extensionless PDF URLs. For local PDFs,
Chrome → Extensions → Doubt Stack → Details → **Allow access to file URLs** must be
enabled; the reader explains this inline when access is off.

The viewer supports Alt+click sentence Anchors, selected-text Anchors with
Alt+Shift+D, highlights, inline Doubts and side-panel placement. PDF cards sit below
their page so the PDF layout stays intact. Google Docs also offers **HTML reader**
(a DOMPurify-cleaned, reflowing text copy) and **Reload from Doc** in both modes.
Ordinary reopen reads the saved copy; Reload fetches a new copy. PDF/cleaned HTML
files and their extracted text are saved together under the Lesson's `snapshots/`;
earlier Doubts retain their original snapshot binding.

PDF.js is pinned to **5.4.624**, Apache 2.0. Its worker, fonts, CMaps, ICC profile and
WASM decoders are bundled locally. See `extension/vendor/pdfjs/README.md` for
provenance and checksum. No CDN is needed to render a saved PDF.

Offline fixtures and redirect tests run in `run-offline.sh`. Run the focused real
Chrome checks (isolated native host, fake Tutor, real file-permission toggle):

```bash
node v2/test/e2e-pdf-gdocs.mjs
```

For optional live authenticated exports, use a **closed, dedicated signed-in test
profile**; the suite installs its temporary native host there. It never edits the Doc.

```bash
DS_PDF_CHROME_PROFILE=/path/to/test-profile \
DS_PDF_LIVE_DOC=https://docs.google.com/document/d/DOC_ID/edit \
node v2/test/e2e-pdf-gdocs.mjs
```

The live check verifies the PDF redirect to Google's export host, PDF.js rendering,
and the HTML export. It does not print or check in the Doc's contents or export URLs.

Tutor answers share an incremental Markdown + KaTeX 0.16.11 renderer in the inline
card, side panel and PDF reader. KaTeX, its styles and fonts are bundled locally.
See [the rendering interfaces](extension/RENDERING.md) before adding answer, Flag
or saved-reader views; those interfaces also define canonical TeX Anchor offsets.

Sources above 50,000 estimated tokens use a saved section contents page and the
Anchor's section plus its immediate neighbours. The helper generates one-line
summaries once with an isolated, tools-free Haiku call, then reuses them for that
snapshot across restarts. The full immutable snapshot stays available to the Tutor
for reading/searching. Nested Doubts use their root Source Anchor's window;
whole-Source, picture and unmatched Anchors start with the first window. If summary
generation fails, a labelled contents fallback is saved and reused. Interrupted
jobs resume on the next Doubt. Normal-sized Sources send their full saved text.

## Topics and saved Lesson search

The new-Lesson card offers a Topic without delaying the first Doubt. Earlier
Lessons on the same Source/site take priority; otherwise one isolated Haiku call
matches the Source title to an existing Topic. You can skip, choose No Topic, or
create a Topic in the panel. New Lessons on the same Source inherit the current
Topic. Topics are saved in `~/DoubtStack/topics.json`; rename, reorder, delete,
move and unassign controls are in the panel.

Search under **Saved Lessons** searches the full local archive, including saved
Source copies, questions, answers and Takeaways. Filter by Topic or No Topic.
A match opens its exact saved Lesson and focuses the matching Doubt/Turn, even
when the original Source is offline. Recent Lessons open the same saved view.
Search is separate from the Setting that permits Tutor cross-Lesson reading.

Integration hooks: `panel.newLessonOnSource` accepts `tabId` and `fromLessonId`.
Ticket 15 can call the extension-owned `panel.prepareLessonFromOrigin` with
`tabId` and its correlated `originLink: {lessonId, doubtUid}` before first ask;
this inherits the Topic and preserves the backlink without inferring an origin
from pasted text. Ticket 13's Fact-check field belongs beside `data-setup-field="topic"`
in `#lesson-setup-fields` (panel) / `data-lesson-setup` (inline), on the same card.
The helper's `topics.suggest` accepts `source`, optional `inheritFromLessonId`, or
`source.originLink`. Assignments use `topics.assign` and helper-issued `topicRev`;
checkpoint saves cannot overwrite a later assignment or explicit clearing.

## Reading controls

Cards use gold, green, pink and blue rails, label chips and depth dots for nested
Doubts. Plain-text email paragraph breaks and newsletter cells keep cards beside
the passage; data tables and diff tables use a full-width row. Redrawn table rows
move their live draft/Follow-up to the side panel. Saved Source text omits site
citation chips and reads layout tables as flowing paragraphs.

**Auto-fold on scroll** is on by default. Finished ordinary Doubts fold only after
their end mark has been visible and they pass above the reading area; busy cards,
unsent text and Btw stay open. **Got it** returns the folded chip to the reading
area and highlights the next parent block. Scroll compensation uses instant
scrolling even on smooth-scrolling hosts, including nested timeline scrollers.

The panel follows page order and reading position. Scrolling the panel pauses
following; **Follow page** resumes it. Settings also offer **Newest first** and
**Clear page selection when typing in the side panel** (on by default). Use the
jump list or `j` / `k` to visit Doubts, `Esc` to cancel a draft or fold the deepest
open Doubt, and **End of Source** to return to the Source's end. Text fields keep
normal typing and navigation keys.

These controls are exercised in real offline Chromium with email, newsletter,
diff, smooth-scroll, bottom-pinned timeline and four-level nesting fixtures:
`node --test v2/test/site-reading.test.mjs`.

## Fact-check

Fact-check Settings default to **Notice**, with a per-new-Lesson level prompt on.
The level picker shares the Topic setup card and never gates the first Doubt.
The panel's Lesson row can change the saved level later. **Off** explains only;
**Notice** flags problems noticed while answering; **Check** asks for an explicit
passage verdict. **Check this whole page/answer** audits all material claims at
any level, with no three-Flag cap. Flags use the shared Markdown/math renderer's
logical-text anchors and CSS highlights; Dismiss persists across reloads.

For reader/revision/Watch consumers, verdicts live on each saved
`lesson.doubts[].turns[].factChecks` array. Each item is
`{ quote, quoteHash, target, verdict, evidence?, right }`, where `verdict` is
`Holds`, `Tutor disagrees`, or `Couldn't check`. `target: {}` means Source text;
`target: { doubtId, turnId }` binds Tutor text to its immutable earlier Turn.
`evidence` is `{ kind: 'source', quote, url }`,
`{ kind: 'contradiction', quotes: [first, second] }`, or
`{ kind: 'calculation', code }`. The helper validates saved claim membership,
evidence shape and the Tutor's full-Source-read attestation; citation truth and
calculation correctness remain reviewable Tutor judgments. Invalid evidence
becomes `Couldn't check`, never a marked Flag. `lesson.dismissedFlags` contains
`{ quoteHash, quote, target, dismissedAt }`; consumers must suppress matching
Flags and exclude deleted/Btw subtrees. The hash includes target Turn identity
and whitespace-normalized quote. Whole audits set `doubt.checkWhole: true` and
use `whole-source` / `whole-answer` Anchors. No auxiliary model call is made.


## Watch

**Watch** is an opt-in Fact-check level on the existing Lesson picker. It checks
articles once at Lesson start, completed AI Chat responses after a 2.8-second
settle period (host streaming/Stop controls defer scanning), newly visited sections
of long PDFs, and finished Tutor answers. It never starts from passive browsing
without a saved Lesson. PDF boundaries reuse the huge-Source section index;
saved-text offsets distinguish repeated passages on different pages.

Settings offer the claim-lister model (Haiku), judge model (automatic: Sonnet for
a Haiku Tutor, Opus otherwise), claims per scan (12), and marks per response (3).
Both stages use isolated, tools-free `runAuxiliary` calls. The judge receives the
full saved Source and full target answer, and may flag only extracted candidates
with checkable evidence and high/medium materiality. Uncertainty and trivial nits
produce no marks. Fenced JSON is accepted; malformed responses finish quietly
with an error record and no marks. Citation truth and calculation correctness
remain reviewable model judgments, as with other Fact-check Flags.

Watch results are helper-owned `lesson.watchScans[]` records:
`{id, kind, target, snapshotId?, sectionId?, status, factChecks}`. `factChecks` uses
ticket 13's claim contract above; Source targets are `{}`, Tutor targets identify
the immutable Doubt/Turn. These scans create no Doubts, Turns or log entries.
Locked reservations deduplicate scans across helper processes; crashed pending
jobs can resume. Saves preserve the helper's records and dismissals. Readers can
use `DSFactCheck.activeFlags(lesson)` to combine normal and Watch Flags while
excluding deleted/Btw subtrees and dismissals. Duplicate passage warnings are
suppressed across Source and Tutor targets, including dismissed passages.

`DSFactCheck.paint(root, lesson, {source, onDismiss})` paints canonical logical-text
highlights and clickable Watch margin marks. A mark opens the shared evidence
Flag with Dismiss; Tutor-target Flags have no Send to chat action. Fixed overlays
leave passage nodes and layout intact and use the reading stability helper for
opening the Flag. Offline coverage: `node --test v2/test/watch.test.mjs`.

## Manual Chat hand-offs

Doubt cards offer **Copy for a deep dive** on every Source. On supported AI-chat
sites they also offer **Send to chat**, Source-Flag challenges, and a digest of
checked Doubts with their saved Takeaways. Each action opens an editable preview.
Drafting appends to the existing Chat composer; it never presses Send, synthesizes
Enter, or reads Chat replies. Missing composers use clipboard copy with an inline
status; denied clipboard APIs fall back to a copy command or selected manual text.
Successful chat drafts/copies persist `doubt.askedInChat` across stale saves.

Deep dive packages carry Source identity, passage surroundings and the ancestor
Path up to the bound Turn. After copying, AI-chat Sources offer **Open a new chat
on this site**. Only extension-opened tabs receive a correlation token, saved in
Chrome session storage until the new Lesson is created or the tab leaves that
site/closes. The Lesson inherits the parent's Topic through the shared setup hook
and saves `source.originLink: { lessonId, doubtUid }`. Its backlink opens the exact
saved originating Doubt, even offline. Pasting into an independently opened tab
never creates an inferred origin.

`extension/handoff.js` owns formatting, composer adapters, clipboard UI and the
correlation service. Supported composer adapters cover ChatGPT, Claude, Gemini,
Copilot and Perplexity; layout changes safely fall back to copy. The focused
`test/handoff.test.mjs` suite uses Chromium fixtures and the real helper/store.
## Saved Lesson reader and revision

Choose **Open Lesson tab** in the panel or a saved search result to study the
immutable saved Source, its highlights, nested Doubts and active Flags. Alt+click
or select text and press Alt+Shift+D to ask in that exact Lesson, even when the
original Source is unavailable. Saved Source copies have a selector when a Lesson
has several snapshots. Follow-ups and folding work in the saved reader too.
Tutor answers use the shared incremental Markdown/math renderer; Flag evidence
uses the shared Fact-check view and respects persisted dismissals.

In Settings, **Panel layout** offers **References** (default) and **Copy**. Copy
mounts the same saved reader at panel width, with Doubts under their paragraphs.
The panel retains its existing approval UI.

**Revision summary** reads saved questions, Takeaways and active Flags immediately,
without a model call. **Topic revision** includes all Lessons assigned to that
Topic; it is also available beside each Topic under Manage Topics. Passage links
open the exact Lesson, Source snapshot and parent Turn or Flag. **Write me a
summary** runs one optional, tools-free auxiliary Haiku call on the revision
material, without creating Lesson Turns or changing the Doubt log.

**Export Markdown** uses Chrome's downloads API for a Lesson or Topic `.md` file,
including a written summary if one was requested in that view. The export projects
saved revision fields only; it does not walk Lesson folders or include answers,
traces, scratch files, held/deleted Doubts, unkept Btw Doubts, or their children.
Links in downloaded Markdown keep the installed extension's reader URL.

The focused offline suite is `node --test v2/test/lesson-reader-revision.test.mjs`.
It exercises the real helper and Chromium with the fake Tutor and Chrome API
boundary adapters, including download contents and trusted capture gestures.

## Bash sandbox and setup

Settings offers **Sandboxed Bash**, **Package installs (PyPI / npm)** and
**Internet in Bash**, all off by default. Setup / diagnostics checks the pinned
CLI, selection shortcut, `/usr/bin/bwrap` user namespaces and direct AppArmor
attachments. It displays the exact scoped profile, manual root commands and
rollback; the helper never installs profiles or changes host settings. Inspect
existing attachments (including included profiles) before installing another.
Re-run diagnostics after setup or a CLI/host upgrade.

Bash starts fail-closed in the Lesson's `scratch/`, with private temp aliases,
explicit runtime/read roots, credential-free environment variables and scratch
caches. Commands have a 120-second wall timeout; each approved Bash command runs
through `prlimit` with a 16-GiB address-space ceiling and 120 CPU seconds,
inherited by its descendants. Package access
opens only PyPI/npm registries and requires panel approval for **every Bash
command**, including commands that invoke an install indirectly. Runtime cache
and package files count as scratch writes in What I did. Read/Glob/Grep keep the
helper's separate read-only policy. Btw does not enable Bash.

Internet decisions, both Allow and Deny, are saved in each Lesson's
`sandbox-domains.json`, shared across warm processes and helper restarts. Private
Lessons warn before approving a new domain. Approving a domain permits Bash to
send content there for the rest of that Lesson. The sandbox blocks other host
reads and persistent writes; changes made concurrently by other host programs
are outside the canonical-path startup checks.

Offline checks use injected host diagnostics and the fake Tutor. To opt into
real pinned-Claude/bwrap verification with disposable canary fixtures, after
reviewing setup and completing Claude login:

```bash
DOUBTSTACK_LIVE_SANDBOX=1 DOUBTSTACK_CLAUDE_BIN=/absolute/path/to/pinned/claude \
  node --test v2/test/bash-sandbox-live.test.mjs
```

This uses the existing Claude subscription and makes one real test Turn. It
reads no real secret files, runs no root actions and never modifies AppArmor.

## Full Chat capture and multiple Lessons

On Claude and ChatGPT, **Load the full chat** explicitly reads the conversation
API with that site's existing browser login. Opening the panel never fetches the
conversation. The saved copy includes all returned branches, tool and connector
outputs, extracted document fields and citation URLs. ChatGPT text-document file
pointers are downloaded during that same explicit action; files without readable
text are named in a visible warning. **Add another chat** accepts a Claude or
ChatGPT conversation URL and saves it under the current Lesson's `chats/` library.
A different site's login is used in an existing tab, or a temporary inactive tab
that closes after capture. Session tokens and signed download URLs are not saved.

T3 Sources use the helper's read-only `thread show … --json` command and read-only
SQLite history when a Source snapshot is saved. The default executable lookup is
`~/.t3/bin/t3`, then `t3` on PATH; set `t3Path` / `t3DbPath` in the helper config or
`DOUBTSTACK_T3_BIN` / `DOUBTSTACK_T3_DB` to override them. Both `turn_items` and
`orchestration_v2_projection_turn_items` schemas are recognized. SQLite support
uses Node 22's built-in reader. Missing/schema-changed history keeps CLI text;
a missing CLI keeps the ordinary page snapshot with a warning. No project folder
is attached by extraction. Gemini and AI Studio captures first load earlier turns
by scrolling their timeline to the top, collect text and pictures, then restore
the reading position. Saved picture bytes appear in the Lesson library; any
unavailable cross-origin picture retains its URL and alt text.

**New Lesson on this Source** saves a fresh Lesson immediately. It reuses the
Topic/Fact-check setup card and inherits the currently selected Lesson's Topic.
The compact **Lessons on this Source** selector lists all study passes by creation
date, newest first. A helper/worker restart defaults to the newest created Lesson,
even if an older Lesson was updated more recently. Switching never deletes a
previous Lesson or creates a duplicate. Selection is shared by live tabs on the
same normalized Source; saved-reader tabs always retain their exact Lesson ID.

Integration contract for new-Chat hand-offs: `panel.newLessonOnSource` takes
`{tabId, fromLessonId}` and returns `{ok, lessonId}`. Stale/repeated actions are
rejected. `panel.selectSourceLesson` takes `{tabId, lessonId}`, verifies exact
Source identity, clears live unsent drafts and selects that saved Lesson.
`payload.sourceLessons` is the date-ordered list of `{id,title,url,created,updated}`.
`panel.prepareLessonFromOrigin` and ticket 15's correlated origin-token path keep
their existing Topic/backlink behavior; `forceNew` setup takes precedence over
Source lookup until it is bound to its own Lesson. Loading unrelated saved readers
or library metadata does not select another Source Lesson.

Explicitly loaded full Chats are ordinary immutable Source snapshots marked with
`captureKind: 'chat-full'` (or `'t3-full'`) and `citations: string[]`. New source
Doubts bind to that full copy, including a draft already open when loading finishes;
earlier Doubts keep their original copy. Huge captures flow through the existing
`helper/sections.mjs` contents and section-window path. Citation metadata feeds
private-Lesson WebFetch rules. Reopening or streaming a page never syncs its Chat.

`node --test v2/test/chat-sources.test.mjs` exercises the real helper with fake T3,
fixture SQLite and local authenticated conversation servers, plus Chromium lazy
loading, explicit panel actions, Lesson switching and huge-Chat windowing. Real
T3 extraction and authenticated live-site API checks remain manual installation
checks; no personal threads or Chrome profiles are used by the offline suite.

## Read-only connectors and verification subagents

Open the side panel's **Library** drawer to enable Gmail, Google Drive, Google
Calendar, Google Sheets or Claude Docs for the current Lesson. All start off.
Enabling any connector immediately marks the Lesson private; disabling it does
not remove that privacy protection. Each connector read needs a separate **Allow
once** or **Deny** in the extension-owned panel. Turning a connector off affects
the next Turn; a running Turn keeps its original policy.

The helper keeps `--restricted`, loads connectors only after opt-in, and checks
`mcp_status` before each Turn. The backend's closed provider/tool-name allowlist
blocks unknown and mutating MCP tools. Unknown connector names fail closed;
there is no broad read-by-name heuristic. Raw MCP inputs and outputs are omitted
from saved tool traces and Lesson tool records. The Tutor's answer is still saved.

**Settings → Allow read-only verification subagents** also starts off. The only
permitted child is `doubt-verifier`, with explicit read-only tools, inherited
Lesson/attachment roots and secret-file denies, and the same stdio permission
handler. Child calls, results and panel decisions appear beneath their Agent
call in **What I did**. The Turn stays active until background children complete,
and Stop cancels their process. Full process pools refuse new work until a slot
is available instead of evicting active verification.

Offline coverage uses the fake CLI only:
`node --test v2/test/connectors-subagents.test.mjs` plus the panel checks in
`library-privacy-trace.test.mjs`. A real-connector check remains pending: in a
dedicated test Lesson, confirm the installed CLI's connected server/tool names,
readiness, one approval per read (including a child read), write denial, and no
raw connector payloads in saved traces. No real accounts are used by the tests.
