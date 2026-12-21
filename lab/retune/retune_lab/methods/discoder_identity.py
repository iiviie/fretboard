"""Control: DisCoder resynthesis with no shift (mel and straight back): the ceiling of discoder_mel."""

import numpy as np

NAME = "discoder_identity"
CONTROL = True
DESCRIPTION = "control: DisCoder mel -> audio with no shift (vocoder ceiling)"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    from ..neural import discoder

    return discoder.get().resynth(np.asarray(x, np.float32))
