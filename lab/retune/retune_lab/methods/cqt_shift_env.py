"""cqt_shift, then the input's coarse spectral envelope put back (see _envelope.py).

Body and air modes, the pickup/amp/mic EQ and the room stay at their frequencies in a real detune, so after
the shift the coarse envelope (bands max(300 Hz, 1/2 octave) wide, 50 ms) is corrected back to the input's.
The smoothing is far wider than the harmonic spacing, so pluck/pickup comb notches still move with pitch.
"""

import numpy as np

from . import _envelope, _stft, cqt_shift

NAME = "cqt_shift_env"
DESCRIPTION = "cqt_shift + coarse envelope corrected back to the input's"
PARAMS = {"min_bw": 300.0, "frac_oct": 0.5, "t_smooth": 0.05, "max_db": 12.0}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    env = {k: params.pop(k, v) for k, v in PARAMS.items()}
    y = cqt_shift.shift(x, sr, semitones, **params)
    return _stft.finish(_envelope.match(y, x, sr, **env), len(x), sr)
