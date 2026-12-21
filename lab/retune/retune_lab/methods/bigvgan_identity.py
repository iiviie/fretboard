"""Control: BigVGAN v2 resynthesis with no shift (mel and straight back): the ceiling of every BigVGAN method.

Scored against the input it shows what the vocoder alone costs; it never shifts, so as a candidate it fails."""

import numpy as np

NAME = "bigvgan_identity"
CONTROL = True
DESCRIPTION = "control: BigVGAN v2 mel -> audio with no shift (vocoder ceiling)"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import bigvgan

    return bigvgan.get().resynth(np.asarray(x, np.float32))
