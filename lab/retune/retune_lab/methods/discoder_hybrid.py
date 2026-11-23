"""Neural clean-up of a classic shift, as bigvgan_hybrid, with DisCoder (music-trained) doing the re-vocoding.

params
  base         the classic method to shift with (any module in this package; default rb_r3_formant, the
               strongest classic method on the leaderboard)
"""

import importlib

import numpy as np

NAME = "discoder_hybrid"
DESCRIPTION = "classic shift (rb_r3_formant), then DisCoder re-vocodes its log-mel to regenerate phase"
PARAMS = {"base": "rb_r3_formant"}
VERSION = "2"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import discoder

    p = {**PARAMS, **params}
    voc = discoder.get()
    if sr != voc.sr:
        raise ValueError(f"{NAME} works at {voc.sr} Hz, got {sr}")
    base = importlib.import_module(f"{__package__}.{p['base']}")
    y = np.asarray(base.shift(np.asarray(x, np.float32), sr, semitones), np.float32)
    return voc.resynth(y)
