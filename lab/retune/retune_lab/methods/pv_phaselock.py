"""Phase vocoder with Laroche & Dolson phase locking, time-scaled by 2**(k/12) and resampled back.

Laroche & Dolson, "Improved phase vocoder time-scale modification of audio" (IEEE TSAP 1999). Each frame's
magnitude peaks get a propagated phase (previous synthesis phase + instantaneous frequency * synthesis hop,
trapezoid of the two frames' frequencies, measured with a derivative window so there is no hop aliasing).
Every other bin is locked to the peak whose region it lies in (regions split at the lowest bin between two
peaks): identity locking keeps the analysis phase difference to the peak (beta = 1); scaled locking
multiplies it by beta. Optionally the phases are reset to the analysis phases at pick attacks (frames whose
energy above 1.5 kHz jumps), so an attack keeps its own vertical phase structure.
"""

from __future__ import annotations

import numpy as np
from numba import njit

from . import _gate, _stft

NAME = "pv_phaselock"
DESCRIPTION = "phase vocoder, Laroche-Dolson identity phase locking, + soxr resample"
PARAMS = {"n_fft": 2048, "hop": 256, "beta": 1.0, "reset": False, "floor_db": -90.0, "gate": False}
VERSION = "3"


@njit(cache=True)
def lock_phases(mag, pha, omega, hs, floor, beta, reset):
    T, K = mag.shape
    out = np.empty((T, K))
    out[0] = pha[0]
    peaks = np.empty(K, np.int64)
    for n in range(1, T):
        m = mag[n]
        if reset[n]:
            out[n] = pha[n]
            continue
        npk = 0
        for k in range(1, K - 1):
            if m[k] > floor and m[k] > m[k - 1] and m[k] >= m[k + 1]:
                peaks[npk] = k
                npk += 1
        if npk == 0:
            for k in range(K):
                out[n, k] = out[n - 1, k] + hs * 0.5 * (omega[n - 1, k] + omega[n, k])
            continue
        start = 0
        for i in range(npk):
            p = peaks[i]
            if i < npk - 1:
                q = peaks[i + 1]
                b = p
                for j in range(p + 1, q + 1):
                    if m[j] < m[b]:
                        b = j
                end = b
            else:
                end = K - 1
            php = out[n - 1, p] + hs * 0.5 * (omega[n - 1, p] + omega[n, p])
            for k in range(start, end + 1):
                out[n, k] = php + beta * (pha[n, k] - pha[n, p])
            start = end + 1
    return out


def stretch(x: np.ndarray, sr: int, alpha: float, n_fft: int, hop: int, beta: float, reset: bool, floor_db: float):
    starts, n_out = _stft.stretch_frames(len(x), alpha, hop)
    X, omega, _ = _stft.analyse(x, n_fft, starts)
    mag, pha = np.abs(X), np.angle(X)
    rs = np.zeros(len(starts), dtype=np.bool_)
    if reset:
        rs[_stft.onset_frames(mag, sr, hop / alpha / sr)] = True
    floor = mag.max() * 10 ** (floor_db / 20)
    ph = lock_phases(mag, pha, omega, float(hop), floor, float(beta), rs)
    return _stft.synthesise(mag * np.exp(1j * ph), n_fft, hop, n_out)


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    x = np.asarray(x, np.float64)
    alpha = 2.0 ** (semitones / 12.0)
    y = stretch(x, sr, alpha, p["n_fft"], p["hop"], p["beta"], p["reset"], p["floor_db"])
    y = _stft.resample_back(y, alpha, len(x))
    if p["gate"]:
        y = _gate.gate(y, x, sr, semitones)
    return _stft.finish(y, len(x), sr)
