# Keep live inline cards isolated and preserve their state in the panel

Type: task
Status: out of scope (build ticket for after the spec)
Blocked by: 10, 17, 22
Map: [Doubt Stack v2](../map.md)

## Task

Implement the in-page placement and side-panel fallback from [ticket 13](13-where-doubts-appear-on-other-sites.md) before putting real questions and answers in the page. The placement prototype demonstrated the interaction with canned answers. Real tutor content needs an extension-owned surface, such as an extension-origin frame, and must retain the same state when its placement changes.

## Acceptance checks

- Real questions, answers, and drafts render in an extension-owned surface separate from the host page. Tool approval controls stay in extension-owned UI.
- A card moves to the panel when the page repeatedly removes it, it spills out of its container, or its passage is missing. The panel also works for unsupported surfaces such as canvas content and code editors.
- Moving a card preserves the typed draft or streaming answer and does not start another Turn. Switching tabs keeps the draft with its original Source.
- A virtualized passage can disappear and return without losing its doubt. If the answer was replaced and the original passage cannot be matched confidently, the panel shows the doubt against its saved copy.
- Verify with a fake tutor on ordinary pages, a clipped row, and a page that replaces content. Retain the site-specific cases from ticket 13 for the live check.

## Comments

### Ruled out of the map's route, 30 Nov 2026

This is implementation work, and the map is planning only: a task belongs on it only when it unblocks a decision, and this one doesn't. It moves to the map's Out of scope as the first build ticket after `/to-spec`. Whether live cards use a Shadow DOM block (ticket 13's prototype) or an extension-owned frame (this ticket's suggestion, to keep real answers and the Allow/Deny controls away from page scripts) is a decision, so it's [ticket 22](22-card-surface.md) on the map's route, not something to leave to the spec.
