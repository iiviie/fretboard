"""bp_comb with one low-string fix only: the octave check (_basicpitch.fix_octaves) for notes heard an octave up
because their fundamental is missing."""

from . import bp_comb

NAME = "bp_octave"
LABEL = "Per-string: bp_comb with the octave check"
PARAMS = {**bp_comb.PARAMS, "octave_fix": True}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(octave_fix=True)
