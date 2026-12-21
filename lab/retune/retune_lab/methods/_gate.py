"""Pre-echo gate: a shift may move energy down in frequency, but never earlier in time.

The output and the input are split into half-octave bands from 250 Hz up with a zero-phase FFT filterbank
whose bands sum to exactly 1 (raised-cosine crossovers), each band kept as an analytic signal so its
magnitude is the band envelope at sample resolution (smoothed over 0.5 ms). A down-shift by up to 6
semitones moves content at most one half-octave band down, so the output's envelope in band b at time t
can legitimately come from the input's bands b and b+1 (b-1 for an up-shift) at about that time (+-hold).
Where the output exceeds the louder of those by more than `margin_db`, the excess is smear from a long
analysis window (an attack leaking into the time before it, a note ringing on after it was damped): that
band is pulled down to the limit there. Elsewhere the gain is exactly 1 and the bands sum back to the
output unchanged, so sustained notes, noise and room are left alone.
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import maximum_filter1d, minimum_filter1d, uniform_filter1d


def _bank(n: int, sr: int, fmin: float, tw: float = 0.125):
    """Amplitude-complementary band weights on the rfft grid: band 0 is everything below fmin."""
    f = np.fft.rfftfreq(n, 1 / sr)
    lf = np.log2(np.maximum(f, 1e-3))
    edges = [fmin * 2 ** (i / 2) for i in range(40) if fmin * 2 ** (i / 2) < sr / 2 * 0.9]
    le = np.log2(edges)
    # tw: crossover half-width in octaves (wider = shorter band impulse responses)
    # cumulative "above edge e" weights, then band = above(e_i) - above(e_{i+1})
    above = [np.clip(0.5 + 0.5 * np.sin(np.clip((lf - e) / tw, -1, 1) * np.pi / 2), 0, 1) for e in le]
    W = [1 - above[0]]
    for i in range(len(le)):
        W.append(above[i] - (above[i + 1] if i + 1 < len(le) else 0))
    return np.array(W)


def _bands(z: np.ndarray, W: np.ndarray) -> np.ndarray:
    n = len(z)
    Z = np.fft.rfft(z)
    # analytic band signals: positive frequencies doubled, inverse complex FFT
    out = np.empty((W.shape[0], n), np.complex128)
    for b in range(W.shape[0]):
        full = np.zeros(n, np.complex128)
        full[: len(Z)] = Z * W[b]
        full[1 : (n + 1) // 2] *= 2
        out[b] = np.fft.ifft(full)
    return out


def gate(y: np.ndarray, x: np.ndarray, sr: int, semitones: float, margin_db: float = 3.0, fmin: float = 250.0,
         hold_s: float = 0.0015, smooth_s: float = 0.0005, tw: float = 0.25) -> np.ndarray:
    y = np.asarray(y, np.float64)
    x = np.asarray(x, np.float64)
    n = len(y)
    W = _bank(n, sr, fmin, tw)
    By, Bx = _bands(y, W), _bands(x, W)
    sm = max(1, int(smooth_s * sr))
    # (a running mean can dip a hair below zero in digital silence: clamp before the ratio)
    Ey = np.maximum(uniform_filter1d(np.abs(By[1:]) ** 2, sm, axis=1), 0) + 1e-16
    Ex = np.maximum(uniform_filter1d(np.abs(Bx[1:]) ** 2, sm, axis=1), 0) + 1e-16
    Ex = maximum_filter1d(Ex, size=2 * int(hold_s * sr) + 1, axis=1)
    reach = int(np.ceil(abs(semitones) / 6.0))
    ref = Ex.copy()
    for d in range(1, reach + 1):
        if semitones < 0:
            ref[:-d] = np.maximum(ref[:-d], Ex[d:])
        else:
            ref[d:] = np.maximum(ref[d:], Ex[:-d])
    g = np.nan_to_num(np.minimum(1.0, np.sqrt(ref * 10 ** (margin_db / 10) / Ey)), nan=1.0)
    k = max(1, int(0.001 * sr))
    g = uniform_filter1d(minimum_filter1d(g, size=k, axis=1), size=k, axis=1)
    out = By[0].real + np.sum(By[1:].real * g, axis=0)
    return out
