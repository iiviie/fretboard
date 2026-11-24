"""bp_comb, but each part goes through the full hybrid shifter (attack handling per masked part, as comb does)
instead of once on the sum: isolates what the global attack restore is worth."""

from . import bp_comb

NAME = "bp_raw"
LABEL = "Per-string: bp_comb with attack handling per part"
PARAMS = {**bp_comb.PARAMS, "restore": False}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(restore=False)
