"""Rubber Band R3 with the spectral envelope kept 50 % in place (partial formant preservation). GPL-2.0-or-later.

formant_keep=0.50: the envelope moves down by ratio**(1-0.50) instead of not at all (rb_r3_formant) or all the
way with the pitch (rb_r3). Body and room resonances are fixed in Hz, but the pluck/pickup comb is indexed by
harmonic and should move; a part-way envelope is the compromise. See _rubberband.py."""

import numpy as np

from . import _align, _rubberband

NAME = "rb_r3_formant50"
DESCRIPTION = "Rubber Band R3, formants 50 % preserved (formant_scale = ratio**-0.50)"
PARAMS = {"engine": "finer", "formants": True, "formant_keep": 0.50, "window": "standard"}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
