"""Rubber Band R3 ("finer") with its short-window mode, formants shifted. GPL-2.0-or-later (see _rubberband.py).

R3's OptionWindowShort: shorter analysis windows, so attacks smear less in time but the low strings get less
frequency resolution. About twice as fast as the standard R3 window."""

import numpy as np

from . import _align, _rubberband

NAME = "rb_r3_short"
DESCRIPTION = "Rubber Band 3.3 R3 finer engine, short window, formants move with pitch (pylibrb)"
PARAMS = {"engine": "finer", "formants": False, "window": "short"}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _rubberband.engine, x, sr, semitones, {**PARAMS, **params})
