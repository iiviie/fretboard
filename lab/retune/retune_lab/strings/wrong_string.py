"""Negative control: the leading method's machinery (bp_bass: notes, strings, masks), but each string gets the
next string's offset (drop D moves the A string instead of the low E): right machinery, wrong assignment.
Falls back to comb's machinery where onnxruntime is missing."""

import importlib.util

from . import bp_bass, comb

NAME = "wrong_string"
LABEL = "control: bp_bass with the offsets rotated by one string"
CONTROL = True
VERSION = "2"


def shift_strings(x, sr, open_midi, offsets, **params):
    offs = list(offsets)
    rot = offs[-1:] + offs[:-1]
    if rot == offs:  # all equal: nothing to rotate; move the low string the other way instead
        rot = [-offs[0] or 1] + offs[1:]
    base = bp_bass if importlib.util.find_spec("onnxruntime") else comb
    return base.shift_strings(x, sr, open_midi, rot, **params)
