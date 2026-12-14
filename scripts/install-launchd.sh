#!/usr/bin/env bash
# Installs (or reinstalls) the launchd jobs for this checkout. Run on the Mac mini
# from the repo folder:  ./scripts/install-launchd.sh
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
LOGS="$HOME/Library/Logs/LittleChef"
AGENTS="$HOME/Library/LaunchAgents"
mkdir -p "$LOGS" "$AGENTS"
[ -f "$REPO/.env" ] || { echo "Missing $REPO/.env. Copy .env.example and fill it in first."; exit 1; }
chmod 600 "$REPO/.env"

for job in server backup restore-drill; do
  label="com.littlechef.$job"
  dest="$AGENTS/$label.plist"
  sed -e "s|__NODE__|$NODE|g" -e "s|__REPO__|$REPO|g" -e "s|__LOGS__|$LOGS|g" "$REPO/ops/$label.plist" > "$dest"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$dest"
  echo "installed $label"
done

if [ -d /etc/newsyslog.d ]; then
  sed -e "s|__LOGS__|$LOGS|g" -e "s|__OWNER__|$(id -un):staff|g" "$REPO/ops/newsyslog-littlechef.conf" | sudo tee /etc/newsyslog.d/littlechef.conf >/dev/null
  echo "installed log rotation"
fi
echo "Logs: $LOGS"
