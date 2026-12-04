# Live cards: a Shadow DOM block or an extension-owned frame?

Type: prototype
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

The card under a paragraph will hold real questions, answers, drafts and the Allow/Deny controls for tool calls. What should it be built from?

- **A Shadow DOM block in the page**, as [ticket 13](13-where-doubts-appear-on-other-sites.md)'s prototype built it. It sizes and scrolls with the page for free and worked on every page Harsh tried. But it runs inside the page: the page's own scripts can read the answers and click the controls. Checking `event.isTrusted` on clicks and keystrokes blocks scripted clicks, but not reading.
- **An extension-owned frame** (an extension-origin iframe), as [ticket 18](18-inline-card-isolation-and-fallback.md) suggests. The page can't see inside it or click in it. But the frame has to tell the page its height as the answer streams, keyboard focus and Esc have to cross the frame boundary, a text selection can't run from the page into it, and a strict page Content-Security-Policy might refuse to load it.

Build a throwaway version of the frame card, reusing the ticket 13 prototype's extension, and try it on claude.ai, ChatGPT, Gmail, Wikipedia and a claude.ai artifact (a page inside a frame). Settle:

1. Does the frame load on all of them, or does a page's policy block it?
2. Does it resize smoothly while a long answer streams, without the page jumping?
3. Do typing, Esc, Tab and copying text out of the answer feel the same as in the Shadow DOM card?
4. Does it survive the page removing and re-adding it (ticket 13's put-it-back rule)?
5. Is the frame's extra isolation worth what it costs, or does Shadow DOM plus trusted-event checks do?

A mixed answer is allowed, for example the frame only for the parts that hold answers and controls. The decision goes to the spec; [ticket 18](18-inline-card-isolation-and-fallback.md) builds it after `/to-spec`.

## Comments

### Frame comparison built, 30 Nov 2026 — awaiting live comparison

Prototype and loading instructions: [card-surface/README.md](../prototypes/card-surface/README.md). It reuses ticket 13's sentence finder and renderer, with the same card switchable between Shadow DOM and an extension-origin frame. All content and approvals are canned; the test version is unchanged.

The [recorded browser probes](../prototypes/card-surface/observations.json) on Chrome 158 establish:

- The frame's draft is unreadable from the page; the Shadow DOM draft is readable despite trusted-event guards. Forged page messages did not trigger the frame's mock approval. Trusted clicks worked.
- The strict-CSP/Trusted Types fixture, a nested `srcdoc` fixture, and live Wikipedia loaded the frame. This does not establish compatibility with the remaining signed-in sites.
- Streaming height updates keep the fixture's visible paragraph below the card steady, and final content and frame heights match. Nested doubts, Esc, Tab within the frame and a selected-text copy event worked.
- Removing and immediately reinserting the iframe reloads its document. Draft and answer state survive in the isolated content script, but `_during_reload` became `ring_reload`: three keystrokes reached the page before frame focus returned. The same-microtask put-it-back rule is insufficient for uninterrupted frame typing.

**Provisional recommendation:** extension frames for private drafts, answers and tool controls, with a runtime-only bridge. Use panel fallback for pages that remove cards; revisit the five-removals threshold in ticket 18. Do not promise continuous focus from reinsertion.

**Still needed:** Harsh's comparison on claude.ai, ChatGPT, Gmail and a real claude.ai artifact, especially typing during page redraws, Tab across the frame boundary and copying/pasting. Browser access reported `The browser access host is unavailable`, so no signed-in checks were attempted. The ticket remains claimed, not resolved; the recommendation has not been accepted as the spec decision.

### Live report and prototype fixes, 2 Dec 2026

Harsh supplied the [Codex browser-agent report](../prototypes/card-surface/live-browser-report-2026-12-02.md). Frames stayed loading on Wikipedia, an existing Claude conversation, Gmail plain email, an HTML newsletter and inside a Claude artifact. Shadow DOM loaded on all five. ChatGPT was inaccessible to that browser, not tested. Shadow DOM editing worked; Wikipedia nested/long streaming and scroll recovery worked. Copying was inconclusive because the browser session clipboard was empty. The newsletter attached after its containing table, an existing placement limitation. The browser agent recommended Shadow DOM first; Harsh has not separately chosen that as the v2 decision.

The reported Shadow DOM Remove-button focus bug was reproduced exactly: `Fresh draft` plus immediate `xyz` remained `Fresh draft`, unfocused. The button took focus before the snapshot. Fixed by remembering the prior editor and caret for that probe action, and restoring the correct input instead of always focusing the first draft. Targeted checks now pass twice for immediate typing, plus page-driven removal with a middle caret and removal in a Follow-up input.

Fresh local frames loaded. A controlled browser probe delayed only the host's connection registration: the card arrived first, and the old worker never signalled ready. Fixed the worker to signal ready in either connection order. Both orders pass locally. **This reproduces the same loading symptom, but no live trace proves it caused the browser agent's failures.** The prototype now displays connection-stage diagnostics and a frame startup message for the narrow retry.

The [2 Dec full recorder results](../prototypes/card-surface/observations-2026-12-02.json) still show the frame's privacy boundary, working local CSP/nested-frame fixtures and live Wikipedia, and stable reading position. The frame's separate reload typing gap remains: three keys went to the page during recovery. That gap is not fixed by these changes.

**Next check:** reload the extension and Wikipedia, check whether the frame now connects, and confirm `Fresh draftxyz` stays focused after Shadow DOM's Remove button. If frames still stall, copy the new status before continuing. Keep this ticket claimed pending the corrected live comparison and Harsh's surface decision.

### Version 0.0.2 retry and manual check, 3 Dec 2026

Harsh supplied a second browser-agent report: Wikipedia frames still timed out on two fresh paragraphs. Both reported `Host connected: yes; frame load event: yes; card connected: no`, followed by `Runtime port disconnected` and `Host connected: no`. The interiors stayed blank and the browser agent could not access the extension Errors panel. Shadow DOM recovery passed three times with `Fresh draftxyz` and once with the caret before `draft` (`Fresh xyzdraft`), all focused. Chrome was reported as **158.0.8127.88**, the same version used locally.

Then Harsh tried Alt+click himself. His [screenshot](../prototypes/card-surface/screens/manual-frame-wikipedia-2026-12-03.png) shows a working **Extension frame** on Wikipedia, with `Frame loads 1`, runtime connected, the captured sentence in a quote, and the draft/controls rendered. This establishes manual loading, not the remaining typing/streaming/copying/recovery checks. The browser-agent failure remains an unexplained discrepancy between runs; it does not establish a general frame, Wikipedia or Chrome incompatibility.

The [startup recorder](../prototypes/card-surface/startup-recheck.mjs) also loaded the frame after fresh DevTools install, `runtime.reload` and with strict page CSP ([results](../prototypes/card-surface/startup-observations.json)). No further frame fix is claimed. An ordinary browser-restart attempt without reinstalling the DevTools-loaded extension had no injected shell, so that result was a different setup failure and was ruled out.

Harsh noticed that his original sentence was not highlighted. That is expected in this reduced prototype: it stores/captures the Anchor and displays its quote, but does not register a source highlight. It is not a consequence of extension-frame isolation or a change to the v2 source-mark decision.

**Remaining:** compare the working frame's interactions on the real sites and choose the surface. Do not repeat Shadow DOM's now-confirmed focus check or treat the browser-agent loading failure as a reason to ship Shadow DOM by itself.

### Built-in browser report: frame navigation blocked by Browser Use policy, 3 Dec 2026

Harsh supplied a [new report from the desktop app's built-in `@Browser`](../prototypes/card-surface/inbuilt-browser-report-2026-12-03.md), Chromium **158.0.8127.89** by Client Hints, with full CDP mode enabled. The supplied manifest was 0.0.2 and live UI was verified; the installed manifest was not exposed.

**Concrete frame blocker:** tab-scoped CDP reported `Page.navigationBlocked` with `Blocked browser navigation by Browser Use URL policy` for the extension-origin `/card.html` subframe, then `Network.loadingFailed` with `net::ERR_ABORTED` and `canceled: true`. The child stayed `about:blank`. This is a tool-policy rejection before the card runs, not evidence of a Wikipedia/Claude/ChatGPT site CSP or card handshake failure. It was observed on Wikipedia, Claude, ChatGPT and inside a Claude artifact. Full CDP mode did not remove that restriction in the tested session; raw Input commands, target attachment and worker inspection were also unavailable. This diagnosis is specific to the new built-in-browser run; the earlier Chrome connector had no matching trace.

**Shadow DOM:** loaded under the intended passage on all four accessible surfaces. Editing, Tab/Shift+Tab, Esc, canned/nested answers and site-composer isolation worked. All eight forced recovery checks preserved exact draft text, caret and focus, including a middle caret. Scroll-away/back preserved state on Wikipedia, Claude and ChatGPT; only a short artifact scroll was verified. Mock Allow/Deny worked.

**Limits:** copying stayed inconclusive because the browser's virtual clipboard was empty. Automatic approval review rejected opening Gmail message bodies, so plain-email/newsletter checks are untested in this run; the agent's pasted request for approval is not approval from Harsh. Streaming and Stop worked in Shadow DOM, but stable reading position below a growing card is not established: ChatGPT's following paragraph moved down 291 px at a fixed scroll offset, and Wikipedia's following paragraph left the viewport.

The agent recommends Shadow DOM **in `@Browser`**. That is an environment-specific fallback, not a settled surface decision for v2's ordinary Chrome extension. Harsh already demonstrated manual frame loading on Wikipedia; frame typing, streaming, copying and recovery on the real sites still need comparison. Preserve the privacy and frame-reload tradeoff. Keep this ticket claimed; no extension-code patch or navigation-policy bypass is justified by this denial.

### Manual Wikipedia results: idle disconnect and streaming flicker, 4 Dec 2026

Harsh tested the working frame in ordinary Chrome. **Copy/paste matched**, and **both frame removal checks passed** at the end and middle caret positions. These are manual timing results; the earlier faster automated frame-reload gap remains evidence too.

Two actual frame issues remain: after roughly 30 seconds it disconnected and erased the editor ([screenshot](../prototypes/card-surface/screens/manual-idle-disconnect-2026-12-04.png)); during streaming the page felt stuck and flickered. These are separate from `@Browser`'s extension-URL policy denial.

A raw Chrome probe with no worker debugger reproduced the disconnect after 36 seconds ([before-fix result](../prototypes/card-surface/frame-idle-before-fix.json)). Chrome's worker idle lifecycle explains the timing: an idle open port does not keep the worker alive. The old endpoints treated disconnection as fatal. **Candidate 0.0.3** reconnects both ports without discarding the iframe editor, retains local draft/caret on resume, queues actions through the gap, and distinguishes worker restart from document replacement. Focused callback/connection-order checks pass.

**Limits:** the full after-fix browser idle test is not verified: subsequent Chrome launches stopped answering even basic debugging/blank-page requests. Streaming passed a short synthetic control but the real Wikipedia flicker is not reproduced locally and no streaming fix is claimed. [Detailed evidence, candidate changes and retest](../prototypes/card-surface/manual-idle-report-2026-12-04.md).

**Next:** reload candidate 0.0.3; leave a typed frame idle for 45 seconds and then ask a canned doubt. Clarify whether the flicker happens while scrolling through the answer or while stationary below it. Keep this ticket claimed; no final surface choice yet.

### Idle fix confirmed; fast-scroll correction in 0.0.4, 4 Dec 2026

Harsh confirms that the roughly 30-second error is fixed. The local browser environment recovered, and the actual frame also passed a **36-second idle check** without a worker debugger: the worker target changed, the iframe document remained, its exact draft survived and additional trusted input worked. [After-fix result](../prototypes/card-surface/frame-idle-observations.json). This supersedes the earlier after-fix verification limit, while preserving its history.

Harsh clarified the streaming trigger: growth initially goes down normally; a fast scroll to the answer's bottom can pin that edge, make growth go upward and flicker both this card and cards below it. The old resize code treated any visible sliver of the following paragraph as evidence that the reader had left the answer. A browser regression reproduced **2,329 px of forced scrolling** as the frame grew by the same amount. On pages with smooth scrolling, repeated animated corrections also lagged behind streaming; a stationary paragraph drifted 1,291 px.

**Version 0.0.4** waits until the card's bottom passes the viewport's middle reading line before preserving content below it. While the reader is still inside the answer, growth pushes later content downward. When compensation is needed, it explicitly uses instant scrolling so the host page's smooth-scrolling rule cannot restart an animation for every chunk. No page-wide scrolling styles or privacy boundary changed.

Real Chrome 158.0.8127.88 checks pass: two actual cards on Wikipedia, a two-card smooth-scrolling fixture, and stationary reading below a growing card on that fixture. The Wikipedia frame grew 3,280 px with **zero forced page scrolling** after the fast gesture; the stationary paragraph on the fixture stayed within 0 px. These are short geometry regressions, not proof that Harsh's visible flicker is eliminated on every page. [Diagnosis, raw evidence and narrow retest](../prototypes/card-surface/stream-scroll-report-2026-12-04.md).

**Next:** reload extension 0.0.4 and Wikipedia, then repeat the fast-scroll gesture with a second card below the streaming one. Copying, removal and idle checks need no repetition for this report. Keep ticket 22 claimed pending that observation, the remaining site comparison and Harsh's surface choice.

### Wikipedia streaming fix confirmed manually, 4 Dec 2026

In response to the version 0.0.4 fast-scroll retest request, Harsh confirmed: **"yes it's fixed"**. The reported Wikipedia streaming flicker is now manually confirmed fixed, alongside the already-confirmed idle disconnect fix. This completes that narrow retest; no further Wikipedia copying, idle or end/middle-caret removal repetition is requested.

The remaining frame interaction comparison on Claude, ChatGPT, Gmail and a real Claude artifact, the previously observed fast frame-reload typing gap, and the final surface decision are separate. This confirmation does not establish new results on those sites or choose the surface. Keep ticket 22 claimed pending the remaining comparison and Harsh's choice. [Updated streaming report](../prototypes/card-surface/stream-scroll-report-2026-12-04.md).

### Final feedback and delegated surface choice, 4 Dec 2026

Harsh corrected the previous confirmation: the streaming flicker **is not solved**, but he accepts it and does not consider it a blocker. The earlier manual-pass interpretation above is superseded; the automated geometry passes remain valid only for their measured scenarios. The idle-disconnect fix remains confirmed.

He reports that everything else works the same on the other sites, is comfortable with either surface, and delegates the choice: choose Shadow DOM if extension frames are likely to cause more issues; otherwise choose frames. This is broad manual feedback, not a new per-site automated test matrix. No further prototype flicker fix or comparison is required to make this decision.

### Explicit all-sites decision, 4 Dec 2026

Harsh: "i am going with showdow dom but i am keeping it working on any site because securiy is not  my priorigty right now, i want to make it work first then i will make it secure". Record Shadow DOM without a site allowlist as the v2 requirement. Security hardening is deferred rather than another prerequisite for the spec. The existing tool-approval flow and helper/tool restrictions are not changed by this card-surface and site-scope decision.

## Answer

**Use Shadow DOM for v2's inline questions, answers and drafts. Keep real tool approvals in the extension panel.**

**Site scope, explicitly confirmed by Harsh on 4 Dec 2026:** keep Doubt Stack available on any site where Chrome permits extension access, with no Doubt Stack site allowlist or starter-site restriction. Harsh chooses working functionality first and defers further security hardening; he accepts the page-readable inline-content tradeoff described below. This is his direct choice, superseding the earlier proposal to make Shadow DOM conditional on an allowlist. No separate allowlist/trust ticket or further frame comparison blocks the spec. Browser permission requirements, unsupported surfaces and the existing panel fallback still apply; supporting any site is not a claim that every page can host an inline card.

For this application, extension frames are likely to require more work to keep browser interactions reliable. The prototype needed a ready handshake in either connection order, port recovery after worker shutdown, asynchronous height reporting and scroll compensation. Actual frame document replacement also exposed a typing gap. Shadow DOM avoids the separate card document, frame-height bridge and frame-specific focus recovery. It still needs state recovery, event containment and panel fallback when the host page redraws or removes the card. This is an engineering judgment from the prototype, not a measured prediction of future bug counts.

The comparison settles the original questions:

1. **Loading:** frames work in ordinary Chrome, and Harsh reports equivalent behavior on the other sites. The built-in browser's extension-URL policy is a separate testing restriction, not evidence that those websites block frames. Shadow DOM loaded on the accessible agent-tested surfaces.
2. **Streaming:** the frame's geometry regressions pass, but the reported flicker remains and is accepted. Do not call it fixed or make another prototype-fix pass a prerequisite. Prefer the simpler page layout path in Shadow DOM; neither surface is promised flawless on every site.
3. **Typing and copying:** manual frame copying and end/middle-caret removal checks passed; Shadow DOM's focus recovery checks passed after its fix. Harsh reports no remaining interaction difference that changes his preference. Keep the earlier, tighter automated frame-reload typing loss in the evidence.
4. **Page removal:** both surfaces need authoritative state outside the rendered DOM and the panel fallback from ticket 13. Reinsert and restore the right editor/caret, but do not promise uninterrupted typing solely because reinsertion happens in one microtask.
5. **Isolation:** the frame's privacy boundary is real, but it does not win over Harsh's reliability preference for inline cards. This supersedes the earlier provisional frame recommendation and the blanket requirement in tickets 13/18 that all real card text be unreadable by the page.

**Privacy and approval boundary for the spec:** inline Shadow DOM text must be treated as readable and changeable by website scripts. Trusted-event checks and a closed shadow root are not a substitute for extension-origin isolation. Keep the authoritative Lesson/Turn/draft model in extension/helper state, expose no extra saved context or credentials as hidden page DOM, and use the existing panel option when content should stay out of the page. Real Allow/Deny controls and the tool request being approved render in extension-owned panel UI; an inline card can point there but cannot grant permission. The comparison prototype's mock inline approvals do not define the production approval flow. [MDN's Shadow DOM access model](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM#elementshadowroot_and_the_mode_option) and [Chrome's isolated-world model](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts#work_in_isolated_worlds) support this distinction; the prototype also demonstrated it directly.

Carry this decision into [ticket 18](18-inline-card-isolation-and-fallback.md) after `/to-spec`. Keep the switchable 0.0.4 prototype and raw reports as evidence; resolving this ticket does not implement v2 or require another prototype release.
