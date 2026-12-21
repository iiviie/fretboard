"""rb_r3_formant75_level, then no smear before the pick attacks (see _transient.py). GPL-2.0-or-later.

Before each real attack in the input, the shifted output's band envelopes may not rise above the input's
(times the band's normal level ratio, +2 dB). Gain only, smoothed, so timing and phase stay as R3 made them;
where the previous note is still ringing the clamp is ~1 and nothing changes."""

import numpy as np

from . import _align, _transient, rb_r3_formant75_level

NAME = "rb_r3_hybrid"
DESCRIPTION = "R3 formants 75 % + loudness match, pre-attack smear clamped to the input's envelope"
PARAMS = {"transplant": False}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    y = rb_r3_formant75_level.base(x, sr, semitones, {})
    x = np.nan_to_num(np.asarray(x, dtype=np.float32).reshape(-1))
    if len(x) == 0 or semitones == 0 or not np.any(x):
        return y
    return _align.limit(_transient.restore(y, x, sr, pre=True, transplant=p["transplant"]), sr)
