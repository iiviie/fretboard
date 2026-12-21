"""bp_comb, but the residual (pick and fret noise, what no note's partials explain) is shared out to the strings
in proportion to their nearby mask energy, so a string's attack moves with it; isolated residual stays put."""

from . import bp_comb

NAME = "bp_split"
LABEL = "Per-string: bp_comb, residual shared out to the strings playing nearby"
PARAMS = {**bp_comb.PARAMS, "residual": "split"}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(residual="split")
