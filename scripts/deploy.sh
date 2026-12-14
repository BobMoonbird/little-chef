#!/usr/bin/env bash
# Update the Mac mini to the latest main: pull, install, test, build, snapshot, restart.
# Database migrations run when the server starts, after a fresh snapshot is taken here.
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
pnpm install --frozen-lockfile
pnpm test
pnpm build
if [ -f apps/server/dist/backup.js ] && [ -f .env ]; then
  echo "Taking a snapshot before migrating..."
  node --env-file=.env apps/server/dist/backup.js || { echo "Backup failed; not restarting."; exit 1; }
fi
launchctl kickstart -k "gui/$(id -u)/com.littlechef.server"
sleep 2
curl -fsS "http://127.0.0.1:${PORT:-8787}/health" && echo && echo "Deployed."
