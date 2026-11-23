"""Rubber Band R2 ("faster") engine, a cheaper reference. GPL-2.0-or-later (see _rubberband.py)."""

import numpy as np

from . import _align, _rubberband

NAME = "rb_r2"
DESCRIPTION = "Rubber Band 3.3 R2 faster engine, offline, crisp transients, formants move (pylibrb)"
PARAMS = {"engine": "faster", "formants": False, "window": "standard", "transients": "crisp", "detector": "compound",
          "phase": "laminar", "smoothing": False}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
