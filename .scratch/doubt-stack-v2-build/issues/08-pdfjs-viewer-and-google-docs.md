# 08: Bundled PDF.js viewer and Google Docs integration

**What to build:** Enable full sentence-level anchoring and Doubts on web PDFs, local PDFs, and Google Docs by bundling Doubt Stack's own PDF.js viewer (with selectable text layer) and opening Google Docs via authenticated PDF export in that viewer by default, with a DOMPurify-cleaned HTML reader copy as a reflowing alternative and a "Reload from Doc" action.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Web PDFs and local `file://` PDFs can open in Doubt Stack's bundled PDF.js viewer (Apache 2.0) instead of Chrome's extension-blocking PDF viewer, with clear inline guidance to enable Chrome's "Allow access to file URLs" when opening a local PDF without permission.
- [x] PDF.js's text layer supports Alt+click sentence Anchors, text-selection Anchors, `CSS.highlights` marks, inline or panel Doubts, and reopening the same PDF into its existing Lesson (preserving page snapshots and immutable Source copies in the Lesson folder).
- [x] Opening Doubt Stack on a Google Doc fetches the authenticated PDF export via the extension service worker (handling redirects to Google's export host) and displays it in the PDF.js viewer by default with exact layout and full sentence Anchors.
- [x] An alternative Google Docs mode fetches the authenticated HTML export, cleans it through DOMPurify, and displays a reflowing reader copy that supports sentence Anchors and inline Doubts.
- [x] Both Google Docs modes provide a "Reload from Doc" button that re-fetches later edits as a new immutable snapshot without clobbering earlier Doubts' bound snapshots.
- [x] Verified offline in Chromium using a local fixture PDF and a mock HTTP server simulating Google Docs authenticated PDF and HTML export redirects, checking sentence anchoring, Doubt persistence across reload, and "Reload from Doc" snapshot preservation.

## Verification — 2026-12-06

- `bash v2/test/run-offline.sh`: 33/33 passed, including the new fixture-PDF and
  mock export redirect tests in `v2/test/pdf-gdocs.test.mjs`. Sentence/selection
  Anchors, highlights and persisted Doubts reopen in the same Lesson; both Docs
  modes preserve earlier text and PDF/cleaned HTML files after Reload from Doc.
- `bash v2/test/run-e2e.sh`: all core, picture, and PDF/Docs Chrome checks passed.
- `node v2/test/e2e-pdf-gdocs.mjs`: passed in real Google Chrome with the unpacked
  extension, isolated native helper and fake Tutor. Checked web PDFs, local file
  permission denial guidance and Chrome's actual permission toggle, PDF/HTML
  worker redirects, default PDF mode, and immutable snapshot reloads.
- Opt-in live check passed in an isolated signed-in Chrome test profile: a real
  Google Docs authenticated PDF export redirected to `googleusercontent.com`,
  rendered in PDF.js, and the authenticated HTML export rendered as a cleaned
  reader copy. No Doc edits or real Tutor calls were made. Temporary profile and
  downloaded Source copies were removed after verification.
- PDF.js 5.4.624, worker and rendering resources are bundled with Apache 2.0
  licensing and pinned package provenance; no CDN is required at runtime.

## Review

- Standards: no findings.
- Spec: fixed both findings. Embedded PDF fonts stay alive until their view is
  disposed; a checked-in embedded-font fixture verifies text-run geometry and
  resource lifetime. Current PDF/HTML snapshot pointers are separate from the
  immutable collection, including A → B → A edits covered in both modes.
- The full-suite concurrency load also exposed a pre-existing merge race: a
  delayed save reply could clear the log sequence assigned by Keep on a Btw.
  Coordinator merges now preserve that assigned sequence, matching the store's
  existing merge rule; the lifecycle integration test covers the behavior.
