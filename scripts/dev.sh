#!/usr/bin/env bash
# macOS/Linux: starts all three services in one terminal (Ctrl+C stops them).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
trap 'kill 0' EXIT
(cd "$root/ai-service" && .venv/bin/uvicorn app.main:app --reload --port 8000) &
(cd "$root/backend" && npm run start:dev) &
(cd "$root/frontend" && npm run dev) &
wait
