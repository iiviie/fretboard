"""Neural clean-up of a classic shift: shift with a classic method, then re-vocode its output with BigVGAN v2.

The idea under test: the classic method gets the pitch and timing right but leaves phase artefacts
(phasiness, smeared attacks); BigVGAN, given only that output's log-mel (magnitudes), regenerates phase from
scratch and so might drop those artefacts. Needs the optional `neural` dependency group (torch).

params
  base         the classic method to shift with (any module in this package; default librosa_pv)
"""

import importlib

import numpy as np

NAME = "bigvgan_hybrid"
DESCRIPTION = "classic shift (librosa_pv), then BigVGAN v2 re-vocodes its log-mel to regenerate phase"
PARAMS = {"base": "librosa_pv"}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import bigvgan as bv

    p = {**PARAMS, **params}
    if sr != bv.SR:
        raise ValueError(f"bigvgan_hybrid works at {bv.SR} Hz, got {sr}")
    base = importlib.import_module(f"{__package__}.{p['base']}")
    y = np.asarray(base.shift(np.asarray(x, np.float32), sr, semitones), np.float32)
    return bv.resynth(y)
