#!/usr/bin/env bash
# Installs a systemd timer that runs scripts/auto-deploy.sh every 2 minutes, so
# the server deploys each release of the CI/CD workflow on its own.
#
#   sudo bash scripts/install-auto-deploy.sh
#
# Follow it:   journalctl -u bingo-auto-deploy -f
# Remove it:   sudo systemctl disable --now bingo-auto-deploy.timer
#              sudo rm /etc/systemd/system/bingo-auto-deploy.service /etc/systemd/system/bingo-auto-deploy.timer

main() {
  set -euo pipefail

  if [[ $EUID -ne 0 ]]; then
    echo "Run this with sudo: sudo bash scripts/install-auto-deploy.sh" >&2
    return 1
  fi

  local repo user
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  user="${SUDO_USER:-}"
  if [[ -z "$user" || "$user" == root ]]; then
    echo "Run this with sudo from the account that owns $repo, not as root." >&2
    return 1
  fi
  if ! id -nG "$user" | grep -qw docker; then
    echo "$user is not in the docker group. Run: sudo usermod -aG docker $user" >&2
    return 1
  fi
  if [[ ! -f "$repo/.env.local" ]]; then
    echo "Missing $repo/.env.local. Create it first (README, \"Run with Docker\")." >&2
    return 1
  fi

  cat >/etc/systemd/system/bingo-auto-deploy.service <<EOF
[Unit]
Description=Deploy the latest Bingo Night release
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$user
WorkingDirectory=$repo
ExecStart=/bin/bash "$repo/scripts/auto-deploy.sh"
EOF

  cat >/etc/systemd/system/bingo-auto-deploy.timer <<EOF
[Unit]
Description=Check for a new Bingo Night release every 2 minutes

[Timer]
OnActiveSec=30s
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload
  systemctl enable --now bingo-auto-deploy.timer

  echo
  echo "Automatic deployment is on. The server checks GitHub every 2 minutes."
  echo "Follow deploys with:  journalctl -u bingo-auto-deploy -f"
}

main "$@"
exit
