"""Rubber Band R3 ("finer") engine with formant preservation. GPL-2.0-or-later (see _rubberband.py)."""

import numpy as np

from . import _align, _rubberband

NAME = "rb_r3_formant"
DESCRIPTION = "Rubber Band 3.3 R3 finer engine, offline, formants preserved (pylibrb, 1024-sample blocks)"
PARAMS = {"engine": "finer", "formants": True, "formant_scale": 0.0, "window": "standard"}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
