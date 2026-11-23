"""Neural: like bigvgan_mel, with DisCoder (ETH 2025, MIT), a 44.1 kHz mel vocoder trained on music (Jamendo).

DisCoder's own 128-band log-mel (1024-point STFT, hop 256) is shifted k semitones in Hz and vocoded; the model
hears the input at -24 LUFS, as in training, and the output is brought back to the input's level. Needs the
optional `neural` dependency group (torch).

params
  domain       "mel" (default) or "lin", as in bigvgan_mel
  tonal_gain   only for "lin"
"""

import numpy as np

NAME = "discoder_mel"
DESCRIPTION = "DisCoder 44k (music-trained): log-mel shifted k semitones in Hz, re-vocoded (GPU, optional torch)"
PARAMS = {"domain": "mel", "tonal_gain": False}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import discoder

    p = {**PARAMS, **params}
    return discoder.get().shift(x, sr, semitones, p["domain"], p["tonal_gain"])
