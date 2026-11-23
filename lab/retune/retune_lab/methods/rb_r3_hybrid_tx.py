"""rb_r3_hybrid plus the attack transplant: the first 8 ms of each strong pick attack above 2.5 kHz come from
the input, unshifted (see _transient.py). GPL-2.0-or-later.

The low and mid bands, where the notes are, always come from the shifter; only attacks whose >2 kHz
envelope jumps 12 dB or more get the transplant, so a laptop-noise "onset" never pastes unshifted sound in."""

import numpy as np

from . import rb_r3_hybrid

NAME = "rb_r3_hybrid_tx"
DESCRIPTION = "rb_r3_hybrid + each strong attack's first 8 ms above 2.5 kHz taken unshifted from the input"
PARAMS = {"transplant": True}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return rb_r3_hybrid.shift(x, sr, semitones, **{**PARAMS, **params})
