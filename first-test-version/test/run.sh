#!/usr/bin/env bash
# End-to-end checks for the first test version, in your installed Google Chrome with a throwaway
# profile (your own profile and ~/DoubtStack are not touched).
#
#   bash first-test-version/test/run.sh             # everything, including real claude calls (Haiku)
#   bash first-test-version/test/run.sh --no-claude # only the checks that don't call claude
#   HEADED=1 bash first-test-version/test/run.sh    # watch it in a window
#
# e2e.mjs drives Chrome; sandbox.mjs checks the claude lockdown on its own.
#
# Needs: google-chrome, node and claude on PATH, npm. The first run copies the claude binary
# (~400 MB) into the test folder to pin it, the same way install.sh does.
set -euo pipefail
cd "$(dirname "$0")"
export DS_TMP="${DS_TMP:-${XDG_CACHE_HOME:-$HOME/.cache}/doubtstack-e2e}"
rm -rf "$DS_TMP/profile" "$DS_TMP/DoubtStack"
mkdir -p "$DS_TMP"
[ -d node_modules/playwright-core ] || npm install --silent --no-audit --no-fund
KEEP=""
[ -x "$DS_TMP/data/claude/$(claude --version | awk '{print $1}')/claude" ] && KEEP="--keep-pin"
DOUBTSTACK_DATA="$DS_TMP/data" DOUBTSTACK_ROOT="$DS_TMP/DoubtStack" DOUBTSTACK_HOST_DIRS="$DS_TMP/profile/NativeMessagingHosts" \
  bash ../helper/install.sh $KEEP >/dev/null
: > "$DS_TMP/data/helper.log"
python3 -m http.server 8766 --bind 127.0.0.1 --directory pages >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 0.5
node e2e.mjs "$@"
if [[ " $* " != *" --no-claude "* ]]; then
  echo; echo "--- sandbox: the claude flags block secrets even if the model obeys a page ---"
  CLAUDE="$(node -e 'console.log(require(process.argv[1]).claudePath)' "$DS_TMP/data/config.json")" node sandbox.mjs
fi
