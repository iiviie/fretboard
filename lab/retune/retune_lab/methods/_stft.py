"""Shared pieces for the STFT-domain shifters (pv_phaselock, pghi, hpss_hybrid, *_env).

Conventions
-----------
Frames are taken from the signal padded with n_fft//2 zeros on each side, so a frame whose start in the
padded signal is p is *centred* on sample p of the original. Each frame's FFT uses a time origin at the
frame's first sample (numpy's fft), so for a steady sinusoid of angular frequency w (rad/sample) the phase
advances by w * (p1 - p0) between frames starting at p0 and p1, and an impulse at offset tau inside a frame
gives d(phase)/d(bin) = -2*pi*tau/n_fft. Both phase derivatives are measured from the analysis frame itself
with derivative windows (reassignment), so no hop-size aliasing limits them:

    inst. frequency   w(n,k)      = 2*pi*k/N - Im(X_dw / X)        rad/sample
    in-frame time     tau(n,k)    = Re(X_tw / X)                   samples from the frame start
    d phase / d bin   dphik(n,k)  = -2*pi*tau / N

A pitch shift by alpha = 2**(semitones/12) is a time-scale change by alpha (synthesis hop Hs, analysis hop
Hs/alpha) followed by resampling the result by 1/alpha (soxr, linear phase, delay-compensated), which puts
every frame centre back on the input's timeline: input time t -> alpha*t -> t.
"""

from __future__ import annotations

import numpy as np
import soxr

EPS = 1e-12


def hann(n: int) -> np.ndarray:
    return (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n) / n)).astype(np.float64)


def frames(x: np.ndarray, n_fft: int, starts: np.ndarray) -> np.ndarray:
    """(T, n_fft) frames at the given starts in x padded by n_fft//2 zeros each side (and enough at the end)."""
    pad = n_fft // 2
    need = int(starts.max()) + n_fft if len(starts) else n_fft
    xp = np.zeros(max(len(x) + 2 * pad, need), dtype=np.float64)
    xp[pad : pad + len(x)] = x
    idx = starts[:, None] + np.arange(n_fft)[None, :]
    return xp[idx]


def analyse(x: np.ndarray, n_fft: int, starts: np.ndarray, derivatives: bool = True):
    """STFT at arbitrary integer frame starts. Returns X (T, K) and, if asked, (omega, dphik)."""
    w = hann(n_fft)
    F = frames(x, n_fft, starts)
    X = np.fft.rfft(F * w, axis=1)
    if not derivatives:
        return X, None, None
    t = np.arange(n_fft, dtype=np.float64)
    dw = (np.pi / n_fft) * np.sin(2 * np.pi * t / n_fft)  # derivative of the periodic Hann, per sample
    Xd = np.fft.rfft(F * dw, axis=1)
    Xt = np.fft.rfft(F * (w * t), axis=1)
    den = np.where(np.abs(X) > EPS, X, EPS)
    k = np.arange(X.shape[1])
    omega = 2 * np.pi * k / n_fft - np.imag(Xd / den)
    tau = np.real(Xt / den)
    dphik = -2 * np.pi * tau / n_fft
    # where the bin is empty the estimates are meaningless: fall back to bin centre / frame centre
    dead = np.abs(X) <= 1e-9 * (np.abs(X).max() + EPS)
    omega = np.where(dead, 2 * np.pi * k / n_fft, omega)
    dphik = np.where(dead, -np.pi, dphik)
    return X, omega, dphik


def synthesise(Y: np.ndarray, n_fft: int, hop: int, length: int) -> np.ndarray:
    """Weighted overlap-add of frames centred on t*hop, Hann synthesis window, normalised by sum of w^2."""
    w = hann(n_fft)
    T = Y.shape[0]
    pad = n_fft // 2
    tot = (T - 1) * hop + n_fft
    out = np.zeros(max(tot, length + 2 * pad))
    norm = np.zeros_like(out)
    fr = np.fft.irfft(Y, n=n_fft, axis=1) * w
    w2 = w * w
    for t in range(T):
        s = t * hop
        out[s : s + n_fft] += fr[t]
        norm[s : s + n_fft] += w2
    out = out[pad : pad + length]
    norm = norm[pad : pad + length]
    return out / np.maximum(norm, 1e-3 * norm.max())


def stretch_frames(n_in: int, alpha: float, hop: int) -> tuple[np.ndarray, int]:
    """Analysis frame starts for a time-scale change by alpha (output = alpha * input length) with synthesis hop
    `hop`, and the output length."""
    n_out = int(round(n_in * alpha))
    T = int(np.ceil(n_out / hop)) + 1
    starts = np.round(np.arange(T) * hop / alpha).astype(np.int64)
    return starts, n_out


def resample_back(y: np.ndarray, alpha: float, n: int) -> np.ndarray:
    """Play a signal that was time-scaled by alpha back at 1/alpha speed (pitch * alpha) and fit it to n samples."""
    z = soxr.resample(np.asarray(y, np.float64), alpha, 1.0, quality="VHQ")
    return fit(z, n)


def fit(y: np.ndarray, n: int) -> np.ndarray:
    y = np.asarray(y).reshape(-1)
    if len(y) >= n:
        return y[:n]
    return np.concatenate([y, np.zeros(n - len(y), y.dtype)])


def finish(y: np.ndarray, n: int, sr: int = 44100) -> np.ndarray:
    """Exact length, float32, and never above full scale.

    A shift changes the partials' relative phases, so the crest factor changes: a clipped (flat-topped) laptop
    take can come out with peaks above 1.0. Only those peaks are pulled down, by a look-ahead peak limiter
    (gain held for +-10 ms around each over, smoothed over 10 ms), so the loudness is otherwise untouched."""
    y = fit(np.nan_to_num(np.asarray(y, np.float64)), n)
    return limit(y, sr).astype(np.float32)


def limit(y: np.ndarray, sr: int = 44100, ceiling: float = 0.98) -> np.ndarray:
    a = np.abs(y)
    if len(y) == 0 or a.max() <= ceiling:
        return y
    from scipy.ndimage import minimum_filter1d, uniform_filter1d

    g = np.minimum(1.0, ceiling / np.maximum(a, 1e-12))
    g = minimum_filter1d(g, size=2 * int(0.010 * sr) + 1, mode="nearest")
    g = uniform_filter1d(g, size=int(0.010 * sr) | 1, mode="nearest")
    return np.clip(y * g, -ceiling, ceiling)


def onset_frames(mag: np.ndarray, sr: int, hop_s: float, fmin: float = 1500.0, thresh_db: float = 6.0) -> np.ndarray:
    """Frames where high-band energy jumps (a pick attack): rectified log-energy rise over the previous frames,
    a local maximum, above thresh_db. mag is (T, K) of an n_fft = 2*(K-1) STFT."""
    n_fft = 2 * (mag.shape[1] - 1)
    k0 = int(fmin * n_fft / sr)
    e = 10 * np.log10(np.sum(mag[:, k0:] ** 2, axis=1) + 1e-12)
    lag = max(1, int(round(0.010 / hop_s)))
    rise = np.zeros_like(e)
    rise[lag:] = e[lag:] - e[:-lag]
    loud = e > e.max() - 50
    on = []
    for t in range(1, len(e) - 1):
        if loud[t] and rise[t] >= thresh_db and rise[t] >= rise[t - 1] and rise[t] > rise[t + 1]:
            on.append(t)
    return np.array(on, dtype=np.int64)
