#!/usr/bin/env bash
# Run as root. Uses Tailscale's signed Ubuntu 24.04 package repository.
set -euo pipefail
if [[ "$EUID" -ne 0 ]]; then
  echo 'Run this script with sudo.' >&2
  exit 1
fi
source /etc/os-release
if [[ "${ID:-}" != ubuntu || "${VERSION_CODENAME:-}" != noble ]]; then
  echo 'This installer supports Ubuntu 24.04 (noble).' >&2
  exit 1
fi
task_tmp=$(mktemp -d)
trap 'rm -rf "$task_tmp"' EXIT
curl --fail --silent --show-error --location https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o "$task_tmp/key.gpg"
curl --fail --silent --show-error --location https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list -o "$task_tmp/tailscale.list"
install -m 0644 "$task_tmp/key.gpg" /usr/share/keyrings/tailscale-archive-keyring.gpg
install -m 0644 "$task_tmp/tailscale.list" /etc/apt/sources.list.d/tailscale.list
apt-get update -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/tailscale.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
DEBIAN_FRONTEND=noninteractive apt-get install -y tailscale
systemctl enable --now tailscaled
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != root ]]; then
  tailscale set --operator="$SUDO_USER"
  loginctl enable-linger "$SUDO_USER"
fi
