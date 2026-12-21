"""comb's own salience tracker (no model), with bp_comb's hand-position Viterbi and global attack restore:
isolates the note tracker in the A/B against bp_comb."""

from . import comb

NAME = "comb_vit"
LABEL = "Per-string: salience tracker, strings by hand position, harmonic masks, each string shifted"
PARAMS = {**comb.PARAMS, "prior": "viterbi", "restore": True}
VERSION = "1"


def shift_strings(x, sr, open_midi, offsets, **params):
    return comb.shift_strings(x, sr, open_midi, offsets, **{**PARAMS, **params})
