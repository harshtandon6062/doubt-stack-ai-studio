# Manual Wikipedia frame results and candidate reconnect fix, 4 Dec 2026

Source: Harsh tested the extension frame in ordinary Chrome and supplied a screenshot. This is separate from the earlier built-in Browser Use URL-policy rejection.

## Manual observations

- The frame initially works, then after roughly 30 seconds reports `Runtime port disconnected. Host connected: no; frame load event: yes; card connected: no`. Inside the frame it says `Prototype disconnected: runtime connection closed. Reload this page to reconnect.` [Supplied screenshot](screens/manual-idle-disconnect-2026-12-04.png).
- While a long answer streamed, the reading experience was awkward: the page seemed stuck and flickered instead of moving down normally. The precise scrolling position/gesture is being clarified. This is a reported issue, not a passed resize check.
- Actual manual copy/paste matched the selected answer words on Wikipedia. That resolves copying there; the earlier browser agent's empty virtual clipboard did not establish a card-copy defect.
- Both manual frame removal tests passed: end-caret `Fresh draftxyz` and middle-caret `Fresh xyzdraft`. This does not erase the earlier automated evidence of lost input during document reload at a tighter timing; preserve both results.

## Reproduction and cause of the idle failure

```bash
node .scratch/doubt-stack-v2/prototypes/card-surface/frame-regressions.mjs idle
```

The real Chrome 158.0.8127.88 probe failed after **36 seconds**, with no debugger attached to the extension worker. It had typed `Idle draft must survive` through trusted browser input. After the wait, the editor was gone and the document showed the same disconnected message as Harsh's screenshot. [Before-fix result](frame-idle-before-fix.json).

The main candidates were worker idle shutdown, frame removal/navigation and explicit port closure. The 30-second timing and same-document disconnected UI match the worker lifecycle; the previous short/debugger-attached checks did not cover this. [Chrome's official lifecycle documentation](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) states that a worker normally terminates after 30 seconds of inactivity, that an open port alone does not reset the timer, and that code should tolerate termination. The prototype retained its model in the content script, but both endpoints treated a closed worker port as fatal and the card deleted its editor.

## Candidate 0.0.3: reconnect without erasing the editor

- Host and card reconnect their runtime ports after disconnect, with bounded retries if a connection cannot be established.
- The iframe document and its editor stay in place during worker restart. It uses its current local draft/caret on same-document resume instead of an older host snapshot.
- Explicit actions entered during the gap are queued and sent after pairing. No private content is routed through the host page or a window-message bridge.
- The worker passes the browser-supplied document identity to distinguish worker reconnection from actual iframe document replacement. Diagnostics count reconnections separately from document loads.
- Closing an experiment or switching surfaces cancels its old host's reconnect attempts.

The actual card callback seam passes [`reconnect-recheck.mjs`](reconnect-recheck.mjs): draft/caret retention, a queued action, repeated reconnect and stale-port guards. Both connection arrival orders still pass [`bridge-recheck.mjs`](bridge-recheck.mjs). These focused checks do **not** substitute for the real-browser after-fix idle check.

**Verification limit:** subsequent local Chrome launches stopped responding even to `Browser.getVersion` or a blank-page DOM dump. Socket and pipe transports failed before reaching the card. A cached Chrome-for-Testing binary also lacked a usable sandbox; no sandbox protection was disabled. The [captured validation failure](frame-validation-unavailable.json) is a test-environment failure, not an after-fix pass. Version 0.0.3 is a candidate for a manual idle retest, not a claim that the browser lifecycle issue is fully verified fixed.

## Streaming remains unresolved

A narrow synthetic page with a floating figure streamed successfully before the fix: content grew, with no height reversals or visible-paragraph drift over the short measured interval. [Control result](frame-stream-control-before-fix.json). That does not reproduce the reported Wikipedia flicker.

A Wikipedia-specific probe is in `frame-regressions.mjs stream-wiki`, but follow-up launches failed at the browser connection stage. No streaming/scroll patch has been made on this evidence. Do not treat the short control's zero end-to-end drift as proof that Wikipedia is smooth or that transient flicker cannot occur.

## Narrow manual retest

Reload the extension and confirm **0.0.3**, then reload Wikipedia:

1. Open a frame, type a draft, then leave it alone for **45 seconds**. It should remain editable with the same draft. Try asking the canned doubt afterward to verify the connection, not just its appearance.
2. The existing streaming flicker is still under investigation. Record whether it happens while scrolling through the answer or while stationary on the page paragraph below it. No further copying or end/middle-caret removal repetition is needed for this Wikipedia report.

Ticket 22 remains claimed. The two actual ordinary-browser problems now matter more to the surface choice than the built-in tester's separate policy restriction.

## Subsequent verification, 4 Dec 2026

Harsh confirms that the roughly 30-second disconnect is fixed. After the local browser environment recovered, the same raw-CDP idle check also passed in real Chrome 158.0.8127.88: after **36 seconds**, the worker target IDs had changed, the same iframe target remained, `Idle draft must survive` was intact, and adding ` still editable` through trusted input produced the exact expected value. No debugger was attached to a worker. [After-fix evidence](frame-idle-observations.json). Version 0.0.3's idle fix now has both manual confirmation and browser verification; the earlier failed validation attempts above remain historical evidence of the test environment.

Harsh also clarified the streaming trigger as fast scrolling to the bottom of the growing answer. [The subsequent streaming diagnosis and 0.0.4 correction](stream-scroll-report-2026-12-04.md) pass their automated geometry checks. He initially said the flicker was fixed, then corrected that report: **it is not solved, but he accepts it and does not consider it an issue**. The idle disconnect is confirmed fixed; the streaming flicker is accepted, not fixed. Harsh reports equivalent behavior on other sites and delegates the surface choice to favor fewer likely issues. [Ticket 22](../../issues/22-card-surface.md) is now resolved on Shadow DOM inline cards, with real tool approvals in the extension panel. No further prototype flicker fix or comparison is requested.
