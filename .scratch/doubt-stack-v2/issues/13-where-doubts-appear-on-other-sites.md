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
- **The card's own layout rules need `!important` too.** The prototype's `:host { all: initial !important; … }` also wipes out the `clear`, `position`, `z-index` and `max-width` set later in the same rule. Use `display: flow-root !important`, so the card narrows beside a floating figure instead of running under it.
- **Don't take a block whole while it's still being written.** A paragraph that is still streaming is short, so the 140-character "short block" rule anchored the whole partial paragraph, half of the next sentence included. Anchor by sentence in a block that is still changing.
- **A page pinned to the bottom pushes a new card up off screen** (T3 Code on its last message). Scroll the card into view after it opens.
- **When a regenerated answer has the same sentence:** decide whether the doubt re-attaches to it. Today it would, silently, though the answer around it changed.
- **Pages inside frames (claude.ai artifacts):** the content script must run in every frame (`all_frames: true`, plus `match_origin_as_fallback: true` for `about:blank`, `srcdoc` and `blob:` frames). The right-click "Ask a doubt" must go to the frame it came from (`info.frameId`). The prototype has neither, so it can't read an artifact at all. Artifacts matter: v1 itself and Claude's line-by-line explainers live in them.
- **Code editors (LeetCode's Monaco; also CodeMirror and Ace):** never put a card inside one. The editor positions each line absolutely, so the card doesn't push the code down, and the code is drawn over the card. The editor also redraws its lines as you scroll or type, and Alt+click is its own add-a-cursor gesture. Detect `.monaco-editor`, `.cm-editor`, `.CodeMirror` and `.ace_editor`, and show the doubt in the panel or in a card outside the editor.
- **Paragraphs without `<p>`:** a plain-text Gmail email is one `div` of `<br>`-separated lines, so the card lands after the whole email, signature included. Treat a blank line (`<br><br>`) as a paragraph break, and put the card there.
- **Tables:** the prototype puts the card after the whole table. That's wrong for a newsletter's layout table (three paragraphs off) and a PR diff (after 57 rows). In a layout table, put the card inside the cell, under the paragraph. In a data table or a diff, add a full-width row under the clicked row, and use the panel if the site redraws its rows.
- **Keep unsent drafts per page.** The prototype drops a draft whenever you switch tabs (`setTab()` sets `S.draft = null`), which is likely why a draft on claude.ai vanished before typing.
- **Saved copy:**
  - Read HTML email's layout tables as paragraphs, not as data tables. Gmail's copy came out as monospace "a | b" rows.
  - Drop citation chips. claude.ai's chips came out as "claude ▯".
- **Google Docs:** text can't be selected, because Docs draws on a canvas. This is the known case from [Which platform?](09-platform.md) and [Context beyond the page](14-context-beyond-the-page.md): a snip box for the anchor, text from the export link, and the doubt in the panel.
- **Still to check on Harsh's Chrome:** a doubt asked while claude.ai or Gemini is still writing; ChatGPT's version switching in a saved chat; why Gmail lost its cards (see Comments).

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

### Live checks in Harsh's Chrome, 29 Nov 2026

Claude drove Harsh's logged-in Chrome through Claude in Chrome, with the prototype set to B (cards in the page). A page-side counter tracked how often each page removed a card. Answers were canned, and the ChatGPT prompts went in a temporary chat.

| Site | Checked | Result |
|---|---|---|
| Wikipedia ("Hash table") | ask, answer, nested doubt 1.1 | Works. Bug: a card ran under the floating infobox image, which was drawn over it. |
| ChatGPT, finished answer | ask, type, dark theme | Works. Typing stayed in the card, and the composer stayed empty. |
| ChatGPT, streaming answer | Alt+click while only paragraph 1 of 20 was written | The card held through the whole answer, with 0 removals. Bug: the quote was the partial paragraph ("…open addressing. It aims to distribute the"). |
| ChatGPT, Retry | regenerate the answer that has a doubt | The card leaves the page, as designed. Switching back to the old version failed with ChatGPT's own error (a temporary-chat limit), so that's untested. The new answer began with the same first sentence, so a sentence-only quote would have re-attached. |
| ChatGPT, long chat (20 messages, ~100k characters) | scroll far away and back | ChatGPT now virtualizes: only 3–4 answers are mounted at once. The card leaves when its answer unmounts and comes back, answered, in the same place. |
| ChatGPT | reload; New chat and Back | Both cards came back as their passages scrolled into view. |
| T3 Code | short thread (15 rows, all mounted); virtualized thread | Works. In the virtualized thread, the card left with its row and came back in the same place. On the last message, T3's pin-to-bottom pushed the card up off screen. |
| Google AI Overview | ask, markdown, reload | Works. Trusted Types didn't block rendering (3 paragraphs), and the card came back after the reload rebuilt the Overview. |
| claude.ai | ask on a bullet-list item | Works. The card went inside the `li`, and the composer stayed empty. |

**Seen once:** "What does this mean?" arrived as "eWhat does this mean?". Another try on the same page came through clean.

**Not checked yet** (handed to ChatGPT's browser agent):
- claude.ai: reload, switching chats, scrolling far away and back, streaming.
- Gemini.
- Gmail (plain email and HTML newsletter).
- GitHub: a README, and a PR diff, where an Alt+click on a code line may put the card after the whole file's table.
- ChatGPT version switching in a saved chat.

**How Claude reached the browser:** T3 starts Claude Code without `--chrome`, so the Claude in Chrome tools weren't loaded. The undocumented `claude --claude-in-chrome-mcp` runs those tools as a standalone MCP server. A small local bridge called them through the native host the extension already had open.


### ChatGPT's browser agent, and Harsh's own tries, 29 Nov 2026

ChatGPT's browser agent ran the remaining checks in Harsh's Chrome, with B set and canned answers. It didn't open the side panel, so there are no removal counts.

| Site | Checked | Result |
|---|---|---|
| claude.ai | finished answer; reload, switch chats, scroll far away and back | Works. The card came back 6 px under the same paragraph each time, and the composer stayed empty. |
| Gemini | the same four checks | Works. The question and its answer came back under the same paragraph, and the composer stayed empty. |
| claude.ai and Gemini | Alt+click while the answer was still being written | Couldn't test. No card opened on that try, on either site. The cause is unknown; it may be the agent's clicks. |
| Gmail, plain-text email | placement | Problem. The sentence turned gold, but the card opened below the signature. It fit the email's width. |
| Gmail, HTML newsletter | placement | Problem. The card fit the 600 px cell without clipping, but opened three paragraphs below the clicked one. |
| Gmail | open another email and come back | Problem. Both cards were gone, with no `<doubt-stack-slot>` left on the page. |
| GitHub, README | ask and answer | Works. The card opened right under the paragraph. |
| GitHub, PR diff (Flask #5918) | Alt+click `import weakref` on line 8; scroll away and back | Problem. The card went after the whole 57-row diff table, more than a screen away. It stayed there after scrolling. |
| All of the above | the stray "e" | Didn't come back. All six questions arrived exactly as typed. |

An unsent draft on claude.ai also vanished once, during the first panel resize and some tab switching.

Harsh tried two more pages himself:
- **LeetCode's code editor (Monaco):** the card opened inside the editor, and the code was drawn over it (screenshot in the chat, not saved). Cause: the card goes after the clicked line's `div`, but Monaco positions each line absolutely, so the card pushes nothing down.
- **A claude.ai artifact (the Books API line-by-line explainer):** the prototype couldn't read the page. Cause: an artifact runs in a frame, and the prototype's content script only runs in the top page.

**Likely causes, from the prototype's code:**
- **Gmail placement:** the card goes after the nearest block. A plain-text email has no `<p>`, so that block is the whole email. `hostBlock()` also jumps from a table cell to its whole table.
- **GitHub diff:** the same `hostBlock()` jump, from the code cell to the diff's table.
- **Gmail losing cards:** not known yet. Either the prototype gave up after Gmail removed the card 5 times in 30 s, moving it to the panel (the agent didn't look there), or the same email had a different address the second time (doubts are saved per exact URL, `#` part included). *Settings → What the page did* would tell them apart.
- **The vanished draft:** switching tabs clears the panel's draft (`setTab()` sets `S.draft = null`).

Not checked: a doubt asked while claude.ai or Gemini is still writing, and ChatGPT's version switching in a saved chat.

### Implementation follow-up

[Ticket 18](18-inline-card-isolation-and-fallback.md) tracks the live version of this design. Following ticket 22's decision below, it covers live Shadow DOM cards, extension-owned tool approvals and preserving the same draft or answer when the card moves to the panel.

### Amended 30 Nov 2026 (project review)

- **Isolation is now a requirement; the method is open.** Point 1 places cards in a Shadow DOM host. The prototype's root is `open`, so page scripts can read what is in the card. That is harmless with canned answers but not with real questions, answers and tool approvals. Real card content must be unreadable by the host page, and approvals stay in extension-owned UI. An extension-origin frame is the likely method but hasn't been tried on real sites. [Ticket 18](18-inline-card-isolation-and-fallback.md) settles it.
- **No prototype variant matches this decision exactly.** B keeps cards in the page but falls back to the panel only after repeated removals. D falls back on overflow but also sends chat sites to the panel. The decision is B's placement with D's overflow and missing-passage triggers.

### Surface requirement amended by ticket 22, 4 Dec 2026

**Site scope confirmed by Harsh:** support any site where Chrome permits extension access, without a Doubt Stack site allowlist. Make the functionality work first; further security hardening is deferred. Keep the existing panel fallback for unsupported surfaces. No separate allowlist/trust ticket is required before the spec.

[Ticket 22](22-card-surface.md) settles the surface choice as **Shadow DOM for inline questions, answers and drafts**, favoring fewer likely browser integration issues under Harsh's delegated choice. This supersedes the 30 Nov blanket requirement that all real card text be unreadable by the page. Inline text is page-readable and changeable; trusted-event checks do not make it private. Keep authoritative state in the extension/helper and retain the existing panel option for content that should stay out of the page. **Real tool requests and Allow/Deny controls remain in extension-owned panel UI.** The prototype's inline mock approval is not the production approval flow. [Ticket 18](18-inline-card-isolation-and-fallback.md) now reflects this boundary and still owns placement/state recovery and panel fallback after the spec.
