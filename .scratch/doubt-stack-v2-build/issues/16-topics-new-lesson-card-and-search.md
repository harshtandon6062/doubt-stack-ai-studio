# 16: Topics, new-Lesson setup card, and cross-Lesson search

**What to build:** Organize saved Lessons into Topics with zero-friction smart Topic pre-fill on the new-Lesson card, and add fast full-text search across the student's entire saved `~/DoubtStack/` archive.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Topics are stored in `~/DoubtStack/topics.json`; every Lesson belongs to one Topic or none and can be moved between Topics (or unassigned) at any time from the Lesson list or Lesson view.
- [x] Starting a new Lesson displays a non-blocking new-Lesson card (skippable immediately; never blocking typing or sending the first Doubt) with a Topic picker pre-filled by priority: (1) Topic of earlier Lessons on the same site or Chat, else (2) one quick Haiku match of the Source title against existing Topic names, else (3) "No Topic"—never inventing a new Topic automatically—plus inline creation of a new Topic when the student chooses.
- [x] "New Lesson on this Source" and extension-opened Deep dive Lessons inherit the Topic of the Lesson they came from.
- [x] When Fact-check level selection (ticket 13) is present, both Fact-check level and Topic pickers live together on the same compact new-Lesson card.
- [x] Full-text search in the helper searches across saved Lesson titles, Sources, Doubt questions, Tutor answers, and Takeaways, returning clickable results (filterable by Topic) that jump directly to the matching Lesson and Doubt.
- [x] Verified offline via the helper + fake Tutor binary testing Topic CRUD, smart pre-fill precedence (same-site vs Haiku match vs No Topic), inheritance, and cross-Lesson search accuracy.


Implementation verification: `v2/test/topics-search.test.mjs` covers native helper
CRUD/restart/concurrent updates, stale saves and clearing, isolated fake Haiku
pre-fill precedence and failure/deletion races, explicit inheritance hooks,
full-archive search beyond 200 Lessons, saved/offline Lesson/Doubt/Turn navigation,
and real headless Chromium panel + inline setup with typing/caret preservation.
The card exposes one shared fields container for ticket 13. Deep dive inheritance
is verified with fakes through the extension-owned origin hook; ticket 15 supplies
the actual correlated tab-opening flow. Manual installed-extension/live Haiku
smoke check remains pending.

Final validation after merging tickets 04 and 06: `bash v2/test/run-offline.sh` — 65 passed, 0 failed (45 core/UI, 11 Source-windowing, 9 Topics/search).
