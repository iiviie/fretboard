"""rb_r3_formant, then the input's short-term (400 ms, K-weighted) loudness put back. GPL-2.0-or-later.

Formant preservation shifts loudness by up to ~1 LU against the ground truth; a real detune doesn't. See
_level.py: a slow gain (±3 dB at most), not an overall normalisation, and never above the no-clip ceiling."""

import numpy as np

from . import _align, _level, _rubberband

NAME = "rb_r3_formant_level"
DESCRIPTION = "Rubber Band R3, formants preserved, short-term loudness matched to the input"
PARAMS = {"engine": "finer", "formants": True, "window": "standard"}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    y = _align.run("rb_r3_formant", _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
    x = np.nan_to_num(np.asarray(x, dtype=np.float32).reshape(-1))
    if len(x) == 0 or semitones == 0:
        return y
    return _align.limit(_level.match(y, x, sr), sr)
