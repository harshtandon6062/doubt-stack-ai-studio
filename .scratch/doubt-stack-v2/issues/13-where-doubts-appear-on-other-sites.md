# Where do doubts appear on other sites?

Type: prototype
Status: claimed
Blocked by: 09
Map: [Doubt Stack v2](../map.md)

## Question

On someone else's page (an article, a ChatGPT or Claude.ai thread, a Google AI Overview, T3 Code), where does the doubt tree show, and how does it keep v1's feel of a doubt opening right under its paragraph?

Candidates:
- **Side panel with a copy.** The page marks the sentence. Chrome's side panel shows a saved copy of the passage or answer, with doubts nested inline under its paragraphs, as on the Lesson page. Clicking the mark scrolls the panel, and the panel scrolls the page when the passage is still there.
- **Cards inside the page.** Cards in a Shadow DOM (or an extension iframe) right under the paragraph, falling back to the side panel on virtualized pages. Risks: the host's React removes them when it re-renders that part of the page; Google's CSP and Trusted Types; virtualized lists.
- **Mixed.** Inline on static pages (articles, docs), the side panel on chat apps.

Constraints: the user sets the side panel's width, not the extension, and it is narrow by default, so three levels of nesting must still read well. [Where questions appear](07-where-questions-appear.md) chose Variant A (inline stacked tabs plus a held tray) for the Lesson page; say whether that carries into the panel. The extension from [First test version: does the platform work end to end?](12-first-test-version.md) can host the prototype if it exists by then.

## Comments

### Feedback from using the first test version, 29 Nov 2026

Harsh used [the first test version](12-first-test-version.md) (side panel only) on chatgpt.com, claude.ai, a Google AI Overview, T3 Code, Wikipedia and Gmail:
- The panel looks plain.
- Nesting (3 → 3.1 → 3.1.1) is hard to follow by eye. Each level needs its own colour, indentation or design.
- Text selected on the page stays highlighted in blue after he clicks into the panel. That's the browser's own selection, not a mark, but on claude.ai it looks like one. One option is to clear any leftover page selection when he starts a doubt in the panel; the catch is that it would also drop a selection he made on purpose. Not decided.
- His v2 prototype in AI Studio Build mode labels each doubt with its context mode ("Path + index", "Full context") and offers a "Deep dive" action.

### Prototype built, 29 Nov 2026 (waiting for Harsh's reaction)

A throwaway Chrome extension in [`prototypes/where-doubts-appear/`](../prototypes/where-doubts-appear/README.md) shows the same doubt tree in four places, switched from a bar at the bottom of the panel:
- **A · Copy in the panel:** a saved copy of the answer or section, with doubts under their paragraphs, as on v1's Lesson page.
- **B · Cards in the page:** Shadow DOM cards right under the paragraph, with the panel as an outline and a fallback.
- **C · One chain at a time:** the panel shows one doubt with a trail; nested doubts are doors.
- **D · Mixed:** B on articles; A on chat apps, AI Overviews and any card the page fights.

All four share per-level colours, tabs for several doubts on one line, the context-mode selector and tag, a held tray, and a setting that clears the page's leftover selection. Answers are canned and nothing is saved. **Load demo doubts** builds a three-level chain on any page.

Checked in headless Chrome 158 (screenshots in the prototype's `screens/`):
- **Article test page and Wikipedia:** in-page cards stay put, styles load past Wikipedia's CSP, and the copy picks up sections correctly.
- **A virtualized test page that redraws its rows every 1.5 s:** the page removed the card 7 times in 10 s, and the card spilled out of its fixed-height row. Typing into the card lost letters until the card was put back in the same microtask and its focus restored. B moved the doubt to the panel after 5 removals; D moved it at once because it spilled.

Still needed from Harsh, on his logged-in Chrome: chatgpt.com, claude.ai, a Google AI Overview (Trusted Types) and T3 Code, plus answers to the six questions in the prototype's README.
