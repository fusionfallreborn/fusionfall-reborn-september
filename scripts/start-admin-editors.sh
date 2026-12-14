#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-8788}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "Starting FusionFall Reborn Local Content Studio at http://127.0.0.1:${PORT}/"
exec python3 -B "$REPO_ROOT/editors/studio-server.py" --host 127.0.0.1 --port "$PORT"
