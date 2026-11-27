# Where questions appear: asking from anywhere, side questions, several doubts on one line

Type: prototype
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

How should asking feel, and where should each kind of question show up on the page?

To react to with a rough prototype:
1. **Asking from anywhere.** A general question asked while three doubts deep, which can't be pinned to one passage. The working idea is one Ask button available anywhere; the question shows at the main line as an aside labelled with where it was asked from (for example "asked from 1.2.1"). How does this differ from, or replace, a Follow-up and "Continue the lesson"?
2. **Side questions** ("/btw"): the same, but unrelated to the Lesson.
3. **Several doubts on one passage.** In v1, tapping an existing mark toggles that doubt, so a second doubt needs a text selection. How does the reader see and add several?
4. **Anchoring between lines or up to a point** in an answer.

Build it throwaway, on a copy of the v1 page with the test mock (`tests/fake_claude.js`), on a `prototype/<name>` branch. Don't publish it.

## Comments

**Input from [Context model inside a Lesson](06-context-model-in-a-lesson.md) (10 Nov).** Context is settled; these are the placement questions it leaves for the prototype:
- **Asking from anywhere** (item 1) is now a **deep dive**: a new thread that starts from a point in an answer and carries the Path to it. Where it opens, and how it links back, is for the prototype. A "check my understanding" question is just a doubt or Follow-up with Full context.
- **Mode selector:** every ask box offers Path, Path + index or Full context, starting from the inherited mode, in words rather than a bare toggle. An inherited Full context is the easiest accident to miss.
- **Mode tag:** every answer shows which mode it used; Full-context answers are visibly marked, including on folded doubts' chips.
- **Several doubts on one line** (item 3): opening a doubt and adding a Follow-up are already easy; a second, separate doubt on an already-anchored line should be just as easy. Asking the same question again is a Follow-up in the existing doubt, so the tutor sees its earlier answer. No answer is regenerated in place.
- **/btw side questions** carry nothing from the Lesson; where they show is open.
- **Held doubts:** anchored and written but not sent. How they look, and how they are brought back at the end of an answer (send, edit or drop), is open.

## Answer

Built throwaway UI prototype exploring 3 structurally different layout variations on branch [`prototype/where-questions-appear`](https://github.com/harshtandon6062/doubt-stack/tree/prototype/where-questions-appear) in [`prototype/where-questions-appear.html`](prototype/where-questions-appear.html) (run via `bash prototype/run.sh`).

### Prototype Variants Explored

- **Variant A: Inline & Stacked (Winner)**
  - **Several doubts on one passage:** When a passage has multiple doubts, the highlight shows a count pill (e.g. `2 doubts (1.2, 1.3)`). In the slot below the block, multiple doubts appear within a single container equipped with a clean tab bar (`[Doubt 1.2: Collisions] [Doubt 1.3: Power of 2] [+ New Doubt on line]`). Tapping any tab switches the view cleanly in-place without page jumping.
  - **Deep dives:** Branch inline directly below the parent turn/doubt, indented by 20px with a green stem badge (`Deep Dive 1.2.1`). Includes a quick `↑ Parent` jump button that scrolls smoothly back to the branch point.
  - **/btw side questions:** Rendered as an aside note right after the relevant section, styled with dashed violet borders and an explicit tag: `Independent question • No lesson context sent`.
  - **Mode selector:** Embedded in every draft box as a 3-way segmented card picker: `[Path]` | `[Path + Index (default)]` | `[Full Context ⚠️]`. Inherits previous mode, but warns with amber styling when Full Context is active.
  - **Mode tags:** Rendered on every turn header (`Path + Index` or high-contrast amber `Full Context`).
  - **Held doubts:** Pinned as amber dashed highlights with a `⏳ Held` marker. At the bottom of the current reading section, a dedicated **Held Doubts Tray** gathers all held drafts with quick actions: `[Send All Now]`, `[Send]`, `[Edit]`, `[Drop]`.

- **Variant B: Split Reading Companion**
  - Keeps main text on the left and docks deep dives, multiple doubts, and /btw into a right-hand companion sidebar. While powerful on wide desktop screens, it fractures reading focus and fails on mobile viewports (<640px).

- **Variant C: Focus Canvas & Chapter Flow**
  - Deep dives navigate the reader into a dedicated "Focus Chapter" with breadcrumbs back. Too disruptive for brief side questions, though suitable for large multi-turn sub-lessons.

### Decisions for v2 Design

1. **Multiple doubts on one passage:** Group into a single slot below the block using a tab bar. Tapping an existing highlight defaults to opening the tabbed slot; an explicit `+ New Doubt on line` button allows asking another question on the same passage without needing awkward text selection.
2. **Deep dives:** Open inline indented under the parent anchor with a clear `↑ Parent` link back.
3. **/btw side questions:** Display inline as an aside callout card with violet accent, completely isolated from conversation history.
4. **Context mode selector:** Provide the 3-option card picker on every draft box, pre-selecting `Path + Index` by default, with visual warnings whenever `Full Context` is chosen.
5. **Held doubts:** Gather in an end-of-section review tray with `[Send All]` and single-item edit/send/discard actions.
