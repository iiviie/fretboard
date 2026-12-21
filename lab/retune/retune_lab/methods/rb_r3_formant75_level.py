"""rb_r3_formant75 with the input's short-term loudness put back (see _level.py). GPL-2.0-or-later.

The two stage-2 wins together: envelope kept 75 % in place (best of the formant_keep sweep on A and D) and
the slow ±3 dB loudness match (rb_r3_formant_level). Also the base of the rb_r3_hybrid* methods, so their
A/B against this file isolates what the attack handling does."""

import numpy as np

from . import _align, _level, _rubberband

NAME = "rb_r3_formant75_level"
DESCRIPTION = "Rubber Band R3, formants 75 % preserved, short-term loudness matched to the input"
PARAMS = {"engine": "finer", "formants": True, "formant_keep": 0.75, "window": "standard"}
VERSION = "1"


def base(x: np.ndarray, sr: int, semitones: float, params: dict) -> np.ndarray:
    """Shared with rb_r3_hybrid*: aligned R3 output at formant_keep 0.75, loudness matched, not yet limited."""
    y = _align.run("rb_r3_formant75", _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
    x = np.nan_to_num(np.asarray(x, dtype=np.float32).reshape(-1))
    if len(x) == 0 or semitones == 0:
        return y
    return _level.match(y, x, sr)


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.limit(base(x, sr, semitones, params), sr)
