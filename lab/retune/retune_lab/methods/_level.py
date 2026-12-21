"""Put back the input's short-term loudness after a shift (not an overall normalisation).

Formant preservation moves energy between bands, so rb_r3_formant comes out ~0.4-1.1 LU louder or quieter
than the ground truth (and the ground truth is within ~0.2 LU of the input: a detuned string isn't louder).
`match()` measures K-weighted loudness (BS.1770 filters, as the LUFS metric does) of input and output in
400 ms windows (EBU "momentary"), and applies the smoothed ratio as a slow gain, so the dynamics of the
playing come back as they were without re-imposing the input's note envelopes on the output.

  - windows where the input is more than GATE_DB below its loudest window keep the neighbouring gain
    (silence and room noise aren't matched),
  - the gain stays within ±MAX_DB (a shift never needs more; anything bigger is a measuring artefact).
"""

from __future__ import annotations

import numpy as np
import pyloudnorm
from scipy import ndimage, signal

WIN_S = 0.400
GATE_DB = 40.0
MAX_DB = 3.0


def _kpower(x: np.ndarray, sr: int) -> np.ndarray:
    y = x.astype(np.float64)
    for f in pyloudnorm.Meter(sr)._filters.values():  # K-weighting: high shelf + high pass, per BS.1770
        y = signal.lfilter(f.b, f.a, y)
    n = max(1, int(WIN_S * sr))
    return np.maximum(ndimage.uniform_filter1d(y * y, n, mode="nearest"), 0.0)  # float error can dip below 0


def gain_curve(y: np.ndarray, x: np.ndarray, sr: int) -> np.ndarray:
    px, py = _kpower(x, sr), _kpower(y, sr)
    db = 10 * np.log10((px + 1e-20) / (py + 1e-20))
    live = 10 * np.log10(px + 1e-20) > 10 * np.log10(px.max() + 1e-20) - GATE_DB
    if not live.any():
        return np.ones(len(x))
    idx = np.arange(len(x))
    db = np.interp(idx, idx[live], db[live])  # hold the gain through quiet stretches
    db = np.clip(db, -MAX_DB, MAX_DB)
    db = ndimage.uniform_filter1d(db, max(1, int(WIN_S * sr)), mode="nearest")
    return 10 ** (db / 20)


def match(y: np.ndarray, x: np.ndarray, sr: int) -> np.ndarray:
    if len(y) == 0 or float(np.max(np.abs(x))) == 0.0:
        return y
    return (y * gain_curve(y, x, sr)).astype(np.float32)
