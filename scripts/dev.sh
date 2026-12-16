#!/usr/bin/env bash
# macOS/Linux: starts all three services in one terminal (Ctrl+C stops them).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
for need in ai-service/.venv/bin/uvicorn backend/node_modules frontend/node_modules; do
  if [ ! -e "$root/$need" ]; then
    echo "Not set up yet (missing $need). Follow \"Run it on macOS / Linux\" in README.md first." >&2
    exit 1
  fi
done
trap 'kill 0' EXIT
(cd "$root/ai-service" && .venv/bin/uvicorn app.main:app --reload --port 8000) &
(cd "$root/backend" && npm run start:dev) &
(cd "$root/frontend" && npm run dev) &
wait
