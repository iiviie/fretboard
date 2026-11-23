"""Neural clean-up of a classic shift: shift with a classic method, then re-vocode its output with BigVGAN v2.

The idea under test: the classic method gets the pitch and timing right but leaves phase artefacts
(phasiness, smeared attacks); BigVGAN, given only that output's log-mel (magnitudes), regenerates phase from
scratch and so might drop those artefacts. Needs the optional `neural` dependency group (torch).

params
  base         the classic method to shift with (any module in this package; default rb_r3_formant, the
               strongest classic method on the leaderboard)
"""

import importlib

import numpy as np

NAME = "bigvgan_hybrid"
DESCRIPTION = "classic shift (rb_r3_formant), then BigVGAN v2 re-vocodes its log-mel to regenerate phase"
PARAMS = {"base": "rb_r3_formant"}
VERSION = "2"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import bigvgan

    p = {**PARAMS, **params}
    voc = bigvgan.get()
    if sr != voc.sr:
        raise ValueError(f"{NAME} works at {voc.sr} Hz, got {sr}")
    base = importlib.import_module(f"{__package__}.{p['base']}")
    y = np.asarray(base.shift(np.asarray(x, np.float32), sr, semitones), np.float32)
    return voc.resynth(y)
