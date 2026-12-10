# KaTeX 0.16.11

Pinned upstream npm distribution: https://registry.npmjs.org/katex/-/katex-0.16.11.tgz

Archive SHA-256: `8c5494c5f7d8e8bf73ff3fe64d4bd09a340e4878b7eec9bbd9ef8d8f3e24193f`.
`katex.min.js`, `katex.min.css`, `fonts/` and `LICENSE` are copied from that archive.
KaTeX and the bundled fonts are MIT licensed; see LICENSE. No CDN requests occur.

`styles.js` wraps the unmodified CSS as a JavaScript string for constructed
stylesheets in Shadow DOM, where a host's `style-src 'none'` blocks style tags.
To regenerate it after deliberately updating the pin, JSON-encode the CSS and
assign the resulting string to `globalThis.DSKatexCSS`.
Font URLs are rewritten to extension-owned web-accessible resources at runtime.
