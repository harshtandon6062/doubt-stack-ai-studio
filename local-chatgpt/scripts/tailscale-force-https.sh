#!/usr/bin/env bash
# Work around networks that stall Tailscale's port-80 control connection.
set -euo pipefail
if [[ "$EUID" -ne 0 ]]; then
  echo 'Run this script with sudo.' >&2
  exit 1
fi
install -d -m 0755 /etc/systemd/system/tailscaled.service.d
printf '[Service]\nEnvironment=TS_FORCE_NOISE_443=true\n' > /etc/systemd/system/tailscaled.service.d/doubt-stack-https.conf
chmod 0644 /etc/systemd/system/tailscaled.service.d/doubt-stack-https.conf
systemctl daemon-reload
systemctl restart tailscaled
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != root ]]; then
  tailscale set --operator="$SUDO_USER"
fi
