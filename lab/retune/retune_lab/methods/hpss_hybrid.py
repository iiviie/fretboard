"""Harmonic/percussive hybrid (after Driedger, Müller & Ewert, IEEE SPL 2014).

Median-filter HPSS (Fitzgerald 2010, librosa) splits the input into a harmonic part (soft mask) and the rest
(input minus harmonic, so the two always sum back to the input exactly). The harmonic part goes through a
long-window spectral shifter (`harmonic`, default pghi). The rest (pick attacks, fret and string noise) is
time-scaled by 2**(k/12) with short-frame overlap-add (no phase processing at all, 256-sample frames; or
`percussive='pghi'`: short-window PGHI) and resampled back: each 6 ms grain is effectively replayed 1/alpha slower in place, so its pitch drops but an
attack is smeared by at most a grain. The two are added back together.
"""

from __future__ import annotations

import importlib

import librosa
import numpy as np

from . import _stft

NAME = "hpss_hybrid"
DESCRIPTION = "HPSS: harmonic part through pghi, percussive part short-grain OLA + resample"
PARAMS = {
    "harmonic": "pghi",
    "hpss_fft": 2048,
    "hpss_hop": 256,
    "kernel": (31, 31),
    "margin": 1.0,
    "grain": 256,
    "grain_hop": 64,
    "percussive": "ola",
}
VERSION = "2"


def ola_stretch(x: np.ndarray, alpha: float, n_fft: int, hop: int) -> np.ndarray:
    starts, n_out = _stft.stretch_frames(len(x), alpha, hop)
    w = _stft.hann(n_fft)
    F = _stft.frames(x, n_fft, starts) * w
    pad = n_fft // 2
    T = len(starts)
    out = np.zeros((T - 1) * hop + n_fft)
    norm = np.zeros_like(out)
    for t in range(T):
        s = t * hop
        out[s : s + n_fft] += F[t] * w
        norm[s : s + n_fft] += w * w
    out = out[pad : pad + n_out]
    norm = norm[pad : pad + n_out]
    return out / np.maximum(norm, 1e-3 * norm.max())


def split(x: np.ndarray, p: dict) -> tuple[np.ndarray, np.ndarray]:
    S = librosa.stft(x, n_fft=p["hpss_fft"], hop_length=p["hpss_hop"], window="hann", center=True)
    Hm, _ = librosa.decompose.hpss(np.abs(S), kernel_size=tuple(p["kernel"]), margin=p["margin"], mask=True)
    xh = librosa.istft(S * Hm, hop_length=p["hpss_hop"], window="hann", center=True, length=len(x))
    return xh, x - xh


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    x = np.asarray(x, np.float64)
    alpha = 2.0 ** (semitones / 12.0)
    xh, xp = split(x.astype(np.float32), p)
    harm = importlib.import_module(f"{__package__}.{p['harmonic']}")
    yh = np.asarray(harm.shift(xh.astype(np.float32), sr, semitones), np.float64)
    if p["percussive"] == "pghi":  # short-window PGHI: phase-coherent grains instead of plain OLA
        from . import pghi

        yp = np.asarray(pghi.shift(xp.astype(np.float32), sr, semitones, n_fft=p["grain"], hop=p["grain_hop"]), np.float64)
    else:
        yp = _stft.resample_back(ola_stretch(np.asarray(xp, np.float64), alpha, p["grain"], p["grain_hop"]), alpha, len(x))
    return _stft.finish(yh + yp, len(x), sr)
