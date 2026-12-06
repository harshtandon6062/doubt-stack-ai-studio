# 07: Picture Anchors — element picker and snip box

**What to build:** Let the student anchor a Doubt to any visible image, SVG diagram, chart, or video frame on a page via either an element picker or a dragged snip box, saving the cropped PNG into the Lesson folder, sending it inline to the Tutor, auto-titling it on first use, and redrawing the region highlight on reopen (falling back to the side panel with the saved picture if the element disappears).

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [x] Element picker mode highlights hoverable visual elements (`<img>`, `<svg>`, `<canvas>`, `<video>`) and captures the selected element's bounding box; snip-box mode lets the student drag any rectangular region over the visible tab.
- [x] Capture uses `captureVisibleTab` cropped to the selected box (preserving SVG text labels when present and recording video playback timestamp when capturing a `<video>`), saves the PNG into `<lessonDir>/pictures/`, and assigns a stable handle (`@pic-N`) with initial label "Picture N".
- [x] The picture Anchor records the underlying element hint, box offset and size relative to that element, nearby surrounding text, and optional video timestamp; on reopen, the highlight box redraws over the element with the inline card opening beneath it, or falls back cleanly to the side panel displaying the saved picture when the element cannot be found.
- [x] The captured image is sent inline as a base64 image block in the Tutor's stream-json message (avoiding an extra file-read round trip) alongside the normal Context mode.
- [x] The Tutor generates a short descriptive title for the picture as part of answering the first Doubt that uses it (no extra model call), and the student can rename it at any time while `@pic-N` remains the stable handle.
- [x] Verified offline in Chromium against a fixture page containing an image, SVG diagram, canvas chart, and video element with the fake Tutor binary verifying inline image block delivery, persistence, reopen redraw, and missing-element panel fallback.

## Resolution

Built in `v2/extension/picture-capture.js` (picker, snip box, captureVisibleTab crop, region redraw, panel preview/rename, `ds.picture.*` service) and `v2/helper/pictures.mjs` (PNG save to `pictures/pic-N.png`, `@pic-N` library entries, inline base64 image block before the tail, `Picture title:` parsing, library merge), with small additive hooks in `background.js`, `content.js`, `coordinator.js`, `panel.js`, `prompt.mjs`, `store.mjs` and `doubtstack-helper.mjs`.

Start a capture from the panel's **Picture** / **Snip** buttons, `Alt+Shift+P` / `Alt+Shift+S`, or the right-click menu.

Verified by `v2/test/pictures.test.mjs` (in `run-offline.sh`) and `v2/test/e2e-pictures.mjs` (in `run-e2e.sh`, real Chrome with the unpacked extension).

Known limits: capture runs in the top frame only (pictures inside iframes are not pickable yet). The "Passage is not currently on the page" fallback note is reused for missing pictures.
