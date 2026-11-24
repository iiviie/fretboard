"""bp_bass with signalsmith_hybrid's engine (MIT) inside instead of rb_r3_hybrid's (GPL)."""

from . import bp_comb

NAME = "bp_bass_ss"
LABEL = "Per-string: bp_bass with the Signalsmith shifter inside"
PARAMS = {**bp_comb.PARAMS, **bp_comb.LOW_FIXES, "prior": "viterbi_bass", "uniform": "signalsmith_hybrid"}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(**bp_comb.LOW_FIXES, prior="viterbi_bass", uniform="signalsmith_hybrid")
