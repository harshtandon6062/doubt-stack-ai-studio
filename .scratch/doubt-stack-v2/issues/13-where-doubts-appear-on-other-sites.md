# Where do doubts appear on other sites?

Type: prototype
Status: resolved
Blocked by: 09
Map: [Doubt Stack v2](../map.md)

## Question

On someone else's page (an article, a ChatGPT or Claude.ai thread, a Google AI Overview, T3 Code), where does the doubt tree show, and how does it keep v1's feel of a doubt opening right under its paragraph?

Candidates:
- **Side panel with a copy.** The page marks the sentence. Chrome's side panel shows a saved copy of the passage or answer, with doubts nested inline under its paragraphs, as on the Lesson page. Clicking the mark scrolls the panel, and the panel scrolls the page when the passage is still there.
- **Cards inside the page.** Cards in a Shadow DOM (or an extension iframe) right under the paragraph, falling back to the side panel on virtualized pages. Risks: the host's React removes them when it re-renders that part of the page; Google's CSP and Trusted Types; virtualized lists.
- **Mixed.** Inline on static pages (articles, docs), the side panel on chat apps.

Constraints: the user sets the side panel's width, not the extension, and it is narrow by default, so three levels of nesting must still read well. [Where questions appear](07-where-questions-appear.md) chose Variant A (inline stacked tabs plus a held tray) for the Lesson page; say whether that carries into the panel. The extension from [First test version: does the platform work end to end?](12-first-test-version.md) can host the prototype if it exists by then.

## Answer

**Cards in the page are the default. The side panel takes over a card only when the page won't keep it, or when Harsh chooses the panel.** He decided this on 29 Nov 2026 after using [the prototype](../prototypes/where-doubts-appear/README.md) on claude.ai, ChatGPT, Gmail and other pages.

1. **Default: a card right under the paragraph, on the page itself.** It sits in a Shadow DOM host after the block. Inside an `li`, it goes before any nested list. Nested doubts open inside the card, under the paragraph of the answer they were asked about. This keeps v1's feel. Harsh found no page where the cards failed, ChatGPT and claude.ai included.
2. **A card moves to the panel by itself when:**
   - the page removes it 5 times in 30 s;
   - it spills out of the box around it (a fixed-height row in a virtualized list);
   - its passage isn't on the page right now (the row is unmounted, or the answer was regenerated);
   - the page is a canvas such as Google Docs, where nothing can be placed.

   A Setting also puts every doubt in the panel.
3. **The panel's layout is a Setting with three choices.** Harsh wants all three. Whether all three ship in v2 is for [Which features are in v2?](10-feature-list.md).
   - **References** (the default, Harsh's idea, close to how the first test version's panel worked): no copy of the page's text. Each doubt card is headed by its quote. Clicking the quote scrolls the page to the highlighted passage. Nested doubts open inside the card, as on the page. If the passage is gone from the page, the card shows the saved paragraph under the quote. It works where a copy can't be made (Google Docs) or looks odd (HTML email). The default is Claude's pick, because it works everywhere; Harsh didn't choose one.
   - **Copy** (the prototype's A): a saved copy of the answer or section, with doubts under their paragraphs. It looked good on claude.ai.
   - **One chain at a time** (the prototype's C): one doubt with a trail above it; nested doubts are doors you step into.
4. **Kept as built in the prototype.** Harsh didn't comment on these:
   - one colour per level (gold, green, pink, blue), shown as each card's rail, a label chip and one dot per level;
   - tabs plus "+ Another" for several doubts on one line;
   - the held-doubt tray;
   - the context-mode selector, and the mode tag on every answer;
   - clearing the page's leftover selection when he types in the panel (on, with a Setting to turn it off).

**For the spec:**
- **When the page removes a card, put it back at once.** Do it in the same microtask the removal is observed, and give its text box focus back. Otherwise keystrokes land on the page.
- **Stop keyboard and mouse events at the card's shadow root.** Otherwise ChatGPT sends typing to its own composer.
- **Card styles:** load them as a constructed stylesheet. That worked past Wikipedia's security policy. Match the card's theme to the page's background colour, not to the OS setting.
- **Saved copy:**
  - Read HTML email's layout tables as paragraphs, not as data tables. Gmail's copy came out as monospace "a | b" rows.
  - Drop citation chips. claude.ai's chips came out as "claude ▯".
- **Google Docs:** text can't be selected, because Docs draws on a canvas. This is the known case from [Which platform?](09-platform.md) and [Context beyond the page](14-context-beyond-the-page.md): a snip box for the anchor, text from the export link, and the doubt in the panel.
- **Still to check on Harsh's Chrome:** listed under Comments.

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

### Remaining checks for cards in the page (29 Nov 2026)

These are the cases the prototype hasn't been tried on. Each one either confirms the default or shows where the automatic fallback has to take over. *Settings → What the page did* shows removals and spills.
- T3 Code's timeline (a virtualized list): ask, scroll far away and back. A fresh Chrome profile needs pairing, so only Harsh's Chrome can check it.
- A Google AI Overview: Google enforces Trusted Types, and the Overview is rebuilt on every visit.
- A doubt on a ChatGPT or claude.ai answer that is still being written.
- Switching chats and back, reloading, and regenerating or editing an answer that has a doubt.
- A long ChatGPT thread, and Gemini.
- Gmail and GitHub (a README and a PR diff) with cards in the page.
