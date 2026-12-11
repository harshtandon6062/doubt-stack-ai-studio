#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
echo "==> Running Doubt Stack v2 offline reliability, caching/context, lifecycle, picture Anchor, PDF/GDocs, library/privacy/trace, and UI/fallback/approval tests..."
node --test "$HERE/reliability.test.mjs" "$HERE/context-caching.test.mjs" "$HERE/doubt-lifecycle.test.mjs" "$HERE/ui-offline.test.mjs" "$HERE/pictures.test.mjs" "$HERE/pdf-gdocs.test.mjs" "$HERE/library-privacy-trace.test.mjs"
node --test "$HERE/sections.test.mjs"
node --test "$HERE/fact-check.test.mjs"
node --test "$HERE/topics-search.test.mjs"
node --test "$HERE/handoff.test.mjs"

node --test "$HERE/lesson-reader-revision.test.mjs"
node --test "$HERE/site-reading.test.mjs"
node --test "$HERE/chat-sources.test.mjs"

node --test "$HERE/connectors-subagents.test.mjs"
node --test "$HERE/watch.test.mjs"

node --test "$HERE/bash-sandbox.test.mjs" "$HERE/bash-sandbox-ui.test.mjs"
