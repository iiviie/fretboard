"""Negative control: the baseline shifting one semitone too little (k-1)."""

import numpy as np

from . import librosa_pv

NAME = "wrong_less"
CONTROL = True
DESCRIPTION = "control: librosa_pv by k-1 semitones"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return librosa_pv.shift(x, sr, semitones + (1 if semitones < 0 else -1))
