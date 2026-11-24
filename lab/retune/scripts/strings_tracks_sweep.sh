#!/usr/bin/env bash
# Tracker settings on the drop-D items (clean and laptop copies): scripts/strings_tracks_check.py per setting.
#   bash scripts/strings_tracks_sweep.sh '{"octave_fix": true}|viterbi' ...
cd "$(dirname "$0")/.."
IT="B/model_stdpower/dropD D/lap_model_stdpower/dropD I/idmt_AR_riff/dropD D/lap_idmt_AR_riff/dropD D/lap_model_open/dropD D/lap_idmt_LP_barre/dropD B/model_chugs/dropD D/lap_model_chugs/dropD D/lap_idmt_FS_riff/dropD"
for cfg in "$@"; do
  echo "== $cfg"
  KW="${cfg%|*}" PRIOR="${cfg#*|}" bash scripts/remote_env.sh uv run --group pitch python scripts/strings_tracks_check.py $IT 2>&1 | tail -9
done
