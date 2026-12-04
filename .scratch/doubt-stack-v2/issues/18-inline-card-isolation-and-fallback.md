# Build live Shadow DOM cards and preserve their state in the panel

Type: task
Status: out of scope (build ticket for after the spec)
Blocked by: 10, 17, 22
Map: [Doubt Stack v2](../map.md)

## Task

Implement the in-page placement and side-panel fallback from [ticket 13](13-where-doubts-appear-on-other-sites.md), using the surface choice from [ticket 22](22-card-surface.md): Shadow DOM for inline questions, answers and drafts, with real tool approvals in extension-owned panel UI. Keep the same state when placement changes. The comparison and placement prototypes use canned answers; they are evidence, not the production implementation.

## Acceptance checks

- Offer Doubt Stack on any site where Chrome permits extension access, without a Doubt Stack site allowlist or starter-site restriction. Respect browser permissions and use the existing panel fallback when an inline card cannot work. Do not make additional security hardening a prerequisite for this implementation.
- Inline questions, answers and drafts render in Shadow DOM. Treat rendered text as readable and changeable by host-page scripts; style isolation and trusted-event checks do not make it private. The existing panel option remains available for content that should stay out of the page.
- Real tool requests and their Allow/Deny controls render in extension-owned panel UI. An inline card can direct Harsh there, but cannot grant approval. Bind the decision to the authoritative pending request through extension/runtime messaging; never accept approval from page DOM, a window message or a mock inline button.
- Keep the authoritative Lesson/Turn/draft model in extension/helper state, separate from page DOM. Do not attach credentials, extra saved context or other Lessons as hidden DOM payloads. Host DOM edits must not overwrite saved answers or grant tool permissions.
- A card moves to the panel when the page repeatedly removes it, it spills out of its container, or its passage is missing. The panel also works for unsupported surfaces such as canvas content and code editors.
- Moving a card preserves the typed draft or streaming answer and does not start another Turn. Switching tabs keeps the draft with its original Source.
- A virtualized passage can disappear and return without losing its doubt. If the answer was replaced and the original passage cannot be matched confidently, the panel shows the doubt against its saved copy.
- Verify with a fake tutor on ordinary pages, a clipped row, and a page that replaces content. Retain the site-specific cases from ticket 13 for the live check.

## Comments

### Ruled out of the map's route, 30 Nov 2026

This is implementation work, and the map is planning only: a task belongs on it only when it unblocks a decision, and this one doesn't. It moves to the map's Out of scope as the first build ticket after `/to-spec`. Whether live cards use a Shadow DOM block (ticket 13's prototype) or an extension-owned frame (this ticket's suggestion, to keep real answers and the Allow/Deny controls away from page scripts) is a decision, so it's [ticket 22](22-card-surface.md) on the map's route, not something to leave to the spec.

### Surface decided, 4 Dec 2026

[Ticket 22](22-card-surface.md) is resolved: use Shadow DOM inline cards to reduce the frame-specific resizing, runtime and focus integration costs observed in the prototype. Harsh reports equivalent behavior on other sites and accepts the remaining frame-streaming flicker; it is not fixed. This amends the earlier requirement that all real content be isolated from page scripts. Real tool approval controls remain in extension-owned panel UI. Keep the existing placement, Source/state preservation and fallback acceptance checks. This ticket remains implementation work for after the spec.

### Any-site support confirmed, 4 Dec 2026

Harsh explicitly chooses Shadow DOM without a site allowlist: make it work on any site first, then improve security later. Carry that scope into the implementation and spec; no allowlist ticket is required. This changes site scope, not the already-decided tool-approval flow or helper/tool restrictions.
