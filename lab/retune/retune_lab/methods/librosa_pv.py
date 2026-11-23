"""Baseline: librosa.effects.pitch_shift (phase-vocoder time stretch, then resample back to length)."""

import librosa
import numpy as np

NAME = "librosa_pv"
DESCRIPTION = "librosa.effects.pitch_shift (phase vocoder + soxr resample)"
PARAMS = {"bins_per_octave": 12, "res_type": "soxr_hq"}


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    y = librosa.effects.pitch_shift(np.asarray(x, dtype=np.float32), sr=sr, n_steps=semitones, **p)
    return y.astype(np.float32)
