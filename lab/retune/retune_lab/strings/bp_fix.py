"""bp_bass without the bass-register prior (hand-position Viterbi only): isolates what the prior is worth."""

from . import bp_comb

NAME = "bp_fix"
LABEL = "Per-string: bp_comb with the low-string tracker fixes, no bass prior"
PARAMS = {**bp_comb.PARAMS, **bp_comb.LOW_FIXES}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(**bp_comb.LOW_FIXES)
