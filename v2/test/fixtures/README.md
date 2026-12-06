`sentences.pdf` is a minimal hand-built PDF with two sentences on separate lines;
its ASCII revision digit can be replaced without changing PDF xref offsets.

`embedded-font.pdf` is a deterministic ReportLab 4.4.9 fixture containing a subset
of DejaVu Serif (system DejaVuSerif.ttf). The complete text run occupies
614.3134765625 PDF points at 22 pt. This independent metric checks that selectable
text keeps its correct geometry after PDF rendering. See DejaVu-LICENSE.txt for
the embedded font's redistribution terms. No Python packages are needed to run
the tests; both PDFs are checked in.
