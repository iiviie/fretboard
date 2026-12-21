#!/usr/bin/env bash
# Run a command in the lab with the second machine's cache and thread settings (see README "Running on the
# second machine"). From the lab copy on that machine:  bash scripts/remote_env.sh uv run python -m ...
set -euo pipefail
export UV_CACHE_DIR=~/fretboard-retune/uv-cache
export RETUNE_CACHE=~/fretboard-retune/cache RETUNE_MAIN_REPO=~/fretboard-retune/cache
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMBA_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
# A numba cache per lab copy: the shared ~/fretboard-retune/numba-cache holds other copies' compiled pYIN, and
# loading it here crashed the process outright (no traceback) on the first monophonic item.
export NUMBA_CACHE_DIR=${NUMBA_CACHE_DIR:-"$(cd "$(dirname "$0")/.." && pwd)/.numba-cache"}
exec "$@"
