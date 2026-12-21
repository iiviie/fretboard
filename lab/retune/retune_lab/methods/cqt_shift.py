"""Constant-Q pitch shift: translate log-frequency bins, update phases (Schörkhuber, Klapuri & Sontacchi).

Schörkhuber, Klapuri & Sontacchi, "Audio pitch shifting using the constant-Q transform", JAES 61(7/8), 2013.

Transform: our own invertible nonstationary Gabor frame (NSGT, Velasco/Holighaus/Dörfler/Grill 2011),
computed on the whole clip's FFT. Band k is a Hann-shaped window on linear frequency from f_k * 2**(-s/B)
to f_k * 2**(s/B) (s = `span` bins each side, so neighbouring bands overlap), f_k = fmin * 2**(k/B). With
gamma > 0 every band is widened by gamma Hz (a variable-Q transform: shorter windows in the bass). Bands
below fmin and above the top band are covered by a low-pass and a high-pass band so the frame is painless
and the canonical dual is g_k / sum_l g_l**2: analysis then synthesis returns the input to float precision.

All bands share one hop H ("rasterised"), so a frame n holds every band at the same instant t = n*H, and the
coefficients are *not* demodulated: a partial of frequency f advances by 2*pi*f*H per frame in any band.

Shift by `semitones` = a translation of r = -semitones * B / 12 bins (48 bins/octave: 4 bins per semitone)
plus a phase update. Moving band j's coefficients to band j - r (centre f_j -> alpha * f_j) keeps each
partial's envelope and attack in time, but its frequency inside the band must become alpha * f. Per frame,
the magnitude peaks across bands are found and each peak region (split at the lowest bin between peaks)
is rotated by one common, accumulated phase:
    Theta(n, region) = Theta(n-1, p) + (alpha - 1) * dpsi(n, p)
where dpsi is the peak bin's unwrapped phase advance over one hop (its instantaneous frequency * H). One
rotation per region is the phase locking: the bins of a partial keep their phase relations (vertical
coherence), and the partial ends up at exactly alpha * f_p.
Optional `reset`: at pick attacks, the regions that start there are re-anchored so their rotation is zero
at the attack and runs backwards from it before (onsets keep their vertical phase structure).
"""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from numba import njit

from . import _gate, _stft

NAME = "cqt_shift"
DESCRIPTION = "constant-Q (NSGT) bin translation + Schörkhuber peak-locked phase update"
PARAMS = {"bins_per_octave": 48, "fmin": 25.0, "span": 3.0, "gamma": 0.0, "floor_db": -90.0, "reset": False, "pad_s": 1.0, "gate": False}
VERSION = "3"


# ------------------------------------------------------------------------------------------ the frame


@lru_cache(maxsize=4)
def design(L: int, sr: int, B: int, fmin: float, span: float, gamma: float):
    """Band windows on the rfft grid of length L. Returns (starts, windows, duals, centres, lp, hp, H)."""
    nf = L // 2 + 1
    df = sr / L
    f = np.arange(nf) * df
    nyq = sr / 2
    centres, starts, wins = [], [], []
    k = 0
    while True:
        fk = fmin * 2 ** (k / B)
        lo = fk * 2 ** (-span / B) - gamma / 2
        hi = fk * 2 ** (span / B) + gamma / 2
        if hi >= nyq:
            break
        j0 = max(1, int(np.ceil(max(lo, 0) / df)))
        j1 = int(np.floor(hi / df))
        ff = f[j0 : j1 + 1]
        g = np.where(
            ff < fk,
            0.5 + 0.5 * np.cos(np.pi * (ff - fk) / (fk - lo)),
            0.5 + 0.5 * np.cos(np.pi * (ff - fk) / (hi - fk)),
        )
        g[(ff <= lo) | (ff >= hi)] = 0
        centres.append(fk)
        starts.append(j0)
        wins.append(g)
        k += 1
    D = np.zeros(nf)
    for j0, g in zip(starts, wins):
        D[j0 : j0 + len(g)] += g**2
    mid = (f > centres[0] * 2 ** (span / B) + gamma) & (f < centres[-1] * 2 ** (-span / B) - gamma)
    c = float(np.median(D[mid]))
    wins = [g / np.sqrt(c) for g in wins]
    D /= c
    lp = np.where(f <= centres[0], np.sqrt(np.clip(1 - D, 0, None)), 0.0)
    lp[f < centres[0] * 2 ** (-span / B)] = 1.0
    hp = np.where(f >= centres[-1], np.sqrt(np.clip(1 - D, 0, None)), 0.0)
    hp[f > centres[-1] * 2 ** (span / B) + gamma / 2] = 1.0
    S = D + lp**2 + hp**2
    assert S.min() > 1e-3, "frame not painless: gap in the band coverage"
    duals = [g / S[j0 : j0 + len(g)] for j0, g in zip(starts, wins)]
    return np.array(starts), wins, duals, np.array(centres), lp * lp / S, hp * hp / S


def hop_for(sr: int, B: int, fmin: float, span: float, gamma: float) -> int:
    """Largest power-of-two hop H at which the widest band (the top one) does not alias: sr / H >= bandwidth."""
    ftop = sr / 2 / 2 ** (span / B)
    bw = ftop * (2 ** (span / B) - 2 ** (-span / B)) + gamma
    return int(2 ** np.floor(np.log2(sr / bw)))


def forward(X: np.ndarray, L: int, M: int, starts, wins) -> np.ndarray:
    """Coefficients (K, M): band k's analytic signal sampled at t = n * L / M (not demodulated)."""
    K = len(wins)
    buf = np.zeros((K, M), np.complex128)
    for k in range(K):
        j0, g = starts[k], wins[k]
        idx = (j0 + np.arange(len(g))) % M
        buf[k, idx] = X[j0 : j0 + len(g)] * g
    return np.fft.ifft(buf, axis=1)


def backward(C: np.ndarray, L: int, M: int, starts, duals) -> np.ndarray:
    """Half spectrum (L//2+1) from coefficients, band parts only (add the low/high-pass parts separately)."""
    Cf = np.fft.fft(C, axis=1)
    Y = np.zeros(L // 2 + 1, np.complex128)
    for k in range(C.shape[0]):
        j0, g = starts[k], duals[k]
        idx = (j0 + np.arange(len(g))) % M
        Y[j0 : j0 + len(g)] += Cf[k, idx] * g
    return Y


# ------------------------------------------------------------------------------------------ phase update


@njit(cache=True)
def rotations(mag, dpsi, coef, floor, onset, newbin):
    """Accumulated rotation Theta (T, K) in source-bin indexing (see module docstring)."""
    T, K = mag.shape
    theta = np.zeros((T, K))
    peaks = np.empty(K, np.int64)
    prev = np.zeros(K)
    for n in range(T):
        m = mag[n]
        npk = 0
        for k in range(K):
            left = m[k - 1] if k > 0 else 0.0
            right = m[k + 1] if k < K - 1 else 0.0
            if m[k] > floor and m[k] > left and m[k] >= right:
                peaks[npk] = k
                npk += 1
        if npk == 0:
            for k in range(K):
                theta[n, k] = prev[k] + coef * dpsi[n, k]
        else:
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
                if onset[n] and newbin[n, p]:
                    th = 0.0
                else:
                    th = prev[p] + coef * dpsi[n, p]
                for k in range(start, end + 1):
                    theta[n, k] = th
                start = end + 1
        for k in range(K):
            prev[k] = theta[n, k]
    return theta


def backfill(theta, dpsi, coef, onset_frames, newbin, span_frames):
    """Before each attack, give the bins that start there the rotation that runs back from 0 at the attack,
    so the attack's acausal lead-in (long band windows) stays coherent across bands."""
    for n0 in onset_frames:
        a = max(0, n0 - span_frames)
        cols = np.nonzero(newbin[n0])[0]
        if len(cols) == 0:
            continue
        # Theta(n) = -coef * sum_{m=n+1}^{n0} dpsi(m)
        seg = dpsi[a + 1 : n0 + 1][:, cols]
        back = -coef * np.cumsum(seg[::-1], axis=0)[::-1]
        theta[a:n0, cols] = back
    return theta


# ------------------------------------------------------------------------------------------ shift


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**PARAMS, **params}
    B, fmin, span, gamma = int(p["bins_per_octave"]), float(p["fmin"]), float(p["span"]), float(p["gamma"])
    x = np.asarray(x, np.float64)
    n = len(x)
    alpha = 2.0 ** (semitones / 12.0)
    r = int(round(-semitones * B / 12.0))  # source bin j -> output bin j - r
    H = hop_for(sr, B, fmin, span, gamma)
    pad = int(p["pad_s"] * sr)
    L = int(np.ceil((n + 2 * pad) / H)) * H
    L += L % 2 * H  # even L
    M = L // H
    xp = np.zeros(L)
    xp[pad : pad + n] = x
    X = np.fft.rfft(xp)
    starts, wins, duals, centres, lpw, hpw = design(L, sr, B, fmin, span, gamma)
    C = forward(X, L, M, starts, wins)  # (K, M)
    K = C.shape[0]

    CT = C.T  # (T, K) view
    mag = np.abs(CT)
    psi = np.angle(CT)
    adv = 2 * np.pi * centres * H / sr  # nominal advance per hop at the bin centre
    d = np.zeros_like(psi)
    d[1:] = psi[1:] - psi[:-1] - adv
    dpsi = adv + (d + np.pi) % (2 * np.pi) - np.pi
    dpsi[0] = adv

    floor = mag.max() * 10 ** (p["floor_db"] / 20)
    onset = np.zeros(M, np.bool_)
    newbin = np.zeros((M, K), np.bool_)
    on_frames = np.zeros(0, np.int64)
    if p["reset"]:
        on_frames, newbin = attacks(mag, centres, sr, H)
        onset[on_frames] = True
    theta = rotations(mag, dpsi, alpha - 1.0, floor, onset, newbin)
    if p["reset"] and len(on_frames):
        theta = backfill(theta, dpsi, alpha - 1.0, on_frames, newbin, int(0.25 * sr / H))

    out = np.zeros((K, M), np.complex128)
    if r >= 0:
        out[: K - r] = (CT[:, r:] * np.exp(1j * theta[:, r:])).T
    else:
        out[-r:] = (CT[:, : K + r] * np.exp(1j * theta[:, : K + r])).T
    Y = backward(out, L, M, starts, duals)
    Y += X * lpw  # below fmin: left where it is (rumble), above the top band: nothing to move down into
    if r <= 0:
        Y += X * hpw
    y = np.fft.irfft(Y, L)[pad : pad + n]
    if p["gate"]:
        y = _gate.gate(y, x, sr, semitones)
    return _stft.finish(y, n, sr)


def attacks(mag, centres, sr, H):
    """Attack frames from the summed energy above 1.5 kHz, and per frame which bins start there (their level
    20 ms after is 6 dB above the level 20 ms before)."""
    hi = centres >= 1500
    e = 10 * np.log10(np.sum(mag[:, hi] ** 2, axis=1) + 1e-20)
    # smooth over ~2 ms, rise over 10 ms
    w = max(1, int(0.002 * sr / H))
    e = np.convolve(e, np.ones(w) / w, mode="same")
    lag = max(1, int(0.010 * sr / H))
    rise = np.zeros_like(e)
    rise[lag:] = e[lag:] - e[:-lag]
    loud = e > e.max() - 50
    gap = int(0.05 * sr / H)
    cand = np.nonzero(loud & (rise >= 6))[0]
    frames = []
    for t in cand:
        lo, hi_ = max(0, t - gap), min(len(rise), t + gap)
        if rise[t] == rise[lo:hi_].max() and (not frames or t - frames[-1] > gap):
            frames.append(t)
    frames = np.array(frames, np.int64)
    d20 = int(0.020 * sr / H)
    newbin = np.zeros(mag.shape, np.bool_)
    T = mag.shape[0]
    for t in frames:
        a = mag[max(0, t - d20)]
        b = mag[min(T - 1, t + d20)]
        newbin[t] = b > 2 * a
    return frames, newbin
