# 03: Doubt lifecycle — multi-Doubt tabs, Held doubts, Delete with Undo, `/btw`, and whole-answer/Source Anchors

**What to build:** Complete the student's everyday Doubt workflow: stacking multiple Doubts on one passage with tabs, parking unanswered Held doubts in a review tray, showing short question titles, deleting any Doubt subtree with Undo and stable sibling numbering, asking disposable `/btw` side questions that auto-delete on explicit close (or promote via Keep), and anchoring a Doubt to a whole answer or the whole Source.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals; 02: Cache-first Full context, append-only Doubt log, Takeaways, and preferences

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] When a passage has multiple Doubts, tapping its highlight opens a single tabbed slot below the block showing a count indicator, one tab per Doubt with its label and short question title, and a "+ New doubt on this line" button to start another without re-selecting text.
- [ ] The student can save an anchored draft as a Held doubt (marked distinctly on the page and excluded from the Doubt log until sent) and manage all Held doubts in a Held doubts tray with Send, Send All, Edit, and Drop actions; a Held doubt's context is built at send time, not write time.
- [ ] Every Doubt displays a concise, readable short question title alongside its hierarchical label across cards, tabs, and folded chips.
- [ ] Deleting any Doubt removes its entire nested subtree with a ~10-second Undo toast, excludes the deleted subtree from future Doubt logs, and preserves remaining siblings' original numbers without renumbering or reusing deleted numbers.
- [ ] Starting a `/btw` Doubt sends only the Tutor's standing rules and `preferences.md` (no Source, no Doubt log, no library reads), tags the answer `btw`, persists while open so crashes do not lose it, and stays excluded from the Doubt log, exports, and revision summaries.
- [ ] Explicitly closing a `/btw` ("Got it" or ×) deletes its entire subtree with a ~10-second Undo toast and triggers zero Doubt-log cache invalidation; scrolling past it, switching tabs, or closing the browser leaves it open; clicking Keep promotes it into an ordinary Doubt appended to the Doubt log whose Follow-ups use Full context.
- [ ] The student can anchor a Doubt to an entire AI answer or the entire Source, with the Anchor stored cleanly and displayed clearly in both inline cards and the side panel.
- [ ] Verified offline via fake-Tutor browser and helper tests covering multi-Doubt tabs, Held tray actions, Delete + Undo + stable numbering, `/btw` isolation/auto-delete/Keep promotion, and whole-answer/Source Anchors.
