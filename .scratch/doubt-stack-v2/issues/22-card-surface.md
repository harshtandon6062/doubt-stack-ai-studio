# Live cards: a Shadow DOM block or an extension-owned frame?

Type: prototype
Status: claimed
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
