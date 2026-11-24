"""Negative control: the whole recording shifted by the lowest string's offset (the naive 'drop D = down 2')."""

from ._common import uniform_shift

NAME = "uniform_low"
LABEL = "control: uniform shift by the low string's offset"
CONTROL = True


def shift_strings(x, sr, open_midi, offsets, **params):
    return uniform_shift(x, sr, float(offsets[0]), params.get("uniform"))
