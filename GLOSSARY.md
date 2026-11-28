# Doubt Stack

A study reader for learning with Claude: you read a lesson, tap what confuses you, and the doubt opens right where you were reading.

## Language

**Lesson**:
One study thread, started from the student's own question or from a Source: its main line plus every doubt asked on it.
_Avoid_: Session, chat, topic (the v1 UI calls this a "topic")

**Topic**:
A group of related Lessons, like a course chapter that holds several Lessons.
_Avoid_: Project, group, folder

**Main line**:
The Lesson's own teaching: the tutor's answers to the questions asked at the top level, not inside a doubt. In a Lesson started from a Source, the Source comes first and the main line holds any top-level questions about it.
_Avoid_: Lesson (for this part alone), root

**Turn**:
One question and the tutor's answer to it.
_Avoid_: Round, message

**Doubt**:
A question pinned to a passage in an answer or a Source, shown right under that passage, which can hold doubts of its own.
_Avoid_: Note, comment

**Follow-up**:
Another Turn added inside the same doubt, continuing it rather than nesting a new one.

**Anchor**:
The passage a doubt is pinned to, stored as the quoted text plus the text around it, against the saved copy of the answer or Source.

**Source**:
What the student was reading when a Lesson started from it rather than from their own question: a web page, an AI answer on another site, a PDF or a screenshot, saved as its link or file plus the text or image captured from it. Opening a Source again reopens its Lesson, and the saved copy counts over the live page. A new Lesson on the same Source is started only on purpose.
_Avoid_: Document, page, capture, reference

**Context model**:
What the tutor is sent for each kind of question, including anything carried over from other Lessons.
_Avoid_: Using it for where a question appears on the page

**Path**:
What the tutor is sent for a question by default: the main line up to where the question branches off, then each doubt above it up to where the next one branches off, as one conversation.
_Avoid_: Fork, chain, thread (fork is kept for forking a Lesson)

**Full context**:
The whole Lesson, every main-line Turn and every doubt with its answers, sent in place of the Path when the student chooses it.
_Avoid_: Everything mode, global context

**Held doubt**:
A doubt that is anchored and written but not yet sent.
_Avoid_: Draft, parked doubt

**Index**:
A list of the doubts that come earlier in a Lesson's outline than the question being asked, each with its label, Anchor and questions but not its answers.
_Avoid_: Doubt summary, side-question list

**Context mode**:
Which of Path, Path + index or Full context a question is sent with.
_Avoid_: Context level, context switch

**Deep dive**:
A new thread started from a point in a Lesson to learn something mentioned there in depth, with its own main line.
_Avoid_: General question, aside
