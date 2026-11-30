#!/usr/bin/env bash
# Offline reliability suite for the first test version (Ticket 17).
# Runs without a Claude subscription, without `claude` on PATH, and without a personal Chrome profile.
set -euo pipefail
cd "$(dirname "$0")"
echo "--- store, URL routing, chunking, helper + fake-claude tests ---"
node --test reliability.test.mjs
echo
echo "--- panel.html + panel.js browser reliability tests (fake tutor) ---"
node --test panel-offline.test.mjs
