"""Negative control: no shift at all (every note on an unmoved string is right, every moved one wrong)."""

import numpy as np

NAME = "none"
LABEL = "control: no shift"
CONTROL = True


def shift_strings(x, sr, open_midi, offsets, **params):
    return np.asarray(x, np.float32).copy()
