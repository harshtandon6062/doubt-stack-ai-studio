#!/usr/bin/env bash
# Wraps src/doubt-stack.html in the artifact publish skeleton, serves it, and runs the Playwright flow tests
# against a mocked window.claude (tests/fake_claude.js). Needs: python3, playwright (pip), chromium, npm.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p vendor site
if [ ! -f vendor/marked/marked.min.js ]; then
  (cd vendor && npm pack marked@12.0.2 dompurify@3.1.6 --silent >/dev/null \
   && tar xzf marked-12.0.2.tgz && mv package marked && tar xzf dompurify-3.1.6.tgz && mv package dompurify && rm -f *.tgz)
fi
python3 - <<'PY'
body = open("../src/doubt-stack.html").read()
skel = ('<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">'
        '<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}'
        'body{margin:0;font:14px system-ui,sans-serif;background:#fafaf9}img{max-width:100%}[hidden]{display:none!important}</style></head><body>')
open("site/index.html", "w").write(skel + body + "</body></html>")
PY
python3 -m http.server 8765 --directory site >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV' EXIT
sleep 1
python3 test_flows.py
