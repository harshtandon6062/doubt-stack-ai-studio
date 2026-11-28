#!/usr/bin/env bash
# Installs the Doubt Stack helper for Chrome. Run it once from a normal terminal (where `node`
# and `claude` work), and again after changing the helper code.
#
#   bash first-test-version/helper/install.sh            # pin the claude you have now
#   bash first-test-version/helper/install.sh --keep-pin # reinstall the code, keep the pinned claude
#
# What it does:
#   1. Copies the helper and the extension into ~/.local/share/doubtstack/ (so switching git
#      branches can't break them). Load the extension from ~/.local/share/doubtstack/extension.
#   2. Pins claude: copies today's claude binary to ~/.local/share/doubtstack/claude/<version>/claude.
#      The helper runs that copy with DISABLE_AUTOUPDATER=1, so updates to your own claude
#      don't change what the helper runs. Re-run without --keep-pin to move the pin.
#   3. Writes a launcher with absolute paths (Chrome starts hosts without nvm's PATH).
#   4. Registers the native messaging host for Google Chrome and Chromium, allowing only
#      the Doubt Stack extension's fixed ID.
set -euo pipefail

EXT_ID="hjldkmglnhlbpblgfmcfpeaebjpcdooi"
HOST="com.doubtstack.helper"
DATA="${DOUBTSTACK_DATA:-$HOME/.local/share/doubtstack}"
ROOT="${DOUBTSTACK_ROOT:-$HOME/DoubtStack}"
# Tests point these somewhere else; normally both Chrome and Chromium are registered.
HOST_DIRS="${DOUBTSTACK_HOST_DIRS:-$HOME/.config/google-chrome/NativeMessagingHosts $HOME/.config/chromium/NativeMessagingHosts}"
SRC="$(cd "$(dirname "$0")" && pwd)"
KEEP_PIN=0
[ "${1:-}" = "--keep-pin" ] && KEEP_PIN=1

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Can't find node. Open a terminal where 'node --version' works and run this again."; exit 1; }
NODE="$(readlink -f "$NODE")"

mkdir -p "$DATA/helper" "$ROOT"
cp "$SRC"/*.mjs "$DATA/helper/"
rm -rf "$DATA/extension" && cp -r "$SRC/../extension" "$DATA/extension"

CONFIG="$DATA/config.json"
if [ "$KEEP_PIN" = 1 ] && [ -f "$CONFIG" ]; then
  CLAUDE_PIN="$("$NODE" -e 'console.log(require(process.argv[1]).claudePath)' "$CONFIG")"
  CLAUDE_VER="$("$NODE" -e 'console.log(require(process.argv[1]).claudeVersion)' "$CONFIG")"
  echo "Keeping pinned claude $CLAUDE_VER"
else
  CLAUDE="$(command -v claude || true)"
  [ -n "$CLAUDE" ] || { echo "Can't find claude. Open a terminal where 'claude --version' works and run this again."; exit 1; }
  CLAUDE_REAL="$(readlink -f "$CLAUDE")"
  CLAUDE_VER="$("$CLAUDE_REAL" --version | awk '{print $1}')"
  PIN_DIR="$DATA/claude/$CLAUDE_VER"
  CLAUDE_PIN="$PIN_DIR/claude"
  if [ ! -x "$CLAUDE_PIN" ]; then
    echo "Pinning claude $CLAUDE_VER (copying $(du -h "$CLAUDE_REAL" | cut -f1) from $CLAUDE_REAL)"
    mkdir -p "$PIN_DIR"
    cp "$CLAUDE_REAL" "$CLAUDE_PIN.tmp" && chmod +x "$CLAUDE_PIN.tmp" && mv "$CLAUDE_PIN.tmp" "$CLAUDE_PIN"
  fi
  # Drop older pins.
  find "$DATA/claude" -mindepth 1 -maxdepth 1 -type d ! -name "$CLAUDE_VER" -exec rm -rf {} +
fi
[ "$("$CLAUDE_PIN" --version | awk '{print $1}')" = "$CLAUDE_VER" ] || { echo "The pinned claude doesn't report version $CLAUDE_VER."; exit 1; }

cat > "$CONFIG" <<EOF
{
  "claudePath": "$CLAUDE_PIN",
  "claudeVersion": "$CLAUDE_VER",
  "nodePath": "$NODE",
  "root": "$ROOT",
  "installedAt": "$(date -Iseconds)"
}
EOF

LAUNCHER="$DATA/doubtstack-helper"
cat > "$LAUNCHER" <<EOF
#!/bin/sh
exec "$NODE" "$DATA/helper/doubtstack-helper.mjs" "\$@" 2>>"$DATA/helper.log"
EOF
chmod +x "$LAUNCHER"

MANIFEST=$(cat <<EOF
{
  "name": "$HOST",
  "description": "Doubt Stack helper: runs your claude for the Doubt Stack extension",
  "path": "$LAUNCHER",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF
)
for d in $HOST_DIRS; do
  if [ -d "$(dirname "$d")" ] || [ -n "${DOUBTSTACK_HOST_DIRS:-}" ]; then
    mkdir -p "$d"
    echo "$MANIFEST" > "$d/$HOST.json"
    echo "Registered $d/$HOST.json"
  fi
done

echo
echo "Done. node: $NODE"
echo "      claude: $CLAUDE_PIN ($CLAUDE_VER, pinned)"
echo "      Lessons: $ROOT"
echo "      Log: $DATA/helper.log"
echo "      Extension to load in chrome://extensions: $DATA/extension"
