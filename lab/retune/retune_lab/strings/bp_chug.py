"""bp_comb with one low-string fix only: a lower note threshold (0.12) and shorter minimum length (3 frames) for
pitches only the lowest string can play, for palm-muted chugs."""

from . import bp_comb

NAME = "bp_chug"
LABEL = "Per-string: bp_comb, faint short low-string notes kept"
PARAMS = {**bp_comb.PARAMS, "low_thr": 0.12, "min_len": 3}
VERSION = bp_comb.VERSION
REQUIRES = bp_comb.REQUIRES
shift_strings = bp_comb.variant(low_thr=0.12, min_len=3)
