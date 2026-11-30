# Keep Lessons and Turns intact

Type: task
Status: open
Map: [Doubt Stack v2](../map.md)

## Task

Make the first implementation milestone reliable. Ask a doubt, ask a nested doubt, switch away, and reopen both with their original passages and answers. Schedule this before building [live inline cards](18-inline-card-isolation-and-fallback.md). If Harsh starts using the [first test version](12-first-test-version.md) for real study before v2, fix the same data-loss paths there first.

The review found that the panel reads the active Lesson after waiting for a save and routes answer events to the latest Turn. Separate panels can overwrite the same Lesson file, and a Lesson larger than Chrome's native message limit opens as though it were empty. The store strips all URL fragments and replaces the saved page text on recapture, which can move a doubt away from its original Source. See [panel requests and replies](../../../first-test-version/extension/panel.js), [native messaging](../../../first-test-version/helper/doubtstack-helper.mjs), and [local storage](../../../first-test-version/helper/store.mjs).

## Acceptance checks

- A delayed save, same-tab navigation, or tab switch cannot move a draft, request, answer, or approval to another Lesson or Turn.
- Submitting twice while a Turn is active leaves the original Turn intact. Closing the panel or losing the helper leaves unfinished Turns recoverable on reopen.
- Two windows adding doubts to the same Lesson preserve both changes. A failed load or interrupted save leaves the previous data recoverable. Lessons larger than the native message limit reopen with their doubts and answers.
- Different hash-routed Sources keep separate Lessons. Ordinary section links still reopen the same Lesson. A changed or regenerated answer keeps earlier doubts attached to their saved snapshot.
- Offline tests drive the answer loop with a fake tutor and cover these cases without a subscription or a personal Chrome profile.
