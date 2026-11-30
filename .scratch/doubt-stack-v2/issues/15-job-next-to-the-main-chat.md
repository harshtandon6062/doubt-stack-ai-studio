# What is Doubt Stack's job next to the main chat?

Type: grilling
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

When Harsh studies in an AI chat (ChatGPT, claude.ai, T3 Code) and asks doubts in Doubt Stack, the chat never sees those doubts. Is that a gap Doubt Stack should close, or is it outside Doubt Stack's job?

Harsh's proposal: **Doubt Stack's only job is making sure he understands what he's reading.** The chat stays the main thread. When a doubt turns up something the chat should know, he tells the chat himself, or uses a hand-off button if v2 has one.

Settle:
- the role, in one sentence the tutor prompt and the spec can use
- whether knowing *whether to trust* a passage is part of that job, and if so, how the tutor flags a doubtful claim
- how far handing context back to the chat goes (Tell the chat, Ask in the original chat, deep dive in a new chat)
- vocabulary: in a Lesson on someone else's chat, the chat is the Source. Is there still a Main line inside Doubt Stack, and what does GLOSSARY.md call "the main chat"?

Whether each hand-off feature makes the v2 cut is for [Which features are in v2?](10-feature-list.md). Which outside sources the tutor can read (connectors, full transcripts, files) is for [Context beyond the page](14-context-beyond-the-page.md).

## Answer

Resolved 29–30 Nov 2026 in a grilling with Harsh. Each point was recorded as it settled under "Settled so far" in the Comments (Q1–Q16). This is the decision.

**Role** (for the tutor prompt and the spec): "Doubt Stack makes sure you understand what you're reading, and checks whether to trust it as closely as you choose. Whatever you're reading (a chat, an article, a PDF) stays the main thread, and Doubt Stack answers your doubts about it without taking over."

**Trust is part of the job, set by a Fact-check level:**
- **The levels:**
  - **Off:** explains only.
  - **Notice** (default): flags only when it spots a problem while answering.
  - **Check:** checks every doubt's passage and opens with a verdict (Holds, Tutor disagrees, Couldn't check).
  - **Watch:** opt-in. It scans the Source and the tutor's own answers without waiting for a doubt. A quick model lists claims, Opus 5.5 decides, and it shows at most 2–3 margin marks per response.
- **Where it's set:** a default in Settings, plus an "Ask for a level on each new Lesson" toggle, on by default.
- **Whether Watch ships** waits on [Does Watch catch real mistakes without burying them in noise?](19-watch-test.md).
- **Evidence for a Flag:** a quoted line from a source with its link; two places where the page contradicts itself, both quoted; or code or a calculation shown in full. The tutor reads the saved page before showing one. There's no separate confirmation step. Without evidence there's no flag, only at most an "I'm not sure this holds, because X" line, and Watch shows nothing. In No context there's no passage, so nothing is checked against the page.
- **How a Flag shows:** a "Tutor disagrees" block, never "Correction", with the quoted claim, the evidence and one line on what the tutor thinks is right. Watch shows a margin mark that opens the same block. The passage keeps a mark, and Dismiss stops further flags on it. The same rules apply to the tutor's own answers, but without Send to chat.
- **Out of scope:** "Watch everything I browse" (on the map).

**Hand-off: as far as two buttons, both always edited and sent by Harsh:**
- **Send to chat**, on AI-chat pages. It drafts from a flag ("You said X, but [source] says Y. Which is right?"), from one doubt (the passage, the questions above it, and the question), or from several ticked doubts (each question with a one-line takeaway, ending "No need to re-explain these"). Afterwards the doubt shows "Asked in the chat", and the reply isn't read back.
- **Copy for a deep dive**, on any page. On AI-chat pages it can also open a new chat on the same site.
- **Out of scope:** sending on its own, syncing every doubt, sending full answers, and summaries after every Turn.

**How the tutor talks:** it names the author ("the chat says…", "the article…") and never speaks as them, using "I" only for its own answers. It reuses the passage's terms, adding a more common name once in brackets when that helps.

**Vocabulary (`GLOSSARY.md` updated):**
- Main line is removed. Every Lesson sits on a Source, every question is a Doubt, and an Anchor can be a whole answer or the whole Source.
- "The main chat" is now **Chat**: the live AI conversation a Source came from. Only AI-answer Sources have one, and hand-offs go to it.
- Also added: **Tutor**, **Flag**, and **Fact-check level**.
- [Ticket 6](06-context-model-in-a-lesson.md) has an amendment: read "main line" there as "the Source".

**Handed on:**
- [Which features are in v2?](10-feature-list.md): the two buttons, the levels Setting, GPT as Watch's checker after [ticket 16](16-other-subscriptions.md), sidebar order (open, no recommendation), and a caching note for the spec.
- [Does Watch catch real mistakes without burying them in noise?](19-watch-test.md): the Watch test.
- The map's deep-dive fog: whether a deep-dive Lesson links back to the doubt it came from.
- **Cheap test, done:** the test version's tutor prompt has the Notice flag rule and the rules on how the tutor talks, and the helper is reinstalled.

## Comments

### Discussion so far, 29 Nov 2026 (from the ticket 12 session; not yet a decision)

**What the gap costs, and Harsh's answers:**
- *Corrections stay in Doubt Stack.* Harsh: if a doubt finds a mistake, he knows the issue and can raise it in his next message to the chat. Holds, as long as corrections are easy to spot (see the hole below).
- *The chat can't adapt*, for example by skipping something he already learned in a doubt. Harsh: skimming it costs little. Holds. The smaller remaining cost: when a doubt shows a missing foundation, the chat keeps going at the same level. That gets fixed only if he notices the pattern and tells the chat to slow down.
- *Referring back to a doubt from the chat fails.* Harsh: knowing the tool is separate, he won't try, and Follow-ups inside Doubt Stack cover it. Holds.
- *Two tutors with different styles* (Opus 5.5 in the chat, Haiku in Doubt Stack). Harsh: this doesn't matter once the two roles are clear. Holds if the tutor reuses the passage's own terms. The test version's prompt doesn't ask for that yet.

**The real hole: a tool that only explains will explain wrong things well.** In the test, a correction surfaced only because Harsh asked "verify this". On a plain "explain" doubt the tutor explains what the passage claims, and the test version's prompt has no rule for flagging a passage that looks wrong. So the proposed role is "understand it, and know whether to trust it".

**But the tutor isn't more trustworthy than the chat.** It is often the weaker model, seeing one paragraph. A disagreement only shows that one of the two is wrong. Proposed rules:
- No flag without evidence you can check: a source link, a place where the page contradicts itself, or a calculation or code you can run. Without evidence, say "I'm not sure this holds, because X".
- Read around the passage (`source.txt`) before flagging, because the chat may have qualified the claim elsewhere.
- Show it as "Tutor disagrees" with the evidence, not as a correction. The best next step is often to ask the main AI: "You said X, but I read Y [link]. Which is right?"
- Checking shouldn't be weaker than what it checks: confirm a flag with a web search or a stronger model before showing it. Flags should be rare, so the cost stays small.

**Understanding can cover a whole answer.** The prompts in [Context beyond the page](14-context-beyond-the-page.md) exercised questions about the page or chat as a whole ("did u read the full claude chat?"). Whether to support that interaction in the first release is for [ticket 10](10-feature-list.md).

**The tutor must read as a separate helper.** Ticket 14 also found that on ChatGPT the tutor answered in the first person as if it were ChatGPT, which confused Harsh. Whatever role is chosen, the tutor should talk about "the chat" or "the answer", not as its author.

**Handing context to the chat: one mechanism, three uses.** Each builds a package and puts it in a chat's message box; Harsh edits it and sends it himself, never automatically.

| Use | Where it goes | What goes in |
|---|---|---|
| Tell the chat | the current chat | a digest: each chosen doubt's question plus a one-line takeaway; a disagreement goes in as a question to the main AI |
| Ask in the original chat (from ticket 14) | the current chat | the quote, the doubt chain and the question, for when only the chat has the context |
| Deep dive | a new chat in any AI app, pasted by Harsh | the main AI's answer around the passage (verbatim), the doubt chain, and what to go deeper on |

- **Out of scope for the hand-off:** sending on its own, syncing every doubt, full answers, and summaries after every turn.
- **Harsh on deep dives (updated 29 Nov):** Doubt Stack is not a chat app, so a deep dive never opens inside it. A "Copy for a deep dive" button copies the package, and Harsh starts the deep dive in any AI app he likes. That covers articles and PDFs, which have no original AI. Opening a new chat with the original AI stays an extra option on AI-chat pages.
- If the button opens the new chat tab itself, that tab's Lesson can link back to the doubt it came from.

**Cheap test:** the test version's tutor prompt (`first-test-version/helper/prompt.mjs`) has neither the flag rule nor the reuse-the-passage's-terms rule. Adding both would let Harsh try them while studying, before this is settled.

### Settled so far in the grilling, 29–30 Nov 2026 (ticket still open)

Recorded as each one settled, so other sessions don't build from the discussion above. The last open points are Q10 onward.

- **Role (Q1, reworded after "Doubt Stack is not a chat app"):** "Doubt Stack makes sure you understand what you're reading, and checks whether to trust it as closely as you choose. Whatever you're reading (a chat, an article, a PDF) stays the main thread, and Doubt Stack answers your doubts about it without taking over." Follow-ups that move the topic on get a brief answer, but Doubt Stack doesn't become where the topic carries on.
- **Trust is part of the job, set by a fact-check level (Q2–Q3):**
  - **Off:** explains only.
  - **Notice (default):** flags the passage, or something the doubt depends on, only when it spots a problem while answering.
  - **Check:** every doubt checks its passage and opens with a verdict: Holds, Tutor disagrees, or Couldn't check.
  - **Watch:** see the next point.
  - Checking a whole page or answer is an action you start, not a level.
- **Watch (Q4–Q5):**
  - Opt-in per Lesson, on any Source. For an AI chat it scans each new response once it finishes. For an article, one scan when the Lesson starts. For a long PDF, the parts you scroll to.
  - A quick model lists the checkable claims, and the strong model (Opus 5.5) decides whether a flag is shown.
  - At most 2–3 flags per response, as marks in the margin.
  - Whether it ships waits on [Does Watch catch real mistakes without burying them in noise?](19-watch-test.md).
  - "Watch everything I browse" (no Lesson) is out of scope: a different job, with every page sent to Claude.
- **Evidence (Q6):** a flag needs evidence you can check: a quoted line from a source the tutor found, with its link; two places where the page contradicts itself, both quoted; or code or a calculation shown in full, run when sandboxed Bash is on. The tutor reads the whole saved page before showing a flag. Without evidence, the tutor adds at most "I'm not sure this holds, because X" inside the answer, and Watch shows nothing. **There is no separate confirmation step.** This replaces "confirm a flag with a web search or a stronger model" in the discussion above. In No context the tutor sees no passage, so there's nothing on the page to check (Harsh, 30 Nov).
- **How a flag shows (Q7):** a "Tutor disagrees" block at the top of the answer, never "Correction", with the quoted claim, the evidence and one line on what the tutor thinks is right. Watch shows a margin mark that opens the same block. The passage keeps a small mark afterwards. Dismiss removes it and stops further flags on that passage in the Lesson.
- **Hand-off: two buttons, both always edited and sent by Harsh (Q8–Q9):**
  - **Send to chat**, on AI-chat pages. It drafts from what you picked. A flag gives "You said X, but [source] says Y. Which is right?" One doubt gives the passage, the questions of the doubts above it, and your question. Several ticked doubts give each question plus a one-line takeaway, ending "No need to re-explain these." Afterwards the doubt shows "Asked in the chat", and the reply isn't read back.
  - **Copy for a deep dive** on any page. On AI-chat pages it can also open a new chat on the same site.
  - Use Send to chat for what Doubt Stack can't fetch: Gemini and AI Studio uploads, the chat's working state (ChatGPT's code session, Project knowledge, memory), and answers you want in the chat's own thread.
- **The tutor's own answers are checked too (Q10).** Notice and Check apply to any passage a doubt is anchored on, including a tutor answer. Watch also scans the tutor's answers: they come from the weaker model and are short, so the scan is cheap. A flag on tutor text uses the same "Tutor disagrees" block, with the quote labelled as the tutor's earlier answer (for example "doubt 2"). Send to chat is hidden on these flags, since the chat didn't write that text.
- **How the tutor talks (Q11), two standing prompt rules:**
  1. It names the author and never speaks as them: "the chat says…", "this answer…", "the article…". "I" is only for its own earlier answers ("in doubt 2 I said…").
  2. It reuses the passage's terms. If the chat says "memo table", so does the tutor. When a more common name helps, it adds it once in brackets: "the memo table (often called a cache)".
- **No main line (Q12).** Every Lesson sits on a Source, and every question asked in Doubt Stack is a doubt. A question about a whole answer or the whole page ("summarise this answer") is a doubt anchored to all of it. `GLOSSARY.md` is updated: Lesson, Doubt, Anchor, Source, Path, Full context and Deep dive changed, and Main line was removed. [Ticket 6](06-context-model-in-a-lesson.md) has an amendment.
- **Who's who (Q13).** `GLOSSARY.md` gains **Chat**, the live AI conversation a Source came from. Only AI-answer Sources have one, and hand-offs go to it. It also gains **Tutor**, the AI that answers doubts in Doubt Stack. "The main chat" is now "the Chat". A non-chat Source (article, PDF, screenshot) needs no extra word.
- **Fact-check words (Q14).** `GLOSSARY.md` gains **Flag** (never a correction) and **Fact-check level** (Off, Notice, Check, Watch, written with capitals so they aren't confused with the ordinary verbs).
- **Cheap test done (Q15).** The test version's tutor prompt (`first-test-version/helper/prompt.mjs`) now has the Notice-level flag rule (Q6, Q7, Q10) and the two rules on how the tutor talks (Q11). A flag shows as bold "Tutor disagrees:" text at the top of the answer, with no other UI. It takes effect after `bash first-test-version/helper/install.sh --keep-pin`.
- **Where the level is set (Q16).** Settings hold a default level (Notice) and an "Ask for a level on each new Lesson" toggle, **on by default**. With the toggle on, a new Lesson asks which level to use, with the default already picked, and keeps that level. With it off, every Lesson uses the default without asking, and the default can be any level, Watch included. There's no per-doubt switch: typing "verify this" already makes the tutor check.
