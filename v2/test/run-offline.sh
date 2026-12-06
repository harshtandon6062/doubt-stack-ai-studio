#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
echo "==> Running Doubt Stack v2 offline reliability, caching/context, lifecycle, and UI/fallback/approval and picture Anchor tests..."
node --test "$HERE/reliability.test.mjs" "$HERE/context-caching.test.mjs" "$HERE/doubt-lifecycle.test.mjs" "$HERE/ui-offline.test.mjs" "$HERE/pictures.test.mjs" "$HERE/pdf-gdocs.test.mjs"
