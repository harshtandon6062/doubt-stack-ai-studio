# 08: Bundled PDF.js viewer and Google Docs integration

**What to build:** Enable full sentence-level anchoring and Doubts on web PDFs, local PDFs, and Google Docs by bundling Doubt Stack's own PDF.js viewer (with selectable text layer) and opening Google Docs via authenticated PDF export in that viewer by default, with a DOMPurify-cleaned HTML reader copy as a reflowing alternative and a "Reload from Doc" action.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] Web PDFs and local `file://` PDFs can open in Doubt Stack's bundled PDF.js viewer (Apache 2.0) instead of Chrome's extension-blocking PDF viewer, with clear inline guidance to enable Chrome's "Allow access to file URLs" when opening a local PDF without permission.
- [ ] PDF.js's text layer supports Alt+click sentence Anchors, text-selection Anchors, `CSS.highlights` marks, inline or panel Doubts, and reopening the same PDF into its existing Lesson (preserving page snapshots and immutable Source copies in the Lesson folder).
- [ ] Opening Doubt Stack on a Google Doc fetches the authenticated PDF export via the extension service worker (handling redirects to Google's export host) and displays it in the PDF.js viewer by default with exact layout and full sentence Anchors.
- [ ] An alternative Google Docs mode fetches the authenticated HTML export, cleans it through DOMPurify, and displays a reflowing reader copy that supports sentence Anchors and inline Doubts.
- [ ] Both Google Docs modes provide a "Reload from Doc" button that re-fetches later edits as a new immutable snapshot without clobbering earlier Doubts' bound snapshots.
- [ ] Verified offline in Chromium using a local fixture PDF and a mock HTTP server simulating Google Docs authenticated PDF and HTML export redirects, checking sentence anchoring, Doubt persistence across reload, and "Reload from Doc" snapshot preservation.
