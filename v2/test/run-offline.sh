#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
echo "==> Running Doubt Stack v2 offline reliability + UI/fallback/approval tests..."
node --test "$HERE/reliability.test.mjs" "$HERE/ui-offline.test.mjs"
