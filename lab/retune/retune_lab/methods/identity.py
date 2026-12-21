"""Negative control: return the input unchanged (no shift at all)."""

import numpy as np

NAME = "identity"
CONTROL = True
DESCRIPTION = "control: no shift"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return np.asarray(x, dtype=np.float32).copy()
