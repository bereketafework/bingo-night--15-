#!/usr/bin/env bash
# Redeploys Bingo Night when the `production` branch on GitHub moves.
#
# The CI/CD workflow (.github/workflows/ci-cd.yml) moves `production` to each
# commit on main that passes its checks. A systemd timer runs this script every
# 2 minutes (install it with: sudo bash scripts/install-auto-deploy.sh). When
# `production` points to a commit that is not deployed yet, the script checks
# it out and rebuilds the containers.
#
# Deploy right away instead of waiting for the timer:  bash scripts/auto-deploy.sh
# Settings (environment variables): DEPLOY_BRANCH (default production),
# ENV_FILE (default .env.local in the repository).

# Everything runs inside main() so bash has read the whole file before the
# checkout below replaces it with the new version.
main() {
  set -euo pipefail

  local repo branch env_file state remote
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  branch="${DEPLOY_BRANCH:-production}"
  env_file="${ENV_FILE:-$repo/.env.local}"
  # Kept inside .git so checkouts never touch it.
  state="$repo/.git/deployed-commit"
  cd "$repo"

  # The timer and a manual run must not deploy at the same time.
  exec 9>"$repo/.git/auto-deploy.lock"
  if ! flock -n 9; then
    echo "Another deploy is already running."
    return 0
  fi

  if ! git fetch --quiet origin "+refs/heads/$branch:refs/remotes/origin/$branch"; then
    echo "Could not fetch '$branch' from GitHub (offline, or CI has not released anything yet). Will retry."
    return 0
  fi

  remote="$(git rev-parse "origin/$branch")"
  if [[ -f "$state" && "$(<"$state")" == "$remote" ]]; then
    return 0
  fi

  if [[ ! -f "$env_file" ]]; then
    echo "Missing $env_file. Create it first (README, \"Run with Docker\")." >&2
    return 1
  fi

  echo "Deploying $(git log -1 --format='%h %s' "$remote")"
  # Untracked and ignored files such as .env.local are left alone.
  git checkout --quiet --force --detach "$remote"
  # --wait fails the deploy if the new containers do not become healthy. If the
  # build itself fails, the old containers keep running. Either way the commit
  # is not recorded, so the next run tries again.
  docker compose --env-file "$env_file" up -d --build --wait --wait-timeout 300
  echo "$remote" >"$state"
  # Remove the previous image, which the rebuild left untagged.
  docker image prune -f >/dev/null
  echo "Deployed $(git rev-parse --short HEAD)."
}

main "$@"
exit
