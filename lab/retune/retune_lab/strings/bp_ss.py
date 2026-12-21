"""bp_comb with signalsmith_hybrid's engine (MIT) inside instead of rb_r3_hybrid's (GPL)."""

from . import bp_comb

NAME = "bp_ss"
LABEL = "Per-string: bp_comb with the Signalsmith shifter inside"
PARAMS = {**bp_comb.PARAMS, "uniform": "signalsmith_hybrid"}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(uniform="signalsmith_hybrid")
