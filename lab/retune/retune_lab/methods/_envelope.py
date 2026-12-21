"""Coarse spectral-envelope correction: give a shifted signal the input's coarse envelope back.

What a real detune keeps fixed in Hz (body and air modes, pickup/amp/cab/mic EQ, the room) moves down with a
plain shift; what moves with pitch (pluck- and pickup-position comb notches, which notch harmonics by
number) must keep moving. So the envelope is smoothed much more coarsely than the harmonic spacing: per
STFT frame, power is pooled in overlapping Gaussian bands whose width is max(min_bw, frac_oct octaves),
then over +-`t_smooth` s; the gain input/output per band (dB, clipped to +-max_db, only where the input
band is within 60 dB of its loudest) is interpolated to the bins and applied to the output's STFT.
"""

from __future__ import annotations

import librosa
import numpy as np
from scipy.ndimage import uniform_filter1d


def _bands(sr: int, n_fft: int, min_bw: float, frac_oct: float, fmin: float = 40.0):
    freqs = np.fft.rfftfreq(n_fft, 1 / sr)
    cs = []
    f = fmin
    while f < sr / 2 * 0.95:
        cs.append(f)
        bw = max(min_bw, f * (2 ** (frac_oct / 2) - 2 ** (-frac_oct / 2)))
        f += bw / 2
    cs = np.array(cs)
    bws = np.maximum(min_bw, cs * (2 ** (frac_oct / 2) - 2 ** (-frac_oct / 2)))
    W = np.exp(-0.5 * ((freqs[None, :] - cs[:, None]) / (bws[:, None] / 2.355)) ** 2)
    W /= W.sum(axis=1, keepdims=True)
    return cs, W, freqs


def match(y: np.ndarray, x: np.ndarray, sr: int, n_fft: int = 2048, hop: int = 256, min_bw: float = 300.0,
          frac_oct: float = 0.5, t_smooth: float = 0.05, max_db: float = 12.0) -> np.ndarray:
    Y = librosa.stft(np.asarray(y, np.float32), n_fft=n_fft, hop_length=hop, center=True)
    Xs = librosa.stft(np.asarray(x, np.float32), n_fft=n_fft, hop_length=hop, center=True)
    cs, W, freqs = _bands(sr, n_fft, min_bw, frac_oct)
    win = max(1, int(round(2 * t_smooth * sr / hop)) | 1)
    Ex = np.maximum(uniform_filter1d(W @ (np.abs(Xs) ** 2), win, axis=1), 0) + 1e-14
    Ey = np.maximum(uniform_filter1d(W @ (np.abs(Y) ** 2), win, axis=1), 0) + 1e-14
    g = 10 * np.log10(Ex / Ey)
    live = 10 * np.log10(Ex) > 10 * np.log10(Ex.max()) - 60
    g = np.where(live, np.clip(g, -max_db, max_db), 0.0)
    # bands -> bins (linear interpolation in frequency), as an amplitude gain
    G = np.empty((len(freqs), g.shape[1]))
    for t in range(g.shape[1]):
        G[:, t] = np.interp(freqs, cs, g[:, t])
    out = librosa.istft(Y * 10 ** (G / 20), hop_length=hop, center=True, length=len(y))
    return out
