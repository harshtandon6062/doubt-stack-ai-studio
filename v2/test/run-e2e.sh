#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
V2_ROOT="$(cd "$HERE/.." && pwd)"

REAL_CLAUDE=0
if [[ "${1:-}" == "--real-claude" ]]; then
  REAL_CLAUDE=1
fi

DS_TMP="$(mktemp -d "${TMPDIR:-/tmp}/ds-v2-e2e.XXXXXX")"
trap 'rm -rf "$DS_TMP" 2>/dev/null || true' EXIT

echo "==> Setting up isolated native-messaging host & data dir in $DS_TMP"
export DOUBTSTACK_DATA="$DS_TMP/data"
export DOUBTSTACK_ROOT="$DS_TMP/lessons"
export DS_CHROME_PROFILE="$DS_TMP/chrome-profile"
export DOUBTSTACK_HOST_DIRS="$DS_CHROME_PROFILE/NativeMessagingHosts"
mkdir -p "$DOUBTSTACK_DATA" "$DOUBTSTACK_ROOT" "$DS_CHROME_PROFILE/NativeMessagingHosts"

if [[ "$REAL_CLAUDE" -eq 1 ]]; then
  export DS_REAL_CLAUDE=1
  echo "==> Using real Claude Code CLI"
  bash "$V2_ROOT/helper/install.sh"
else
  export DS_REAL_CLAUDE=0
  echo "==> Using offline fake Tutor ($HERE/fake-claude.mjs)"
  DOUBTSTACK_CLAUDE_BIN="$HERE/fake-claude.mjs" bash "$V2_ROOT/helper/install.sh"
fi

if [[ ! -d "$HERE/node_modules/playwright" && ! -d "$HERE/node_modules/playwright-core" ]]; then
  echo "==> Installing playwright in $HERE (first run only)..."
  npm --prefix "$HERE" install --no-audit --no-fund
fi

echo "==> Running unpacked-extension Chrome E2E..."
node "$HERE/e2e-chrome.mjs"

echo "==> Running Picture Anchor Chrome E2E..."
node "$HERE/e2e-pictures.mjs"

echo "==> Running PDF / Google Docs Chrome E2E..."
node "$HERE/e2e-pdf-gdocs.mjs"
