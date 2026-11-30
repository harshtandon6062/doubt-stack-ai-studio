# Keep live inline cards isolated and preserve their state in the panel

Type: task
Status: open
Blocked by: 10, 17
Map: [Doubt Stack v2](../map.md)

## Task

Implement the in-page placement and side-panel fallback from [ticket 13](13-where-doubts-appear-on-other-sites.md) before putting real questions and answers in the page. The placement prototype demonstrated the interaction with canned answers. Real tutor content needs an extension-owned surface, such as an extension-origin frame, and must retain the same state when its placement changes.

## Acceptance checks

- Real questions, answers, and drafts render in an extension-owned surface separate from the host page. Tool approval controls stay in extension-owned UI.
- A card moves to the panel when the page repeatedly removes it, it spills out of its container, or its passage is missing. The panel also works for unsupported surfaces such as canvas content and code editors.
- Moving a card preserves the typed draft or streaming answer and does not start another Turn. Switching tabs keeps the draft with its original Source.
- A virtualized passage can disappear and return without losing its doubt. If the answer was replaced and the original passage cannot be matched confidently, the panel shows the doubt against its saved copy.
- Verify with a fake tutor on ordinary pages, a clipped row, and a page that replaces content. Retain the site-specific cases from ticket 13 for the live check.
