# What is Doubt Stack's job next to the main chat?

Type: grilling
Status: claimed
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

**Understanding isn't only sentence by sentence.** [Context beyond the page](14-context-beyond-the-page.md) found that about 9 of Harsh's 34 test doubts were about the page or chat as a whole ("did u read the full claude chat?"). A role about understanding covers those too, which points to a way to ask about a whole answer.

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
