"""Negative control: varispeed (tape-style resampling).

The pitch drops by the right amount but the recording also slows down, so the output is *longer* than the
input: it breaks the same-length contract and every note lands late. The harness must catch this."""

import numpy as np
from scipy import signal

NAME = "resample"
CONTROL = True
DESCRIPTION = "control: varispeed (right pitch, wrong tempo and length)"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    ratio = 2.0 ** (-semitones / 12.0)  # play back slower to go down: more samples
    n = int(round(len(x) * ratio))
    return signal.resample(np.asarray(x, dtype=np.float64), n).astype(np.float32)
