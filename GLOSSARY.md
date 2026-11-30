# Doubt Stack

A study reader for learning with Claude: you read a lesson, tap what confuses you, and the doubt opens right where you were reading.

## Language

**Lesson**:
The doubts asked on one Source, kept with the saved copy of that Source.
_Avoid_: Session, chat (that's the AI conversation the Source came from), topic (the v1 UI calls this a "topic")

**Topic**:
A group of related Lessons, like a course chapter that holds several Lessons.
_Avoid_: Project, group, folder

**Turn**:
One question and the tutor's answer to it.
_Avoid_: Round, message

**Doubt**:
A question pinned to an Anchor in the Source or in a tutor's answer, shown right under it, which can hold doubts of its own. Every question asked in Doubt Stack is a doubt.
_Avoid_: Note, comment

**Follow-up**:
Another Turn added inside the same doubt, continuing it rather than nesting a new one.

**Anchor**:
What a doubt is pinned to: a sentence or passage, a whole answer, or the whole Source, stored as the quoted text plus the text around it, against the saved copy.

**Source**:
What the student is reading when they open Doubt Stack on it: a web page, an AI answer on another site, a PDF or a screenshot, saved as its link or file plus the text or image captured from it. Every Lesson sits on one Source. Opening a Source again reopens its Lesson, and the saved copy counts over the live page. A new Lesson on the same Source is started only on purpose.
_Avoid_: Document, page, capture, reference

**Chat**:
The live AI conversation that a Source was captured from, which carries on in its own app. Only AI-answer Sources have one; an article, PDF or screenshot doesn't. Hand-offs go to the Chat; the tutor reads the Source.
_Avoid_: Main chat, original chat, main AI

**Tutor**:
The AI that answers doubts in Doubt Stack, separate from whatever wrote the Source.
_Avoid_: Assistant, Claude (the tutor may run on another provider)

**Flag**:
The tutor's warning that a passage looks wrong, shown as "Tutor disagrees" with evidence the student can check. It is never a correction: the tutor may be the one that's wrong.
_Avoid_: Correction, error

**Fact-check level**:
How closely the tutor checks what the student reads: Off, Notice, Check or Watch. Watch also checks the Source and the tutor's answers without waiting for a doubt. The level names are capitalised.
_Avoid_: Strictness, verify mode

**Btw**:
A doubt answered with only the Tutor's standing rules, nothing from the Lesson, that deletes itself, with every doubt nested in it, once the student closes it. Keep turns it into an ordinary doubt. Until then it is never part of the doubt log.
_Avoid_: Side chat, scratch doubt, aside

**Context model**:
What the tutor is sent for each kind of question, including anything carried over from other Lessons.
_Avoid_: Using it for where a question appears on the page

**Path**:
The Source, then each doubt above the question up to where the next one branches off, as one conversation. Sent instead of Full context when the student turns on "Only this thread".
_Avoid_: Fork, chain, thread (fork is kept for forking a Lesson)

**Full context**:
What the Tutor is sent by default: the Source and the doubt log, with the question and a pointer to its thread last.
_Avoid_: Everything mode, global context

**Held doubt**:
A doubt that is anchored and written but not yet sent.
_Avoid_: Draft, parked doubt

**Context mode**:
Whether a question is sent with Full context (the default) or only its Path ("Only this thread"). A Btw is a kind of doubt, not a mode.
_Avoid_: Context level, context switch

**Doubt log**:
Every doubt in a Lesson in the order it was asked, each with its question, answer, sources and Takeaway, labelled with its thread and passage. New doubts are only ever added at the end; past the budget the oldest collapse to question and Takeaway.
_Avoid_: History, transcript, index

**Takeaway**:
The one line the Tutor writes at the end of each answer saying what the student should take from it.
_Avoid_: Summary, TL;DR

**Deep dive**:
A new chat in another AI app, started from a point in a Lesson to learn something mentioned there in depth, carrying the Path to that point. Opening Doubt Stack on it makes it a Lesson of its own.
_Avoid_: General question, aside
