#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

echo "=== GoodAIList Daily Radar — Linux Server Setup ==="

for bin in docker node; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "ERROR: '$bin' is required but not installed." >&2
    exit 1
  fi
done

if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: 'docker compose' plugin is required." >&2
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  TOKEN="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  sed -i "s/^AGENT_BRIDGE_TOKEN=.*/AGENT_BRIDGE_TOKEN=${TOKEN}/" .env
  sed -i "s/^BRIDGE_MODE=.*/BRIDGE_MODE=http/" .env
  echo "Created .env from .env.example (generated AGENT_BRIDGE_TOKEN, set BRIDGE_MODE=http)."
else
  echo ".env already exists; keeping existing values."
fi

PUID_VAL="${PUID:-$(id -u)}"
PGID_VAL="${PGID:-$(id -g)}"
mkdir -p data/debug
if [ "$(id -u)" -eq 0 ]; then
  chown -R "${PUID_VAL}:${PGID_VAL}" data
fi

echo ""
echo "=== UFW Firewall Rules (Docker subnet 172.29.0.0/24 -> ports 8889 & 8991) ==="
if command -v ufw >/dev/null 2>&1; then
  sudo ufw status || true
  echo "Ensure these scoped rules exist on your Ubuntu host:"
  echo "  sudo ufw allow from 172.29.0.0/24 to any port 8889 proto tcp comment 'radar->strata'"
  echo "  sudo ufw allow from 172.29.0.0/24 to any port 8991 proto tcp comment 'radar->agent-bridge'"
else
  echo "ufw not installed; verify host firewall allows 172.29.0.0/24 -> 8889, 8991."
fi

echo ""
echo "=== Host Agent Bridge systemd unit ==="
UNIT_DEST="/etc/systemd/system/radar-agent-bridge.service"
SERVICE_USER="${SUDO_USER:-$(whoami)}"
if [ "$(id -u)" -eq 0 ]; then
  sed \
    -e "s|/opt/reporadar|${REPO_DIR}|g" \
    -e "s|^User=.*|User=${SERVICE_USER}|" \
    -e "s|^Group=.*|Group=${SERVICE_USER}|" \
    deploy/radar-agent-bridge.service > "$UNIT_DEST"
  systemctl daemon-reload
  systemctl enable --now radar-agent-bridge.service
  systemctl status radar-agent-bridge.service --no-pager || true
else
  echo "Run as root/sudo to install systemd service automatically, or execute:"
  echo "  sudo sed -e 's|/opt/reporadar|${REPO_DIR}|g' -e 's|^User=.*|User=${SERVICE_USER}|' -e 's|^Group=.*|Group=${SERVICE_USER}|' deploy/radar-agent-bridge.service | sudo tee ${UNIT_DEST} >/dev/null"
  echo "  sudo systemctl daemon-reload && sudo systemctl enable --now radar-agent-bridge.service"
fi

echo ""
echo "=== Building and starting Docker Compose (radar) ==="
PUID="$PUID_VAL" PGID="$PGID_VAL" docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml ps

echo ""
echo "Done. Check health at http://127.0.0.1:${WEB_PORT:-8088}/api/health"
