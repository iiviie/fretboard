"""Upper bound: the true per-string stems (hexaphonic pickup channels, or the notes each string played), each
shifted by its own offset with the default uniform shifter and summed; whatever the stems don't account for
(the mix's own non-linearity) unshifted. Needs the stems: never offered to the app."""

import numpy as np

from ._common import check_args, uniform_shift

NAME = "oracle_stems"
LABEL = "oracle: true per-string stems, each shifted"
ORACLE = True
CONTROL = True
NEEDS = ("stems",)


def shift_strings(x, sr, open_midi, offsets, stems=None, **params):
    x, open_midi, offsets = check_args(x, open_midi, offsets)
    stems = np.asarray(stems, np.float32)[:, : len(x)]
    y = x - stems.sum(axis=0)
    for s, o in enumerate(offsets):
        y = y + uniform_shift(stems[s], sr, o, params.get("uniform"))
    return y.astype(np.float32)
