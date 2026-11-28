# Where do doubts appear on other sites?

Type: prototype
Status: open
Blocked by: 09
Map: [Doubt Stack v2](../map.md)

## Question

On someone else's page (an article, a ChatGPT or Claude.ai thread, a Google AI Overview, T3 Code), where does the doubt tree show, and how does it keep v1's feel of a doubt opening right under its paragraph?

Candidates:
- **Side panel with a copy.** The page marks the sentence. Chrome's side panel shows a saved copy of the passage or answer, with doubts nested inline under its paragraphs, as on the Lesson page. Clicking the mark scrolls the panel, and the panel scrolls the page when the passage is still there.
- **Cards inside the page.** Cards in a Shadow DOM (or an extension iframe) right under the paragraph, falling back to the side panel on virtualized pages. Risks: the host's React removes them when it re-renders that part of the page; Google's CSP and Trusted Types; virtualized lists.
- **Mixed.** Inline on static pages (articles, docs), the side panel on chat apps.

Constraints: the user sets the side panel's width, not the extension, and it is narrow by default, so three levels of nesting must still read well. [Where questions appear](07-where-questions-appear.md) chose Variant A (inline stacked tabs plus a held tray) for the Lesson page; say whether that carries into the panel. The extension from [First test version: does the platform work end to end?](12-first-test-version.md) can host the prototype if it exists by then.
