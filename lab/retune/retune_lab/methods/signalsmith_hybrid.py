"""The all-MIT pipeline: signalsmith_formant, then the same loudness match and attack handling as
rb_r3_hybrid_tx (_level.py, _transient.py). Everything after the engine is a few filters and gains, easy
to port next to Signalsmith's official WASM build if this ever runs in the browser."""

import numpy as np

from . import _align, _level, _transient, signalsmith_formant

NAME = "signalsmith_hybrid"
DESCRIPTION = "signalsmith_formant + short-term loudness match + pre-attack clamp + attack transplant (all MIT)"
PARAMS = {"transplant": True}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    y = signalsmith_formant.shift(x, sr, semitones)
    x = np.nan_to_num(np.asarray(x, dtype=np.float32).reshape(-1))
    if len(x) == 0 or semitones == 0 or not np.any(x):
        return y
    y = _level.match(y, x, sr)
    return _align.limit(_transient.restore(y, x, sr, pre=True, transplant=p["transplant"]), sr)
