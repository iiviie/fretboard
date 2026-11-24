"""Negative control: the baseline's masks, but each string gets the next string's offset (drop D moves the A
string instead of the low E): right machinery, wrong assignment."""

from . import comb

NAME = "wrong_string"
LABEL = "control: comb with the offsets rotated by one string"
CONTROL = True


def shift_strings(x, sr, open_midi, offsets, **params):
    offs = list(offsets)
    rot = offs[-1:] + offs[:-1]
    if rot == offs:  # all equal: nothing to rotate; move the low string the other way instead
        rot = [-offs[0] or 1] + offs[1:]
    return comb.shift_strings(x, sr, open_midi, rot, **params)
