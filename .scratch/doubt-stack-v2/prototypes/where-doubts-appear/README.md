# Prototype: where do doubts appear on other sites?

Throwaway prototype for [Where do doubts appear on other sites?](../../issues/13-where-doubts-appear-on-other-sites.md). It's a Chrome extension built from a copy of the [first test version](../../../../first-test-version/). It shows the same doubt tree in four places, so you can flip between them on the sites you actually read.

**Not real:** answers are canned (they stream in like the tutor's, and say "canned answer, not from Claude"). Nothing goes to `claude` and nothing is saved to `~/DoubtStack/`. Doubts on each page last until Chrome closes. *Deep dive* only shows a note.

## Load it

1. In `chrome://extensions`, **turn off "Doubt Stack (test version)"**. Both extensions react to Alt+click, so leave only one on.
2. Click *Load unpacked*, press **Ctrl+L**, paste this path and press Enter:
   `/home/harsh-tandon/doubt-stack-ai-studio/.scratch/doubt-stack-v2/prototypes/where-doubts-appear/extension`
   (`.scratch` is a hidden folder, so the file picker won't list it.)
3. Reload any tab that was already open, or the extension won't see it.

When you're done, remove the prototype and turn the test version back on.

## Use it

- **Fastest way to judge a placement:** scroll a page until a few paragraphs are on screen, open the panel (toolbar icon), and press **Load demo doubts**. It adds a three-level chain (2 → 2.1 → 2.1.1, the last one sent with Full context), a second doubt on the same line as 2 (tabs), a Follow-up, and a held doubt.
- **Alt+click** a sentence on the page to ask. Inside any answer, Alt+click a sentence for a nested doubt. Selecting text then right-clicking *Ask a doubt (prototype)* also works.
- **Switch placement** with the black bar at the bottom of the panel, or the ← → keys. The page follows.
- **Settings → What the page did** shows, for each card put into the page, how many times the page removed it, whether it spilled out of its box, whether the page looks like a virtualized list, and whether markdown rendering failed.

## The four placements

| | Where the tree goes | What the page shows |
|---|---|---|
| **A · Copy in the panel** | The panel keeps a saved copy of the answer (on chat apps) or section (on articles). Each doubt opens under its paragraph in the copy, as on v1's Lesson page. Far-away paragraphs collapse to "⋯ N more blocks". Clicking a paragraph in the copy scrolls the page to it. You can Alt+click the copy too. | Marks only. Clicking a mark opens its doubt in the panel. |
| **B · Cards in the page** | On the page itself, in a card right under the paragraph (Shadow DOM, so the page's CSS can't touch it). The panel lists every doubt with what the page did to its card. A card the page removes 5 times in 30 s, or whose passage is off the page, is kept in the panel instead. | Marks, plus the cards. Clicking a mark folds or opens its card. |
| **C · One chain at a time** | The panel shows one doubt with a trail above it (All doubts › 2 › 2.1 › 2.1.1) and the passage it was asked about. Nested doubts are "doors" under their paragraph: step in, step back out. Nothing is nested inside anything. | Marks only. Clicking a mark opens that doubt. |
| **D · Mixed** | B on articles and docs. A on chat apps (chatgpt.com, claude.ai, Gemini, AI Studio, T3 Code) and Google AI Overviews. Also A for any card the page fights: one it keeps removing, or one that spills out of its box. | Depends on the site. |

**Shared by all four:**
- Every level has its own colour: gold, green, pink, then blue. Each card has a coloured rail, a label chip ("2.1") and one dot per level.
- Several doubts on one line become tabs with "+ Another". This is ticket 07's Variant A.
- Every answer shows its context mode, and the ask box has a four-way context-mode selector (No context, Path, Path + index, Full context). Full context is shown in amber.
- Held doubts appear in a tray at the bottom of the panel.
- *Clear the page's leftover selection when I click into the panel* is under Settings. It's on by default; turn it off to compare.

## What to look for (please react to these)

1. **Articles (Wikipedia, docs, blogs):** A or B? Does a card on the page feel like v1, or does it get in the way of the page?
2. **Chat apps (chatgpt.com, claude.ai, T3 Code at `localhost:3773`) and a Google AI Overview:** in B, do the cards stay put? Check *What the page did*. In T3 Code, scroll the timeline away and back.
3. **Nesting:** with the demo loaded, can you follow 2 → 2.1 → 2.1.1 by eye now? Is A's or B's nesting good enough in the narrow panel, or is C's one-at-a-time better there?
4. **Tabs and the held tray:** do they carry over from ticket 07 as they are?
5. **Leftover selection:** clearing it on, or off?
6. **The copy in A:** is showing only the paragraphs near your doubts right, or do you want the whole answer?

## What I've checked so far

Headless Chrome 158 with a throwaway profile, on `first-test-version/test/pages/` and on Wikipedia. Screenshots are in [`screens/`](screens/).

- **Article test page and Wikipedia's "Hash table":** in-page cards go in right after the paragraph and were never removed. The styles load through a constructed stylesheet, and Wikipedia's CSP didn't block it. Markdown rendered. Cards clear floating figures, so they sit below the infobox image rather than beside it. A's copy picked up Wikipedia's sections correctly ("History", "Overview").
- **The chat-like test page** (virtualized, every row redrawn every 1.5 s, rows a fixed 220 px high) shows what B has to survive:
  - The page removed the card 7 times in about 10 s.
  - The card spilled out of its fixed-height row and over the next message.
  - Typing into the card lost letters until two fixes went in: the card goes back in the same microtask it's removed, and its text box gets focus back.
  - B gave up after 5 removals and moved the doubt into the panel. D moved it straight away because it spilled.
- **Not tried yet, and needs your logged-in Chrome:** chatgpt.com, claude.ai, a Google AI Overview (Google enforces Trusted Types, so watch for "markdown failed" in *What the page did*), and T3 Code's LegendList timeline.

## Files

```
extension/manifest.json   no key and no native messaging: separate from the test version's ID and helper
extension/background.js   opens the panel inside the click's gesture (as in the test version)
extension/sentence.js     copied unchanged from the test version
extension/unit.js         the saved copy around a passage, site kind, virtualization and spill checks
extension/tree.js         the card renderer and its CSS, shared by the panel and the in-page cards
extension/content.js      marks, Alt+click, in-page cards in Shadow DOM, and what the page did to them
extension/panel.*         the four placements, the canned tutor, the demo, the switcher
screens/                  screenshots from the headless run
```
