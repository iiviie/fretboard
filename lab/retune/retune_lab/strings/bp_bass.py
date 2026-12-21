"""bp_comb with the low-string fixes (bp_comb.LOW_FIXES): notes heard an octave up for lack of a fundamental
(laptop mic) moved down when their odd half-multiple partials say so, a bass lift on the tracker's copy of the
input, a lower note threshold and shorter minimum length where only the lowest string can play (palm-muted
chugs), and low-register notes leaning to the lowest string."""

from . import bp_comb

NAME = "bp_bass"
LABEL = "Per-string: bp_comb tuned for the low string (octave check, chugs, bass-register prior)"
PARAMS = {**bp_comb.PARAMS, **bp_comb.LOW_FIXES, "prior": "viterbi_bass"}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(**bp_comb.LOW_FIXES, prior="viterbi_bass")
