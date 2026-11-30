# Keep Lessons and Turns intact

Type: task
Status: open
Map: [Doubt Stack v2](../map.md)

## Task

Fix these bugs in the [first test version](12-first-test-version.md) (`first-test-version/`) now, so Harsh can study with it before v2 without losing work (Harsh, 30 Nov 2026). This is code work in the test version under the map's existing exception for ticket 12. It is not v2 code. The same acceptance checks then carry over into the v2 spec, and v2 must pass them too.

The goal is the first milestone working reliably: ask a doubt, ask a nested doubt, switch away, and reopen both with their original passages and answers. Do this before [live inline cards](18-inline-card-isolation-and-fallback.md).

The review found these problems (checked against the code on 30 Nov):

- After waiting for a save, `askTurn` sends the request with whichever Lesson is active then. Doubt IDs (`d1`, `d2`…) restart in every Lesson, so an answer can land in an unrelated doubt in another Lesson. If that Lesson is still loading, the call fails on `null` and the Turn stays pending.
- Answer events update a doubt's latest Turn. Pressing Enter in a Follow-up skips the disabled Send button, so a second question during streaming takes over the running answer. Double-submitting the first doubt on a new page creates two Lesson objects with the same ID.
- Same-tab navigation keeps the previous page's draft.
- If loading a Lesson fails (over Chrome's 1 MB reply limit, or a corrupt `lesson.json`), the panel treats the page as having no Lesson. The next ask that day gets the same Lesson ID and overwrites `lesson.json`.

- Panels in two windows each save the whole Lesson, so the last save wipes out the other window's doubts.
- The store strips all URL fragments and replaces the saved page text on recapture, which can move a doubt away from its original Source.

See [panel requests and replies](../../../first-test-version/extension/panel.js), [native messaging](../../../first-test-version/helper/doubtstack-helper.mjs), and [local storage](../../../first-test-version/helper/store.mjs).

## Acceptance checks

- A delayed save, same-tab navigation, or tab switch cannot move a draft, request, answer, or approval to another Lesson or Turn.
- Submitting twice while a Turn is active leaves the original Turn intact. Closing the panel or losing the helper leaves unfinished Turns recoverable on reopen.
- Two windows adding doubts to the same Lesson preserve both changes. A failed load or interrupted save leaves the previous data recoverable. Lessons larger than the native message limit reopen with their doubts and answers.
- Different hash-routed Sources keep separate Lessons. Ordinary section links still reopen the same Lesson. A changed or regenerated answer keeps earlier doubts attached to their saved snapshot.
- Offline tests drive the answer loop with a fake tutor and cover these cases without a subscription or a personal Chrome profile.
