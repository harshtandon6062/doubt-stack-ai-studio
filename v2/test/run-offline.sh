#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
echo "==> Running Doubt Stack v2 offline reliability, caching/context, and UI/fallback/approval tests..."
node --test "$HERE/reliability.test.mjs" "$HERE/context-caching.test.mjs" "$HERE/ui-offline.test.mjs"
