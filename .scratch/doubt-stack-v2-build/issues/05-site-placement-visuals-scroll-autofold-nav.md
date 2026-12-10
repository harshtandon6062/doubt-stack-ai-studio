# 05: Site-specific placement, per-level visuals, scroll stability, auto-fold, and panel navigation

**What to build:** Polish the reading and navigation experience across messy real-world websites and the side panel: distinct per-level nesting colors, smart inline placement in plain-text emails and tables/PR diffs, clean saved copies, rock-steady scroll compensation and auto-fold on scroll, synchronized page-order side-panel navigation, leftover selection cleanup, and keyboard navigation shortcuts.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Each nesting level displays a distinct visual color (gold, green, pink, blue) across the card's vertical rail, label chip, and depth dots so chains like `3 → 3.1 → 3.1.1` are immediately readable in both inline cards and the side panel.
- [x] Plain-text containers separated by double line breaks (`<br><br>`, such as plain-text Gmail emails) split into logical paragraphs so inline cards open at the paragraph break rather than below the entire email signature.
- [x] Layout tables (such as HTML newsletters) place inline cards inside the table cell directly beneath the clicked paragraph; data tables and PR diffs insert a full-width `<tr>` beneath the clicked row and fall back to the side panel if the site redraws rows.
- [x] Saved copies drop noisy site citation chips (such as claude.ai chips) and extract HTML email layout tables as flowing paragraphs rather than pipe-delimited monospace tables.
- [x] Layout changes above the reading line preserve scroll position using instant scrolling (never fighting host `scroll-behavior: smooth`); during streaming, growth pushes content downward until the card's bottom passes the viewport middle reading line before compensating; newly opened cards in bottom-pinned timelines (such as T3 Code) scroll into view.
- [x] Auto-fold on scroll is a Setting (on by default) that tracks when a card's end mark has been visible and folds non-busy seen cards once they scroll completely above the header (after a ~350 ms scroll settle); manual "Got it" folds the card, scrolls its chip near ~20% down the viewport, and briefly highlights the next parent block.
- [x] The side panel lists Doubts in page order by default, scrolls/highlights newly asked Doubts, follows the student's reading position on the page automatically (pausing on manual panel scroll with a "Follow page" resume button), and offers "Newest first" as a Setting.
- [x] A Setting (on by default) clears leftover host-page browser text selection when the student starts typing in the side panel.
- [x] Keyboard navigation supports `j`/`k` to jump between Doubts, `Esc` to cancel an active draft or fold the deepest open Doubt, a jump list of Doubts, and a jump to the end of the Source.
- [x] Verified offline in real Chromium against fixture pages (plain-text `<br><br>` email, HTML newsletter layout table, PR diff data table, smooth-scrolling streaming page, bottom-pinned timeline, and multi-level nesting).

Implemented in `scroll-stability.js` and `panel-nav.js` with localized content, surface, card and coordinator hooks. Verified with `node --test v2/test/site-reading.test.mjs` in real offline Chromium (eight behavior checks), plus the full offline suite. Live Gmail, GitHub, Claude and T3 Code checks remain optional manual smoke checks; fixtures cover their placement and scroll behaviors.
