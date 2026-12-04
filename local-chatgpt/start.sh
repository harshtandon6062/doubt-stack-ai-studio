#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) { console.error("Doubt Stack needs Node.js 22 or newer."); process.exit(1); }'
if ! node --input-type=module -e 'await import("jose"); await import("marked"); await import("dompurify")' >/dev/null 2>&1; then
  npm ci --ignore-scripts
fi
if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet doubt-stack-local.service; then
  echo 'Doubt Stack is already running as a background service.'
  echo 'Use npm run service:status for status or npm run service:restart after updating the app.'
  exit 0
fi
exec node src/server.mjs
