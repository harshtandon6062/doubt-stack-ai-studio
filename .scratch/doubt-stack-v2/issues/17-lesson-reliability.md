# Keep Lessons and Turns intact

Type: task
Status: resolved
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

## Comments

### Progress, 30 Nov 2026: implemented and verified offline; Chrome E2E check still to do on Harsh's laptop

Fixes implemented in `first-test-version/`:
- **Explicit Lesson/Doubt/Turn routing (`extension/panel.js`, `helper/claude-backend.mjs`, `helper/doubtstack-helper.mjs`):** `askTurn`, `save`, `buildPerm`, `stop`, and `scheduleAnswer` operate on captured `lesson`/`doubt`/`turn` references rather than `state.lesson`. Every Turn carries an immutable `turnId` + `attempt` echoed on every helper event, approval reply, and stop. Drafts are scoped per tab and canonical Source URL, so same-tab navigation clears old drafts and tab switches never leak them.
- **Double-submit protection & unfinished Turn recovery:** synchronous submit locks guard both new drafts (`draft.submitting` + deduplicated `ensureLesson`) and Follow-ups (blocking Enter as well as Submit while busy), and the backend rejects busy asks without disturbing the running Turn. The helper checkpoints partial streamed text, flushes active turns to `interrupted` on graceful port close, and reconciles orphaned `pending`/`streaming` turns on load after a crash; the panel marks disconnected turns `interrupted` across all cached Lessons and offers `Reconnect` and in-place `Retry`.
- **Multi-window safety, corrupt-file protection & >1 MB chunking (`helper/store.mjs`, `helper/native-framing.mjs`):** saves acquire a cross-process `.lock`, write atomically with `fsync` and a rolling `lesson.json.bak`, and structurally merge doubts (by immutable `uid`, remapping colliding local IDs) and turns (by `turnId`/`attempt`). Corrupt `lesson.json` files recover from backup when valid (preserving the corrupt copy) or fail loudly (`LESSON_CORRUPT`) so the panel pauses asking instead of overwriting. Bidirectional chunking splits native messages above 450 KB so Lessons over Chrome's 1 MB reply limit save and reopen intact.
- **Hash-routed Sources & immutable snapshots (`helper/source-url.mjs`, `extension/source-url.js`, `helper/prompt.mjs`, `extension/content.js`):** hash routes (`#/…`, `#!…`, path/query hashes) keep separate Lessons while ordinary section links (`#section`, `#L42`, `#:~:text=…`, `#heading=…`, `#page=…`) reopen the same Lesson. Captured page text is stored in immutable `snapshots/snap-*.txt` files without overwriting `source.txt`; earlier doubts keep their original `snapshotFile` (passed to the tutor in `<page>`) and show saved passage context when marked `"not on page"`.

**Verified offline (`bash first-test-version/test/run-offline.sh`):** 11/11 store, framing, and helper+`fake-claude.mjs` tests and 6/6 Chromium `panel.html`/`panel.js` browser tests pass with zero page errors and no subscription or Chrome profile.

**Still to do before closing (on Harsh's laptop with Google Chrome):**
- Run `bash first-test-version/helper/install.sh --keep-pin` and reload the unpacked extension.
- Run `bash first-test-version/test/run.sh --no-claude` (and optionally a live sanity check of the first milestone: ask a doubt, ask a nested doubt, switch tabs, and reopen both).

### Closing checks, 30 Nov 2026

- The offline suite failed 5 of 11 on a fresh checkout because `test/fake-claude.mjs` was committed without its execute bit, and the helper runs it directly. Fixed in `3e185b2`. Now 11/11 reliability tests and 6/6 panel tests pass.
- `helper/install.sh --keep-pin` reinstalled the helper and the extension and kept the pinned `claude` 2.1.332.
- `test/run.sh --no-claude`: 23/23 browser checks pass in Chrome.
- Harsh reloaded the extension and ran the live first-milestone check in his own Chrome. A doubt and a nested doubt both stayed through a tab switch and a reload, with their passages and answers.

## Answer

Done. Turns now route by an immutable `turnId` instead of the active Lesson, and a second ask can't take over a running answer. Drafts stay with their own tab and Source. Saves are locked, merged, atomic and backed up, and Lessons over 1 MB travel in chunks. Hash-routed Sources get separate Lessons, and every doubt keeps the snapshot it was asked against. Unfinished Turns come back as `interrupted`, with Retry. Every acceptance check passes offline with a fake tutor, and the first milestone passes live. v2 must pass the same acceptance checks. This unblocks [ticket 18](18-inline-card-isolation-and-fallback.md) on its ticket 17 side; it still waits on [ticket 10](10-feature-list.md).
