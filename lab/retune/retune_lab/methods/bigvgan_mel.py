"""Neural: move BigVGAN v2's log-mel down k semitones (exactly in Hz) and vocode it back.

The most literal "read the spectrogram, rebuild it in the new tuning": the 128-band log-mel BigVGAN v2 was
trained on (44.1 kHz, music among its training data) is shifted along frequency and the vocoder regenerates a
waveform, phase included, from the shifted picture. Needs the optional `neural` dependency group (torch).

params (see MelVocoder.shift in retune_lab/neural/vocoder.py)
  domain       "varispeed" (default): the mel of a tape-slowed copy, framed on the input's clock, so every
               partial is exactly k semitones lower with its true shape and level, and nothing moves in time
               "lin": shift the linear |STFT| along frequency by interpolation, then take the mel
               "mel": interpolate the log-mel along its own band centres
  tonal_gain   only for "lin": keep partials at their level when the axis is squeezed (see shift_lin)
  envelope     keep the input's long-term spectral envelope (body, mic, room) where it was
"""

import numpy as np

NAME = "bigvgan_mel"
DESCRIPTION = "BigVGAN v2 44k: log-mel shifted k semitones in Hz, re-vocoded (GPU, optional torch)"
PARAMS = {"domain": "varispeed", "tonal_gain": False, "envelope": False}
VERSION = "2"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import bigvgan

    p = {**PARAMS, **params}
    return bigvgan.get().shift(x, sr, semitones, p["domain"], p["tonal_gain"], p["envelope"])
