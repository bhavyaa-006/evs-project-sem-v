#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_PID=""
FRONTEND_PID=""

stop_processes() {
  for process_id in "$BACKEND_PID" "$FRONTEND_PID"; do
    if [[ -n "$process_id" ]]; then
      kill "$process_id" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}

trap stop_processes EXIT INT TERM

cd "$ROOT_DIR/backend"
if [[ -x "$ROOT_DIR/backend/.venv/bin/uvicorn" ]]; then
  "$ROOT_DIR/backend/.venv/bin/uvicorn" app.main:app --reload --host 0.0.0.0 --port 8000 &
else
  uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 &
fi
BACKEND_PID=$!

cd "$ROOT_DIR/frontend"
npm run dev -- --host 0.0.0.0 &
FRONTEND_PID=$!

wait
