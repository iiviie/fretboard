"""basic-pitch notes (_basicpitch.py), strings by a Viterbi over the fretting hand's position
(_track.assign_viterbi), comb's harmonic Wiener masks, each group of strings shifted by its offset, the residual
left unshifted, and the hybrid shifter's attack handling done once on the sum against the recording.
Needs onnxruntime (a base dependency); the model is fetched into the retune cache on first use.

The bp_* files are this pipeline with one thing changed each, for the A/B."""

from __future__ import annotations

import numpy as np

from . import _basicpitch, comb
from ._common import check_args, mask_fft, uniform_shift
from ._track import assign

NAME = "bp_comb"
LABEL = "Per-string: notes from basic-pitch, strings by hand position, harmonic masks, each string shifted"
PARAMS = {**comb.PARAMS, "note_thr": 0.3, "prior": "viterbi", "restore": True}
VERSION = "2"
REQUIRES = ("onnxruntime",)
TRACKER_KEYS = ("note_thr", "octave_fix", "bass_boost_db", "low_thr", "min_len")  # _basicpitch.tracks() options
# The low-string fixes (bp_bass*): octave check, bass emphasis for the tracker, a lower threshold where only the
# lowest string can play, short notes kept (palm-muted chugs), and the bass-register prior.
LOW_FIXES = {"octave_fix": True, "bass_boost_db": 15.0, "low_thr": 0.12, "min_len": 3}


def shift_strings(x: np.ndarray, sr: int, open_midi: list[int], offsets: list[int], **params) -> np.ndarray:
    p = {**PARAMS, **params}
    x, open_midi, offsets = check_args(x, open_midi, offsets)
    if len(set(offsets)) == 1 or len(x) < 2048 or not np.any(x):
        return uniform_shift(x, sr, offsets[0], p["uniform"])
    _, hop = mask_fft(sr)
    trs = p.get("tracks")
    tk = {k: p[k] for k in TRACKER_KEYS if k in p}
    if trs is None:
        trs = assign(_basicpitch.tracks(x, sr, open_midi, hop, **tk), open_midi, p["prior"])
    q = {k: v for k, v in p.items() if k not in TRACKER_KEYS and k != "tracks"}
    return comb.shift_strings(x, sr, open_midi, offsets, tracks=trs, **q)


def variant(**changes):
    """shift_strings with some PARAMS changed (for the bp_* A/B files)."""
    def f(x, sr, open_midi, offsets, **params):
        return shift_strings(x, sr, open_midi, offsets, **{**changes, **params})
    return f
