# Built-in browser comparison, supplied by Harsh on 3 Dec 2026

Source: Harsh pasted the Codex desktop agent's report after moving from the ChatGPT Chrome connector to the desktop app's built-in `@Browser`, with full CDP mode enabled. These are attributed observations, not independently repeated signed-in checks in this repository session.

Browser: Chromium **158.0.8127.89** via Client Hints. The supplied manifest says **0.0.2**, and the live ticket 22 UI was verified. The installed manifest was not inspectable; the report did not independently prove its installed version.

## Frame navigation failure: a concrete tool-policy result

On Wikipedia, Claude, ChatGPT and inside a Claude artifact, the extension frame was blocked. The child stayed `about:blank`. The host runtime port connected, but the card runtime port never connected. The first reported CDP failure was:

```text
Page.navigationBlocked
Blocked browser navigation by Browser Use URL policy
```

It referred to the extension-origin `/card.html` subframe. `Network.loadingFailed` followed with `net::ERR_ABORTED`, `canceled: true`, and no `blockedReason` field. The banner later timed out with host connected / frame load event not received / card not connected. A later attempt also reported a disconnected runtime port.

[Supplied timeout-banner screenshot](screens/inbuilt-browser-frame-policy-2026-12-03.jpg).

**Conclusion for this run:** Browser Use rejected the extension-frame navigation before the card could run. This does not demonstrate a site CSP failure or an extension bootstrap/handshake defect. The full-CDP setting did not make this navigation available through the tools actually exposed to the agent. No workaround that weakens frame isolation or bypasses the navigation policy was attempted.

Tab-scoped CDP exposed frame and network diagnostics without an extra approval prompt, but rejected raw `Input.dispatchKeyEvent`, target discovery/attachment and `ServiceWorker.enable`. Extension worker logs were consequently unavailable. Do not describe this session as having unrestricted CDP control.

This establishes the cause of the **built-in browser's** failure. The earlier Chrome-connector failures had no equivalent navigation trace, so their cause is not retroactively proven.

## Shadow DOM coverage

| Surface | Placement and keyboard | Streaming | Recovery and scroll |
|---|---|---|---|
| Wikipedia | Correct quote; 628 px column; no visible overlap. Editing, Tab/Shift+Tab, Esc, canned/nested answers and mock Allow/Deny worked. | Card grew to 5,381 px, pushed the next paragraph below the viewport, no measured internal scrollbar. Stop worked. | Both removal checks passed. Answers/draft survived 4,545 px scroll away/back. |
| Existing Claude conversation | Correct quote; 674 px column. Editing, focus navigation, Esc and nested answers worked. Site composer stayed empty. | Started/stopped; anchor had no following paragraph to track. | Both removal checks passed; answer/draft survived scroll away/back. |
| Existing ChatGPT conversation | Correct quote; 768 px column. Editing, focus navigation, Esc and nested answers worked. Site composer stayed empty. | Next paragraph moved down 291 px at fixed scroll offset. Stop worked. | Both removal checks passed; answer/draft survived 1,955 px scroll away/back with no further removal recorded. |
| Embedded Claude artifact | Correct quote; 640 px wide, 15 px below source paragraph. Editing, focus navigation, Esc and nested answers worked inside embedded document. | Started/stopped; following paragraph remained reachable by scrolling. | Both removal checks passed; short scroll preserved state. Far-and-back unverified. |
| Gmail plain email | Inbox accessible; automatic approval review rejected opening the message body. | Untested. | Untested. |
| Gmail HTML newsletter | Message-body access rejected; table placement untested in this run. | Untested. | Untested. |

All eight forced Shadow DOM recovery checks passed. End-caret input produced `Fresh draftxyz`, with caret at the end and editor focused. With caret immediately before `draft`, input produced `Fresh xyzdraft`, caret between `z` and `d`, still focused. First key was issued 29–116 ms after initiating the Remove-button click, with no readiness wait or click back into the editor. These are forced-removal results, not proof of all natural site-redraw behaviour.

Streaming grew the content and Stop worked, but the measurements do **not** establish stable reading position below the growing card on all sites. In particular, ChatGPT's following paragraph moved 291 px while scroll offset stayed fixed; Wikipedia's following paragraph left the viewport. These observations must not be summarised as zero reading-position drift.

## Inconclusive and untested

- Copying: canned text was selected on Wikipedia, Claude and ChatGPT. Ctrl+C left the browser virtual clipboard empty, and Ctrl+V reported `Browser Use virtual clipboard has no data to paste` on all four surfaces. Treat as inconclusive, not a demonstrated card-copy failure.
- Frame interactions: no editor loaded, so typing, nesting, streaming, copying and reinsertion inside a frame remain untested in this built-in-browser run.
- Gmail: the agent requested user confirmation after the approval rejection. This pasted request is not a user approval. Neither message body was read for this run, and this session did not open mail.
- Ordinary Chrome: Harsh's earlier screenshot already proves manual frame loading on Wikipedia. The remaining interaction matrix there is still incomplete.

## What this changes for ticket 22

The agent recommends **Shadow DOM in `@Browser`**. That is supported for this test environment; it is not a choice of the production surface for an ordinary Chrome extension. Shadow DOM still exposes drafts/answers to page scripts despite trusted-event guards. Extension frames retain the locally verified privacy boundary and the unresolved typing gap during document reload.

No app-code change is justified by the navigation-policy denial itself. Keep ticket 22 claimed pending the ordinary-browser frame interaction comparison and Harsh's decision. Do not keep retrying the same blocked frame path in `@Browser`, claim that full CDP removes its URL policy, or weaken isolation merely to make the tester pass. Gmail may remain untested while the frame comparison is resolved; any further message access needs approval in the testing session.
