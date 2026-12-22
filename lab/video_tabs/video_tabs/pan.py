"""Stereo: is this one guitar or two panned apart, and what does each play?

Two guitars panned left and right sit in different time-frequency spots at different sides. `wide` measures how much of the loud
sound sits clearly to one side; `apart` gives each side with the other's spill taken out.
"""
import numpy as np, librosa

NFFT, HOP = 4096, 1024
WIDE, BOTH = .4, .1                                                     # avivi .63 and .22; every other clip so far: at most .30 and .08


def spec(y): return np.stack([librosa.stft(np.asfortranarray(c), n_fft=NFFT, hop_length=HOP) for c in y.T])


def side(S):
    """-1 (all left) .. 1 (all right) for every spot, and its loudness"""
    a, b = np.abs(S) ** 2; return (b - a) / (a + b + 1e-12), a + b


def wide(y):
    """share of the loud sound that is at least 4 dB stronger on one side, and the smaller side's part of it"""
    if y.ndim < 2 or y.shape[1] < 2: return 0., 0.
    p, w = side(spec(y)[:, 8:460]); w = np.where(w > np.percentile(w, 80), w, 0); l, r = w[p < -.4].sum() / w.sum(), w[p > .4].sum() / w.sum()
    return float(l + r), float(min(l, r))


def spill(S):
    """How much of each guitar leaks to the other side: the level ratio where that side is strongest (its own median)."""
    p, w = side(S[:, 8:460]); loud = w > np.percentile(w, 80); o = []
    for sg in (-1, 1):
        q = np.abs(p[loud & (p * sg > .4)]); k = np.median(q) if len(q) > 50 else .8; o.append(float(np.sqrt((1 - k) / (1 + k))))
    return o


def apart(y, a=None):
    """[left guitar, right guitar], mono each"""
    l, r = spill(spec(y)) if a is None else (a, a)
    return [y[:, 0] - r * y[:, 1], y[:, 1] - l * y[:, 0]]


def two(y): s, m = wide(y); return s > WIDE and m > BOTH
