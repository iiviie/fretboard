"""Signalsmith Stretch, default preset. MIT (see _signalsmith.py)."""

import numpy as np

from . import _align, _signalsmith

NAME = "signalsmith"
DESCRIPTION = "Signalsmith Stretch (python-stretch 0.3.1), default preset, no formant compensation"
PARAMS = {"preset": "default", "tonality_hz": 0.0}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _signalsmith.engine, x, sr, semitones, {**PARAMS, **params})
