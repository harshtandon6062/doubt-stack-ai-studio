# Fast scrolling to a growing card's edge, 4 Dec 2026

## Report and feedback loop

Harsh clarified the Wikipedia failure: the answer initially grows downward normally. After a fast scroll to its bottom, that edge sometimes stays fixed and the card appears to grow upward; it and doubt cards below it flicker. He separately confirms that version 0.0.3 fixed the roughly 30-second disconnect.

The probe uses real Chrome **158.0.8127.88**, an isolated disposable profile and trusted browser mouse input. It streams a canned answer, sends a wheel gesture toward its lower edge, stops sending input and samples frame height, page scroll offset and following-element positions on animation frames for about 2.2 seconds. It also checks stationary reading below the answer. It attaches only to page/frame targets, never the extension worker. No account or private website content is used.

The early multiple-card Wikipedia setup did not reliably create a second card. The final probe waits for layout, uses direct viewport scrolling to the source, maps the Stream button's coordinates into the page, and **asserts that two hosts actually exist**. Failed setup attempts are not counted as application failures or passes.

## Reproduced causes

1. **Preserving the next paragraph too early.** The old resize handler compensated as soon as any portion of the next paragraph appeared at the viewport's bottom, even with the reader still inside the answer. On the fixture, 2,329 px of frame growth caused 2,329 px of forced page scrolling, keeping its bottom pinned. The regression failed on that exact condition. [Before-fix trace](scroll-edge-before-fix.json).
2. **Corrections inheriting smooth scrolling.** Positional `scrollBy` inherited the host page's `scroll-behavior: smooth`. Repeated height updates restarted the correction animation. A paragraph being read below a single growing card drifted 1,291 px during the sample, while frame heights grew monotonically. [Before-fix trace](scroll-smooth-before-fix.json). This fixture isolates a second instability; it does not establish that Wikipedia itself used smooth scrolling.

Native scroll anchoring and unstable iframe heights were considered. The measured height never reversed during these failures, and the smooth-scrolling failure also occurred with a single card. Those observations support correcting the resize compensation instead of changing rendering or disabling page-wide anchoring.

An earlier Wikipedia trace also shows the bottom pinned while frame height and page scroll each grew 3,378 px. Its scenario name says `multi`, but the host count was not asserted in that older probe; it is **not evidence of two Wikipedia cards**. [Older trace](scroll-wikipedia-edge-before-fix.json). Its old zero-drift metric was misleading: a following paragraph staying fixed is wrong when that causes forced scrolling while the reader is still inside the answer.

## Version 0.0.4

The frame resize handler now preserves content below a growing card only after the card's bottom passes the viewport's middle reading line. A glimpse of the following paragraph at the bottom no longer triggers compensation. While still reading the answer, later elements can move downward as it grows.

When the reader has moved below the card, compensation explicitly uses `behavior: 'instant'` within that layout update. It measures the displacement after layout to avoid blindly adding a second native-anchor correction. No global page CSS changes, new message bridge or reconnect changes are involved. The reading line is a viewport heuristic, not a measurement of the user's gaze.

## Verification

| Scenario | Result with 0.0.4 |
|---|---|
| Wikipedia, two actual cards, fast wheel toward upper card's edge | Passed: 3,280 px of growth, 0 px forced page scrolling, no height shrink or reverse scrolling. [Trace](frame-stream-wiki-fast-multi-observations.json). |
| Fixture with floating figure, smooth scrolling and two actual cards; fast wheel gesture | Passed: 2,383 px of growth, 0 px forced page scrolling, no height shrink or reverse scrolling. [Trace](frame-stream-fast-multi-smooth-observations.json). |
| Same smooth-scrolling fixture, stationary on the paragraph below a single card | Passed: paragraph movement 0 px during 2,334 px of growth. Page scroll follows that growth to preserve the paragraph. [Trace](frame-stream-smooth-observations.json). |
| Runtime connection-order and reconnect callback checks | Passed both arrival orders, exact draft/caret retention, queued action, repeated reconnect and stale-port guards. |
| Existing browser loading and Shadow DOM recovery checks | Passed fresh frame loading, two immediate end-caret recovery attempts, page-driven middle-caret recovery and Follow-up recovery. [Results](recheck-observations.json). |

The separate 36-second idle check passed on 0.0.3, and Harsh confirms the error is fixed. [Evidence](frame-idle-observations.json). The reconnect implementation is unchanged in 0.0.4.

These automated checks measure short geometric behavior. Harsh's subsequent confirmation below supplies the manual result for the reported Wikipedia flicker. No claim is made about natural ChatGPT virtualization, long sessions, Gmail or every nested card configuration.

## Narrow manual retest — completed

Reload the prototype in `chrome://extensions` and confirm **0.0.4**, then reload Wikipedia. Open two cards at different passages, start **Stream long answer** in the upper one and quickly scroll toward its bottom as before. While still reading the answer, the page should stop forcing you downward and the lower card should move down steadily as content grows. Once you deliberately read the website text below the card, that text should remain steady instead.

Report whether the window and the card below still visibly flicker. No need to repeat the now-passed copying, idle or end/middle-caret removal checks.

**Result:** in response to this version 0.0.4 retest request, Harsh confirmed **"yes it's fixed"**. The reported Wikipedia streaming flicker is manually confirmed fixed. The idle disconnect was already confirmed fixed. No further repetition of this narrow Wikipedia retest is requested.

Ticket 22 remains claimed pending the remaining other-site frame comparison and final surface choice. The earlier automated fast frame-reload typing gap remains part of that tradeoff; this streaming confirmation does not erase it.

## Reproduce the automated checks

From the repository root:

```bash
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-wiki-fast-multi
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-fast-multi-smooth
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs stream-smooth
node .scratch/doubt-stack-v2/prototypes/card-surface/bridge-recheck.mjs
node .scratch/doubt-stack-v2/prototypes/card-surface/reconnect-recheck.mjs
```

Each browser run closes its disposable browser and fixture server afterward. The JSON files are focused prototype evidence, not a production test suite.
