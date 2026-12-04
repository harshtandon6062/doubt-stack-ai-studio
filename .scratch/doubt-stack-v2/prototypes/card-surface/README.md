# Prototype 22: Shadow DOM or extension frame?

Throwaway comparison for [ticket 22](../../issues/22-card-surface.md). Reuses ticket 13's sentence finder, card tree, markdown libraries and page theme detection. The layout is deliberately identical on both surfaces: this question is about browser behaviour, not choosing a new design.

**Decision, 4 Dec 2026:** ticket 22 is resolved. Use Shadow DOM for v2 inline questions, answers and drafts, with real tool approvals in the extension panel. Harsh delegates the choice to favor fewer likely issues, reports equivalent behavior on other sites, and accepts the remaining frame-streaming flicker. It is not fixed. The comparison prototype stays switchable as evidence; the decision is implemented after the spec in [ticket 18](../../issues/18-inline-card-isolation-and-fallback.md).

**Everything is canned.** No helper, tutor request, actual tool call, disk storage or real permission decision. State lives in a content script's isolated world until the Source reloads. The working extension and ticket 13's prototype are unchanged.

## Load it in Chrome

1. Disable the test version and the older placement prototype so only one extension handles Alt+click.
2. Open `chrome://extensions`, enable Developer mode if necessary, and choose **Load unpacked**. Paste this directory into the file picker's location field:

   `/home/harsh-tandon/doubt-stack-ai-studio/.scratch/doubt-stack-v2/prototypes/card-surface/extension`

3. Reload an ordinary web page. **Alt+click a sentence** to open a frame card underneath it. Alternatively select text and use the **Compare card surfaces** context menu. That menu targets the frame where the selection originated. The toolbar action adds a card at the first visible paragraph of the top-level page.
4. In the card, switch between **Use extension frame** and **Use Shadow DOM**. The current answers and draft follow the switch. Each new card starts in a frame.

The same extension runs in child frames, including `srcdoc`, `about:blank` and matching-origin fallback frames. For a claude.ai artifact, Alt+click text *inside the artifact*, not the chat around it.

When finished, remove this prototype and re-enable the extension you normally use.

## Try the awkward cases

- Type a draft, move the caret into the middle, switch surfaces, and keep typing. Try Tab and Shift+Tab into and out of the card. Esc cancels a draft; otherwise it folds the deepest open doubt and returns focus to the host.
- Ask a doubt, then Alt+click a sentence in its answer for a nested doubt. The old context-mode controls are inherited from ticket 13 and are not a new proposal for v2.
- Press **Stream long answer**. Read the page's paragraph below the growing card. Its position should stay stable. Stop the stream with the normal Stop button.
- Select and copy part of an answer. A continuous selection from page text across an iframe boundary is unavailable; compare whether that matters in practice.
- Press **Remove and put back**, then resume typing. This demonstrates state recovery. For the harder case, have the page remove the card while you are already typing: the recorded probe does that without waiting for recovery. The frame really reloads.
- Press **Show mock approval**, then Allow or Deny. No tool runs. Both surfaces require trusted input events. A page can still read and change the Shadow DOM's text and input values; those event checks do not make it private. The frame's content stays behind a different origin. The surrounding page can still remove, hide or reposition either host.

The strip at the top shows document loads, resize messages, removals and focus restorations. The reported drift is the last measured page paragraph displacement after compensation. Numbers refresh on the next full card render, rather than repainting the diagnostics on every size message.

## Evidence gathered, 30 Nov 2026

Recorder: [`probe.mjs`](probe.mjs). Raw results: [`observations.json`](observations.json). Chrome 158.0.8127.88, disposable profile, real unpacked extension. The recorder drives trusted keyboard and mouse input, with page-side JavaScript used for the explicit hostile-page probes. It never opens the user's Chrome profile.

| Check | Observed |
|---|---|
| Read a frame's draft from the page | `iframe.contentDocument` was null. Only the public loading/fallback notice was readable in the surrounding shadow root. |
| Type in a mounted frame | Draft text intact; zero keydown events reached the page's capture listener. |
| Forged page `postMessage` to the frame | Mock decision stayed waiting. No window-message action bridge exists. |
| Allow/Deny | Trusted clicks worked on both surfaces. A scripted Shadow DOM button click was rejected. |
| Read Shadow DOM draft from the page | Succeeded. Trusted-event checks do not close the read gap. |
| Remove frame while typing | Previously typed draft survived; `_during_reload` became `ring_reload`. Three keystrokes reached the page before frame focus recovered. **Immediate reinsertion does not prevent lost or misdirected input.** |
| Switch frame → Shadow DOM | Last draft retained, including the post-reload suffix. |
| Long streamed answer | Height updates arrived asynchronously; final frame height matched content. The paragraph below stayed at the same viewport position in this fixture. |
| Nested doubt and Esc | Nested label 1.1 appeared. Esc removed its unsent draft. |
| Tab | Advanced to the expected next button inside the frame. Entry/exit feel still needs a human check. |
| Copy | A trusted Ctrl+C generated a copy event containing the selected answer text. Clipboard delivery and pasting elsewhere still need a human check. |
| Answer after another frame removal | Answer text unchanged after the frame document reloaded. |
| Strict CSP fixture | Frame loaded despite `default-src 'none'`, `frame-src 'none'`, and `require-trusted-types-for 'script'`. This is an observation on this Chrome build, not a guarantee about every site. |
| Nested `srcdoc` fixture | Alt+click inside the child frame opened a working extension frame card. |
| Live Wikipedia, Hash table | Frame card loaded and its draft was visible. |

These are the original 30 Nov observations. Harsh supplied a later [live browser-agent report and follow-up diagnosis](live-browser-report-2026-12-02.md) on 2 Dec: frames stalled on the accessible sites, while Shadow DOM worked with a focus bug. That report supersedes the original pending-check list below for the interactions it actually covered.

The browser access host offered no signed-in Chrome session (`The browser access host is unavailable`). These checks are therefore **pending**, not inferred from the fixtures:

| Site | Live check still needed |
|---|---|
| claude.ai | Alt+click an answer, type while the answer streams, switch chats and back. |
| ChatGPT | Short and virtualized long chats; type while the site removes/recreates rows. |
| Gmail | Plain email and HTML newsletter; keyboard focus and copying. Do not send mail. |
| claude.ai artifact | Alt+click inside the artifact's real sandboxed frame. The local `srcdoc` fixture is only a partial substitute. |

## Latest manual check, 3 Dec 2026

Harsh's [manual Wikipedia screenshot](screens/manual-frame-wikipedia-2026-12-03.png) shows a working **Extension frame** with the correct sentence quote and a draft. The browser agent's 0.0.2 retry still showed blank frames, with host connected / frame load event received / card not connected, and later a disconnected runtime port. Its Shadow DOM focus checks passed, including a middle caret. Chrome was reported as 158.0.8127.88, matching the local recorder.

The failure is therefore an **unexplained discrepancy between the reported automated and manual runs**, not established incompatibility with Wikipedia or this Chrome version. Do not select Shadow DOM solely because the agent could not load the frame. Manual frame typing, streaming, copying and recovery still need comparison; the screenshot proves loading only.

**No source highlight is drawn in this prototype.** The sentence is captured and shown as the card's quote, but the content script does not register a painted page highlight. This omission is independent of frame isolation; the source marks from ticket 13 still belong in v2.

The [startup recorder](startup-recheck.mjs) checks a fresh DevTools installation, extension `runtime.reload`, and the strict-CSP fixture. All loaded locally ([results](startup-observations.json)). An attempted restart without reloading the DevTools-installed extension produced no injected shell, a different setup failure, so it is not evidence for the reported blank-frame bug.

## Latest built-in-browser test, 3 Dec 2026

The desktop agent's [built-in-browser report](inbuilt-browser-report-2026-12-03.md) now provides a concrete denial: `Page.navigationBlocked` / `Blocked browser navigation by Browser Use URL policy` for extension-origin `card.html`, followed by `net::ERR_ABORTED`. Frames stayed `about:blank` on Wikipedia, Claude, ChatGPT and inside an artifact. This is a restriction of the tested `@Browser` session, not demonstrated site CSP or extension startup failure. Full CDP mode did not remove the navigation restriction. It does not retroactively establish the cause of the earlier Chrome-connector failures.

Shadow DOM loaded on all four accessible surfaces and passed all eight forced-removal text/caret/focus checks. Copying remains inconclusive because the virtual clipboard was empty; Gmail message-body checks were rejected by automatic approval review and remain untested. Streaming grew the card, but stable reading position below it is not proved: ChatGPT's following paragraph moved 291 px with fixed scroll offset.

Use the report's Shadow DOM recommendation **for testing inside `@Browser`**. The v2 decision still needs the ordinary-browser frame interaction comparison. Harsh's manual screenshot proves frame loading there; local probes verify its privacy boundary and also show the reload typing gap. No further frame patch is indicated by the built-in browser's policy denial, and the test should not bypass that policy or put private answers/approvals into the page just to satisfy the tool.

## Latest ordinary-Chrome report, 4 Dec 2026

Harsh's [manual Wikipedia report](manual-idle-report-2026-12-04.md) confirms real copying and both frame removal/caret checks. It also exposes an idle disconnect after about 30 seconds and a stuck/flickering streaming experience. The idle failure was reproduced after 36 seconds without a worker debugger. The frame was treating normal background-worker shutdown as fatal.

**Version 0.0.3's idle fix is now confirmed:** Harsh reports that the error is fixed, and a subsequent real Chrome check passed after 36 seconds without a worker debugger. The worker restarted, the same iframe and exact draft remained, and further trusted typing worked. [Result](frame-idle-observations.json). The earlier local browser startup failures are documented as history in the report.

**Version 0.0.4 passes the measured scroll regressions, but the flicker remains and is accepted.** Harsh narrowed the flicker to fast scrolling toward the growing answer's bottom. The old handler pinned that edge as soon as a sliver of the following paragraph became visible, forcing the reader downward. It could also animate repeated corrections on pages with smooth scrolling. It now waits until the card's bottom passes the viewport's middle reading line and applies necessary corrections instantly. Fast-scroll tests pass with two actual cards on Wikipedia and a smooth-scrolling fixture; stationary text below the card also stays steady on that fixture. Harsh corrected his initial confirmation: it is not solved, but he is okay with it and does not consider it an issue. Do not infer visual smoothness from the geometry checks. [Diagnosis and before/after evidence](stream-scroll-report-2026-12-04.md).

## Final decision, 4 Dec 2026

**Explicit site scope:** Harsh chooses Shadow DOM on any site where Chrome permits extension access, without a Doubt Stack allowlist or starter-site restriction. Working functionality comes first; further security hardening is deferred. No additional allowlist ticket or frame comparison is a prerequisite for the spec. This does not change the existing tool-approval flow or panel fallback.

**Choose Shadow DOM for inline questions, answers and drafts.** Harsh is comfortable with either surface and asks for the choice likely to produce fewer issues. The frame prototype has more integration failure points: startup pairing, worker/port recovery, streamed height reporting, scroll compensation and document-reload focus recovery. Shadow DOM avoids the separate card document and height bridge. Both surfaces still need state preservation and panel fallback. This is a project-specific maintenance judgment, not a guarantee about future bug counts.

The frame's privacy advantage remains real: the probe could read the Shadow DOM draft from the page, but not the frame draft. The choice deliberately accepts that inline text is page-readable and changeable, superseding the earlier blanket real-content-isolation requirement. Keep authoritative Lesson/Turn/draft state in extension/helper code and the existing panel option for content that should stay out of the page. **Real tool requests and Allow/Deny controls stay in extension-owned panel UI.** Trusted events do not turn Shadow DOM into a privacy boundary, and the prototype's inline mock approvals are not the production flow.

Ticket 22 is **resolved**. Harsh reports equivalent behavior on the other sites; this is broad manual feedback, not a new per-site automated matrix. The accepted flicker and earlier fast frame-reload typing gap stay in the evidence. The separate built-in-browser URL-policy rejection is not a site incompatibility or the basis of this choice. No further prototype fix or comparison is a prerequisite for `/to-spec`.

## Using the archived comparison

The comparison prototype remains version **0.0.4** and still opens a frame by default so its historical probes remain usable. Click **Use Shadow DOM** to use the chosen surface in this prototype. No production code or prototype default changed when resolving the decision. Manual copying, both removal/caret tests and the idle fix are confirmed; remaining frame-streaming flicker is accepted. Further retesting is not requested.

A stalled frame now reports **Host connected**, **frame load event**, and **card connected**, plus a timeout or disconnected-port message. Copy that status if it still fails. Inside the frame, a startup message shows whether its scripts began running. Neither the outer load event nor the existence of the shell proves the card scripts connected.

## Re-run the recorder

From the repository root:

```bash
npm --prefix first-test-version/test install
node .scratch/doubt-stack-v2/prototypes/card-surface/probe.mjs
```

Requires `/usr/bin/google-chrome`. Chrome and a local fixture server run only for the recorder and are closed afterward. Results overwrite `observations.json`. This is a focused evidence recorder, not a production regression suite. An optional output filename preserves earlier evidence:

```bash
node .scratch/doubt-stack-v2/prototypes/card-surface/probe.mjs observations-2026-12-02.json
node .scratch/doubt-stack-v2/prototypes/card-surface/recheck.mjs
node .scratch/doubt-stack-v2/prototypes/card-surface/recheck.mjs --card-first
node .scratch/doubt-stack-v2/prototypes/card-surface/bridge-recheck.mjs
node .scratch/doubt-stack-v2/prototypes/card-surface/reconnect-recheck.mjs
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs idle
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-wiki-fast-multi
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-fast-multi-smooth
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-smooth
```

The recheck scripts assert on the reported failures; the card-first browser variant delays only host registration in a temporary extension copy, then deletes it. See the [diagnosis and before/after results](live-browser-report-2026-12-02.md).

## Deliberate limits

No panel fallback, saved Lessons, real tutor, page-reload recovery, SPA Source routing or complete code-editor/table/Gmail placement handling is built here. Those belong to ticket 18 or the spec. Multiple doubts inside one experiment share its model; separate cards are independent. Hold uses the same canned answer path as Ask. Do not judge v2's feature behaviour from this prototype. The experiment only answers the card-surface question.
