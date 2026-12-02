# Browser agent's live comparison, supplied by Harsh on 2 Dec 2026

Source: Harsh pasted the report from the Codex browser agent asked to test this prototype. These observations are attributed to that agent; this session did not independently repeat its signed-in checks. Tested revision preceded the 2 Dec fixes below.

The browser agent recommended **Shadow DOM for the next prototype**, because extension frames remained at the loading notice on every accessible surface. Harsh has supplied this report, not separately chosen the final surface for v2.

| Surface | Frame | Shadow DOM and other observations |
|---|---|---|
| Wikipedia | Loading shell beneath the correct paragraph; stalled on initial attempt and retry. | Draft editing, Tab/Shift+Tab and Esc worked. Root/nested streaming worked. Controlled long stream kept an 8 px gap and unchanged scroll position. Forced removal preserved `Fresh draft` but lost immediate `xyz` and focus in both trials. A 4,800 px scroll away/back retained two answers and draft. Copy/paste inconclusive: browser session clipboard empty on both attempts. Mock Allow/Deny displayed their decisions. |
| Existing Claude conversation | Shell beneath correct paragraph; loading stalled twice. | Draft editing and Tab/Shift+Tab/Esc worked; Claude composer untouched. Streaming, copying and recovery untested. |
| Existing ChatGPT conversation | Untested: connected browser blocked navigation. | Untested. |
| Gmail plain email | Correct paragraph placement; loading stalled. | Draft editing worked; remaining interactions untested. |
| Gmail HTML newsletter | Loading stalled; shell fit message width but landed after the enclosing table. | Draft typing/editing worked; remaining interactions untested. Surface switching retained the same coarse anchor. |
| Embedded Claude artifact | Shell appeared under a paragraph inside the artifact; loading stalled. | Draft typing/editing worked inside the artifact; remaining interactions untested. |

No chat messages or emails were sent. The frame stall's cause, natural page-redraw focus loss and clipboard failure's cause were unverified. In particular, the report does not establish that page CSP blocked the frame.

## Follow-up diagnosis in this repository

Two red-capable commands were run before fixes:

```bash
node .scratch/doubt-stack-v2/prototypes/card-surface/recheck.mjs
node .scratch/doubt-stack-v2/prototypes/card-surface/recheck.mjs --card-first
```

- The first reproduced the exact Shadow DOM failure: `Fresh draft`, unfocused, rather than `Fresh draftxyz`. The Remove button takes focus before its click callback; the callback saved the current button focus and discarded the previous editor's caret. The probe now remembers that editor for this explicit action and restores the same input and caret. Page-driven removal while the caret is in the middle, and removal from a Follow-up box, are checked separately.
- Fresh local frame loading passed. With **only the host's onConnect handler delayed 200 ms in a disposable copy**, the actual worker received the card first and the frame stayed loading. Its ready notification was sent only when the card arrived after the host. The fix notifies the host whenever both ports exist, regardless of arrival order. This is a confirmed connection-order defect with the same symptom; no trace proves it was the cause of the live agent's stall.

After the fixes, both commands pass. The worker's two delivery orders also pass in [`bridge-recheck.mjs`](bridge-recheck.mjs). Targeted results are in [`recheck-observations.json`](recheck-observations.json) and [`card-first-observations.json`](card-first-observations.json). The scheduling probe checks that its worker copy differs only by the scheduling prefix.

The full recorder was rerun into [`observations-2026-12-02.json`](observations-2026-12-02.json); the original [`observations.json`](observations.json) is retained. Local strict-CSP and nested-frame fixtures plus live Wikipedia still loaded frames. Reading-position drift was zero in the fixture; the settled frame/content heights matched. The **separate frame-document reload gap remains**: `_during_reload` became `ring_reload`, with three keystrokes reaching the page before recovery. Fixing the handshake and the Shadow DOM probe button does not solve that frame limitation.

## Narrow retry to distinguish remaining causes

Reload this prototype in `chrome://extensions`, then reload Wikipedia and create a new card. Retry only these first:

1. Does a frame show controls now? If not, copy the new public loading status (host connected, frame load event, card connected) and any visible message inside the frame. A load event alone does not prove its scripts ran. The frame's own startup message distinguishes document loading from scripts waiting for the runtime connection.
2. In Shadow DOM, type `Fresh draft`, press Remove and put back, then immediately type `xyz`. It should now read `Fresh draftxyz` with focus restored.

If frames load, continue the signed-in comparison. If they still stall, use the stage messages and extension Errors before choosing a surface from that failure. The existing frame privacy boundary and the unresolved typing gap both remain part of ticket 22's decision.
