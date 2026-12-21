#!/usr/bin/env bash
# One clean, complete eval on the GPU box (see README "Running on the second machine").
# Run from ~/fretboard-retune/retune-eval:  nohup bash scripts/remote_full_run.sh > full_run.log 2>&1 &
set -euo pipefail
export UV_CACHE_DIR=~/fretboard-retune/uv-cache
export RETUNE_CACHE=~/fretboard-retune/cache RETUNE_MAIN_REPO=~/fretboard-retune/cache
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMBA_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
export NUMBA_CACHE_DIR=~/fretboard-retune/numba-cache
JOBS=${JOBS:-4}
uptime
echo "== warm the numba cache with a single process"
uv run --group neural python -m retune_lab.run --methods librosa_pv --items B/model_single/k2 --jobs 1 --no-report --fresh > /dev/null
echo "== neural prerender on the GPU (one process; reuses cached outputs whose key is unchanged)"
time uv run --group neural python -m retune_lab.neural.bench prerender
echo "== runner: every method, all tiers, k=2,4, ViSQOL on, fresh results"
time CUDA_VISIBLE_DEVICES= uv run --group neural python -m retune_lab.run --jobs "$JOBS" --fresh
uptime
echo "== finished"
