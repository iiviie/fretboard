#!/usr/bin/env bash
# The per-string A/B on the second machine. From its lab copy (e.g. ~/fretboard-retune/retune-strings-methods):
#   nohup bash scripts/remote_strings_run.sh [extra run args] > strings_run.log 2>&1 &
set -euo pipefail
cd "$(dirname "$0")/.."
JOBS=${JOBS:-3}
uptime
bash scripts/remote_env.sh uv sync --group pitch > /dev/null
time bash scripts/remote_env.sh uv run --group pitch python -m retune_lab.run --strings --jobs "$JOBS" --no-visqol "$@"
uptime
echo "== finished"
