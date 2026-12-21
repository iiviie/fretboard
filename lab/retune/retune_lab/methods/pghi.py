"""Phase-gradient heap integration ("phase vocoder done right"), time-scaled by 2**(k/12) and resampled back.

Průša & Holighaus, "Phase vocoder done right" (EUSIPCO 2017), after Průša, Balazs & Søndergaard's PGHI
(IEEE/ACM TASLP 2017). The phase of each synthesis frame is integrated from its gradient, loudest bins
first (a max-heap over this frame's and the previous frame's magnitudes):
  - from the previous frame along time:  phi(n,k) = phi(n-1,k) + Hs * (w(n-1,k) + w(n,k)) / 2
  - along frequency within the frame:    phi(n,k+-1) = phi(n,k) +- (dphik(n,k) + dphik(n,k+-1)) / 2
w is the instantaneous frequency and dphik the phase slope across bins (the in-frame time of the energy),
both measured on the analysis frame with derivative windows. The time direction is scaled by the synthesis
hop, the frequency direction is not, so an attack stays as short as it was. No peak picking, no transient
detector. Bins below `tol_db` of the loudest get a random phase.
"""

from __future__ import annotations

import numpy as np
from numba import njit

from . import _gate, _stft

NAME = "pghi"
DESCRIPTION = "phase-gradient heap integration (Prusa-Holighaus PV done right), + soxr resample"
PARAMS = {"n_fft": 2048, "hop": 256, "tol_db": -100.0, "seed": 0, "gate": False}
VERSION = "3"


@njit(cache=True)
def _push(keys, vals, size, key, val):
    i = size
    keys[i] = key
    vals[i] = val
    while i > 0:
        par = (i - 1) >> 1
        if keys[par] >= keys[i]:
            break
        keys[par], keys[i] = keys[i], keys[par]
        vals[par], vals[i] = vals[i], vals[par]
        i = par
    return size + 1


@njit(cache=True)
def _pop(keys, vals, size):
    val = vals[0]
    size -= 1
    keys[0] = keys[size]
    vals[0] = vals[size]
    i = 0
    while True:
        l = 2 * i + 1
        r = l + 1
        b = i
        if l < size and keys[l] > keys[b]:
            b = l
        if r < size and keys[r] > keys[b]:
            b = r
        if b == i:
            break
        keys[b], keys[i] = keys[i], keys[b]
        vals[b], vals[i] = vals[i], vals[b]
        i = b
    return val, size


@njit(cache=True)
def integrate(mag, pha, omega, dphik, hs, tol, rnd):
    T, K = mag.shape
    out = np.empty((T, K))
    keys = np.empty(2 * K + 2)
    vals = np.empty(2 * K + 2, np.int64)
    done = np.zeros(K, np.bool_)
    # first frame: integrate along frequency from its loudest bin, anchored on the analysis phase there
    for n in range(T):
        m = mag[n]
        remaining = 0
        for k in range(K):
            if m[k] <= tol:
                done[k] = True
                out[n, k] = rnd[n, k]
            else:
                done[k] = False
                remaining += 1
        size = 0
        if n > 0:
            for k in range(K):
                if mag[n - 1, k] > tol:
                    size = _push(keys, vals, size, mag[n - 1, k], k)  # val < K: previous frame
        while remaining > 0:
            if size == 0:
                b = -1
                for k in range(K):
                    if not done[k] and (b < 0 or m[k] > m[b]):
                        b = k
                out[n, b] = pha[n, b]
                done[b] = True
                remaining -= 1
                size = _push(keys, vals, size, m[b], K + b)
                continue
            v, size = _pop(keys, vals, size)
            if v < K:
                k = v
                if not done[k]:
                    out[n, k] = out[n - 1, k] + hs * 0.5 * (omega[n - 1, k] + omega[n, k])
                    done[k] = True
                    remaining -= 1
                    size = _push(keys, vals, size, m[k], K + k)
            else:
                k = v - K
                for kk in (k - 1, k + 1):
                    if 0 <= kk < K and not done[kk]:
                        out[n, kk] = out[n, k] + 0.5 * (dphik[n, k] + dphik[n, kk]) * (kk - k)
                        done[kk] = True
                        remaining -= 1
                        size = _push(keys, vals, size, m[kk], K + kk)
    return out


def stretch(x: np.ndarray, alpha: float, n_fft: int, hop: int, tol_db: float, seed: int) -> np.ndarray:
    starts, n_out = _stft.stretch_frames(len(x), alpha, hop)
    X, omega, dphik = _stft.analyse(x, n_fft, starts)
    mag, pha = np.abs(X), np.angle(X)
    tol = mag.max() * 10 ** (tol_db / 20)
    rnd = np.random.default_rng(seed).uniform(-np.pi, np.pi, mag.shape)
    ph = integrate(mag, pha, omega, dphik, float(hop), tol, rnd)
    return _stft.synthesise(mag * np.exp(1j * ph), n_fft, hop, n_out)


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    x = np.asarray(x, np.float64)
    alpha = 2.0 ** (semitones / 12.0)
    y = stretch(x, alpha, p["n_fft"], p["hop"], p["tol_db"], p["seed"])
    y = _stft.resample_back(y, alpha, len(x))
    if p["gate"]:
        y = _gate.gate(y, x, sr, semitones)
    return _stft.finish(y, len(x), sr)
