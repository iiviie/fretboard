"""Soft masks from note hypotheses: a harmonic model of each sounding note, Wiener-split.

For every frame of the mask STFT and every note sounding in it (f0 and string from a tracker or an annotation),
each partial h is found as the strongest bin near h*f0 (searching upward a little for inharmonicity), and its
expected magnitude is taken as the observed one capped by the note's neighbouring partials (spectral smoothness:
a partial shared with another note is louder than its neighbours, and only the note's own share is expected).
The note's model is those partials drawn with the analysis window's main lobe. Masks are
    model_n^2 / (sum_m model_m^2 + residual^2),   residual = what the models don't explain,
so a partial no other note shares goes whole to its note, a shared one is split by the notes' expected levels,
and what no note explains (pick noise, hiss, the room) stays in the residual. Masks of one string are summed.
"""

from __future__ import annotations

import numpy as np

PART_FMAX = 11000.0
LOBE = 2.5  # bins: half-width of the hann main lobe drawn per partial
SEARCH_CENTS = 35.0
B_SEARCH = 2.5e-4


def _kernel(d: np.ndarray) -> np.ndarray:
    return np.where(np.abs(d) < LOBE, np.cos(0.5 * np.pi * d / LOBE) ** 2, 0.0)


def note_model(mag: np.ndarray, f0: float, df: float, fmax: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(bin centres, observed amplitudes, expected amplitudes) of one note's partials in one frame."""
    nb = len(mag)
    H = int(min(fmax, PART_FMAX) / f0)
    if H < 1:
        return np.zeros(0), np.zeros(0), np.zeros(0)
    h = np.arange(1, H + 1)
    pred = h * f0 / df
    lo = np.floor(pred * 2 ** (-SEARCH_CENTS / 1200)).astype(int) - 1
    hi = np.ceil(pred * np.sqrt(1 + B_SEARCH * h * h) * 2 ** (SEARCH_CENTS / 1200)).astype(int) + 1
    lo, hi = np.clip(lo, 1, nb - 2), np.clip(hi, 1, nb - 2)
    W = int((hi - lo).max()) + 1
    idx = lo[:, None] + np.arange(W)[None, :]
    inwin = idx <= hi[:, None]
    idx = np.minimum(idx, nb - 2)
    vals = np.where(inwin, mag[idx], -1.0)
    k = idx[np.arange(H), np.argmax(vals, axis=1)]
    a, b, c = mag[k - 1], mag[k], mag[k + 1]
    den = a - 2 * b + c
    delta = np.where(np.abs(den) > 1e-12, 0.5 * (a - c) / np.where(den == 0, 1, den), 0.0)
    centre = k + np.clip(delta, -0.5, 0.5)
    obs = b
    padded = np.pad(obs, 1, mode="edge")
    neigh = np.sqrt(np.maximum(padded[:-2] * padded[2:], 0.0))  # geometric mean of the neighbours
    exp_ = np.minimum(obs, 2.0 * neigh)
    return centre, obs, exp_


def note_masks(X: np.ndarray, sr: int, n_fft: int, notes_per_frame: list[list[tuple[float, int]]],
               n_groups: int, power: float = 2.0) -> np.ndarray:
    """Masks (groups x bins x frames). notes_per_frame[t] = [(f0 Hz, group index)] sounding in frame t."""
    mag = np.abs(X)
    nb, nT = mag.shape
    df = sr / n_fft
    masks = np.zeros((n_groups, nb, nT), np.float32)
    bins = np.arange(nb)
    fmax = 0.45 * sr
    for t in range(nT):
        notes = notes_per_frame[t] if t < len(notes_per_frame) else []
        if not notes:
            continue
        m = mag[:, t]
        models = np.zeros((len(notes), nb))
        for i, (f0, g) in enumerate(notes):
            centre, obs, exp_ = note_model(m, f0, df, fmax)
            if not len(centre):
                continue
            lo = np.maximum(np.floor(centre - LOBE).astype(int), 0)
            for c, e, l0 in zip(centre, exp_, lo):
                sl = slice(l0, min(nb, l0 + int(2 * LOBE) + 2))
                models[i, sl] = np.maximum(models[i, sl], e * _kernel(bins[sl] - c))
        tot = models.sum(axis=0)
        resid = np.maximum(m - tot, 0.0) + 1e-9
        mp = models**power
        den = mp.sum(axis=0) + resid**power
        for i, (f0, g) in enumerate(notes):
            masks[g, :, t] += (mp[i] / den).astype(np.float32)
    return masks
