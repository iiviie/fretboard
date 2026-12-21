"""Negative control: the whole recording shifted by the mean of the string offsets (drop D: -1/3 semitone)."""

import numpy as np

from ._common import uniform_shift

NAME = "uniform_mean"
LABEL = "control: uniform shift by the mean offset"
CONTROL = True


def shift_strings(x, sr, open_midi, offsets, **params):
    return uniform_shift(x, sr, float(np.mean(offsets)), params.get("uniform"))
