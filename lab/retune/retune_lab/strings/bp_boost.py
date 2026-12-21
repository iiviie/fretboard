"""bp_comb with one low-string fix only: a 15 dB bass lift on the tracker's copy of the input (the audio itself is
untouched), to give back the low string's fundamental a laptop mic loses."""

from . import bp_comb

NAME = "bp_boost"
LABEL = "Per-string: bp_comb, tracker hears a bass-lifted copy"
PARAMS = {**bp_comb.PARAMS, "bass_boost_db": 15.0}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(bass_boost_db=15.0)
