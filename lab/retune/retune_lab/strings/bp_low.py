"""bp_comb, but a note that several strings can play leans to the lowest of them (drop-tuning riffs)."""

from . import bp_comb

NAME = "bp_low"
LABEL = "Per-string: bp_comb, notes lean to the lowest string that can play them"
PARAMS = {**bp_comb.PARAMS, "prior": "viterbi_low"}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(prior="viterbi_low")
