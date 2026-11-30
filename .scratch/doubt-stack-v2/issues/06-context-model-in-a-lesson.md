# Context model inside a Lesson: what the tutor is sent for each kind of question

Type: grilling
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

For each kind of question inside one Lesson, what should the tutor be sent?

Kinds of question to cover:
- a main-line Turn
- a doubt (at any depth)
- a follow-up inside a doubt
- a general question asked while deep in a chain, about the Lesson as a whole rather than one passage
- a side question that isn't about this Lesson at all (the "/btw" idea)

For each, decide how much of the main line, the ancestor chain, sibling doubts and earlier doubts' answers go in, and whether clipping is acceptable.

Background: in v1, doubts get the last 4 main-line Turns (clipped) and their ancestor chain only, deliberately not siblings. The main line gets the questions of earlier doubts but not their answers (see `buildMainInput`, `buildDoubtInput` in `src/doubt-stack.html`). Harsh's starting idea was "doubts get all the context". Where each question *appears* is a separate ticket ([Where questions appear](07-where-questions-appear.md)). What carries across Lessons is still fog on the map.

Out of this ticket: platform-specific mechanics (sessions, caching). Decide what the tutor should know, not how it's sent.

## Comments

**Grilling in progress (9 Nov).** Settled so far:
- ~~A doubt sees the whole main line; full chain; off-chain doubts as label + anchor + questions.~~ Agreed at first, then Harsh proposed the **fork model** instead (pending confirmation): a doubt is sent the straight path from the main line down to the Turn it is anchored in, whole Turns, cut by position (not time) at every level, no off-chain doubts. Its Follow-ups continue that transcript.
- The tutor always answers a doubt on the spot, even if the point is covered elsewhere; it may add one line saying where.
- New feature idea from Harsh: **held doubts** (anchored and written, not yet sent). For the feature list and the placement prototype. A held doubt forks at its anchor whenever it is sent.

**Evidence from Harsh's v1 data (9 Nov; 6 Lessons, 208 doubts, read from the artifact db; raw data not committed):**
- Jump-backs are rare: at most 4 of 208 doubts (~2%, lower bound) were asked when content past their fork point already existed; their answers stood on their own. The one real loss: a doubt asked 5 days later could not see its parent's long walk-through Follow-up.
- Repeat struggles happen (one question asked 4 times in 35 minutes across sibling doubts and a Follow-up); two of those answers said the lesson covers it further down, so held doubts would have saved the calls.
- The biggest context failure was across Lessons: a doubt referred to global exception handling taught in an earlier FastAPI Lesson, and the tutor said it couldn't see it. Evidence for the "what carries across Lessons" fog.
- A "check my understanding" summary was posted as a new doubt on the same passage as an earlier thread: really the general-question kind.
- Median input per doubt: v1 ~2k tokens (clipped), fork ~3.8k, whole main line + off-chain questions ~12k.
- Mild focus drift seen once: a main-line answer added an unrequested section about the side questions.

**Q5 settled (9 Nov), replacing the fork-model proposal above:**
- **Default: the Path.** A doubt is sent the path from the main line to its Anchor as one conversation: whole Turns, cut by position at every level, nothing else (no index of other doubts, no clipping).
- **Full context** (the whole Lesson, every Turn and every doubt with answers, Anchor marked, question last) is a switch when asking. Its starting position is inherited from the parent doubt or the previous Turn; it is never locked. No dedicated re-ask button: a Follow-up with the switch on does the job.
- Every Turn records which context it used; full-context answers are visibly marked (survives reloads and exports).
- Tutor instructions differ by mode, and the tutor is told which mode it is in (rules agreed 10 Nov; exact wording is for the spec):
  - **All modes:** answer the question here and now, even if it is covered elsewhere (one line saying where is fine). If something referred to is missing or not in the Lesson, say so in the first line, then answer as well as possible, marking any guess as a guess.
  - **Path:** it sees only the path to this question (main line and the doubts leading here, up to this point), not the rest of the Lesson. If the question refers to something it was not given, say so and suggest asking again with Path + index or Full context. Never say the Lesson didn't mention something; say it isn't visible.
  - **Path + index:** it sees the path plus a list of the doubts asked earlier in the Lesson (questions, not answers). Use the list to see what has been explored and where; don't write about the list unless asked. If the question refers to something in the list, say where it came up (e.g. "that was in doubt 1.1") and, since that answer isn't visible, suggest Full context if it needs building on. If it is in neither the path nor the list, say it isn't visible and suggest Full context. Never say the Lesson didn't mention it.
  - **Full context:** it sees the whole Lesson, every Turn and every doubt with answers. If the question refers to something not in it, say plainly that it isn't in this Lesson (it may be from another Lesson, which is not visible). Stay on this question and its passage; use the rest of the Lesson to stay consistent with what was already said, not to re-teach it.
- The index of other doubts was dropped: questions without answers can't tell the tutor what angle failed. Same-Anchor retries belong in a Follow-up, which is a placement matter.
- "Fork" is kept for the Forking-a-Lesson feature; the default context is called the Path (GLOSSARY.md).

**Q6 settled (10 Nov): three modes, and the main line's default.**
- There are three context modes, not two:
  - **Path:** the path to this question, as one conversation.
  - **Path + index:** the Path, plus an index of the Lesson's doubts: each doubt's label, Anchor and questions (Follow-ups included), no answers.
  - **Full context:** the whole Lesson with all answers.
- **A main-line Turn defaults to Path + index.** Evidence: in Harsh's auth Lesson, the main line saw he had already explored bcrypt mechanics four levels deep in doubts, skipped them, and taught the why instead. Other examples were weaker (framing only, or re-explaining an answered doubt).
- **Each new main-line Turn's message carries only the doubts asked since the previous Turn.** Earlier messages are re-sent exactly as they were first sent, so each doubt appears once, at the point it happened, and no sent message is ever changed. (v1 instead drops the list from older Turns when re-sending them.)
- **Instruction against drift:** the tutor is told to use the index to decide what to teach and what to skip, and not to write about the index itself unless asked. Evidence: in the REST Lesson a main-line answer added an unrequested "What your side questions tell me" section, and Harsh replied "No need for that… move on".
- Open: where a doubt asked on the main line starts (Path, or inherited Path + index).

**Q7 settled (10 Nov): defaults and inheritance, replacing "Default: the Path" in the Q5 note above.**
- **Default everywhere is Path + index.** The main line starts in Path + index; a doubt asked on the main line inherits it.
- **Every question inherits the mode of what it continues from:** a nested doubt takes its parent doubt's mode, a Follow-up takes the previous Turn's mode. Any mode (Path, Path + index, Full context) can always be changed before sending; nothing is locked.
- **The index lists every doubt earlier in the outline** than the question being asked: lower label, nested doubts included (for 2.3.5 that includes 1.x, 2.1.x, 2.3.4.1; not 2.3.5's own children, 2.4 or 3). It is built when the question is sent, so only doubts that exist then are listed. The question's own chain is left out because it is already in the Path. For a main-line Turn this is every doubt so far.
- Evidence (Harsh's 208 doubts): this index catches all three real cases discussed (the bcrypt "you said earlier" miss, the offset/limit repeat, the "check my understanding" doubt seeing that the earlier thread exists). Because doubts are mostly asked in reading order, it is in practice the same size as a whole-Lesson index: median ~1.2k tokens, max ~4.1k, on top of a median Path of ~3.8k.
- Known limit: entries for nested doubts quote Anchors inside answers the tutor was not given, so it sees the quote without its surroundings.

**Q8 settled (10 Nov): the other kinds of question.**
- **Deep dive** (replaces the "general question asked deep in a chain"): the need was to go in depth on another topic mentioned in an answer. It opens a new thread that starts from the Path up to the point it branches from (mode inherited, Path + index by default) plus the question, then grows its own main line with lesson-style answers. Whether it is a new Lesson or a thread inside this one is for the feature list, together with the "Forking a Lesson" fog. Every Turn of the thread re-sends the carried Path; a **summarised Path** is an option for that starting context, depending on whether summarisation proves good and cheap enough (the "Long Lessons" fog).
- **/btw side question:** sent nothing from the Lesson, only the tutor's standing rules (and preferences, if v2 has them). No modes, no index.
- **"Check my understanding"** needs no kind of its own: it is a doubt or Follow-up with Full context.

**Amended 27 Nov (during placement prototype review):**
- **Retiring `/btw` as a separate concept — replaced by `No context` + `Delete` on every doubt:** Rather than maintaining a separate `/btw` window or a second-class non-nestable doubt type, **every doubt** gets a 4th context mode (**No context** — standing tutor rules only, zero Lesson context) AND a **Delete** action (subtree cascade with Undo, keeping any branched Deep dive alive with a "deleted origin" banner). This lets learners decide *after* seeing an answer whether to keep/nest it or delete it so future `Index` and `Full context` calls won't see it.
- **Stable numbering on delete:** Deleting a doubt never renumbers its siblings or reuses its number (e.g. deleting `1` leaves `2` as `2` and the next doubt gets `4`). If an earlier answered doubt later references a missing number, both the learner and the tutor can tell something was deleted rather than misidentifying a shifted sibling.

## Answer

Resolved 10 Nov in a grilling with Harsh, checked against his v1 data (6 Lessons, 208 doubts). The notes under Comments hold the reasoning and evidence; this is the decision. The analysis scripts (no data) are on the unmerged `research/context-model-v1-data` branch, under `.scratch/doubt-stack-v2/research/context-model-v1-data/`.

**Four context modes**, chosen per question:

| Mode | What the tutor is sent |
|---|---|
| **No context** | Only the question and standing tutor rules/preferences — zero Lesson text or prior doubts. Stays in the tree like any other doubt so you can follow up, nest deeper, or **Delete** it afterward. |
| **Path** | The main line up to where the question branches off, then each doubt above it up to where the next one branches off, as one conversation. Whole Turns, cut by position, never clipped. |
| **Path + index** | The Path, plus an **index** of every doubt earlier in the outline than this question (lower label, nested doubts included, own chain excluded) that exists when it is sent: label, Anchor and questions including Follow-ups, no answers. |
| **Full context** | The whole Lesson: every main-line Turn and every doubt with its answers, the Anchor marked, the question last. |

**Defaults, inheritance, and deletion**
- The main line starts in Path + index.
- Every question inherits the mode of what it continues from: a doubt asked on the main line takes Path + index, a nested doubt takes its parent doubt's mode, a Follow-up takes the previous Turn's mode (falling back to `Path + index` if the parent used `No context` so replies still see the answer they are continuing).
- The mode can always be changed before sending; nothing is locked. There is no separate re-ask button: asking the same question again is a Follow-up in the existing doubt. No answer is ever regenerated in place.
- **Delete (with Undo & stable numbering):** Any doubt can be deleted (cascading to its nested children, while preserving any Deep dive thread branched from it). Deleted doubts are excluded from all future `Index` and `Full context` calls, and remaining siblings keep their original numbers so gaps stay legible to both the learner and the tutor.

**Each kind of question**

| Kind | Sent |
|---|---|
| Main-line Turn | Path + index by default. Each new Turn's message lists only the doubts asked since the previous Turn. |
| Doubt, any depth | Chosen mode (`No context`, `Path`, `Path + index`, or `Full context`), defaulting to inherited mode. The tutor always answers on the spot, even if the point is covered elsewhere (one line saying where is fine). |
| Follow-up | Continues the same conversation. In Path + index, it adds index entries only for doubts asked since the previous Turn. |
| Held doubt | Its context is built when it is sent, not when it was written. |
| Deep dive | A new thread starting from the Path up to its branch point (mode inherited), then its own main line with lesson-style answers. A summarised Path is an option if summarisation proves good and cheap enough. |
| Quick/isolated side question (formerly `/btw`) | Not a separate kind: a regular doubt with **No context** (or any chosen mode) that you can **Delete** afterward—or keep and nest into if it turns out to be useful. |
| "Check my understanding" | Not a kind of its own: a doubt or Follow-up with Full context. |

**Fixed rules**
- A message, once sent, is never edited; new information goes in the new message.
- Every Turn records the mode it used, and Full-context answers are visibly marked (survives reloads and exports).
- Tutor instructions depend on the mode, as listed under "Tutor instructions differ by mode" in the Comments: it says in its first line when something referred to is missing or not in the Lesson, never claims the Lesson didn't mention something it can't see, and doesn't write about the index unless asked.
- Exact prompt wording is for the spec. Platform mechanics (sessions, caching) are out of this ticket, but the order (unchanging Path first, changing parts last) keeps caching possible.

**Handed on**
- [Which features are in v2?](10-feature-list.md): held doubts, the context-mode selector, deep dives.
- [Where questions appear](07-where-questions-appear.md): mode selector and tag, a second doubt on an already-anchored line, asking again as a Follow-up, where deep dives and /btw show, held doubts.
- Map fog: Topics (two real cross-Lesson misses), Long Lessons (summarised Path), Forking a Lesson (deep dives settle its context), Anchors that survive a new renderer (prompts are built from saved Turns).

### Amended 30 Nov 2026 (ticket 15)

Doubt Stack has no main line any more. Every Lesson sits on a Source, Doubt Stack doesn't teach on its own, and a question about a whole answer or the whole page is a doubt anchored to all of it ([What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md), Q12). In this ticket, read "main line" as "the Source". The main-line rows (the default of Path + index, and "Main-line Turn") now apply to doubts asked on the Source. What each mode includes from the Source is for the v2 spec (see [ticket 10](10-feature-list.md)).

### Amendment from ticket 10, 30 Nov 2026

`/btw` is back, as a shortcut rather than a separate kind: a No-context doubt whose subtree deletes itself when Harsh closes it ("Got it" or ×), with Undo and a Keep button that turns it into an ordinary doubt. It is never in another doubt's Index or Full context. No context + Delete on every doubt stays as decided above. See [ticket 10](10-feature-list.md), Q2–Q3.

### Amendment from ticket 10, 30 Nov 2026: the modes are replaced

Full context is now the default, "Only this thread" (the Path) is an option, and `/btw` is a kind of doubt with only the standing rules. Path + index and No context as a mode are removed, and so is editing a doubt. The doubt log is append-only in creation order with a token budget, and older doubts collapse to question + takeaway. See [ticket 10](10-feature-list.md), Q11–Q12.
