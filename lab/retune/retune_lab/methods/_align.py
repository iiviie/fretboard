"""Shared wrapper that makes a third-party shifter keep the method contract exactly.

Every engine here (Rubber Band, Signalsmith) is called through `run()`, which
  - returns the input unchanged for 0 semitones, an empty input, or a constant (silent / pure DC) input;
  - removes the DC offset before shifting and adds it back after (a phase vocoder smears DC into LF rumble);
  - pads PAD_FRONT zeros before and PAD_TAIL zeros after, so very short inputs work and the engine's tail
    and any delay can be cut away cleanly;
  - measures the engine's constant delay at this exact setting with a click train (`delay()`, cached) and
    cuts the output so it lines up with the input timeline to the sample;
  - never clips: if the output peaks above CEILING, a look-ahead gain dip brings just those peaks down
    (no loudness normalisation; a take that stays under the ceiling is untouched).

Why a click train: a single-sample click has no pitch, so a perfect shifter returns the same click in the
same place. The median position of the output's energy peak around each click is the engine's delay at
that setting (checked against tier-A ground truth: it agrees within the R3 engine's ±30-sample jitter).
"""

from __future__ import annotations

import functools
from collections.abc import Callable

import numpy as np
from scipy import ndimage, signal

PAD_FRONT = 4096
PAD_TAIL = 16384
CEILING = 0.999

Engine = Callable[..., np.ndarray]  # engine(x: float32 1-D, sr, semitones, **params) -> float32 1-D (any length)
_ENGINES: dict[str, Engine] = {}


def _freeze(params: dict) -> tuple:
    return tuple(sorted(params.items()))


def _clicks(sr: int) -> tuple[np.ndarray, np.ndarray]:
    # 40 clicks at irregular spacing (0.17-0.25 s) over 8 s, so the median isn't tied to one hop phase
    gaps = 0.17 + 0.08 * ((np.arange(40) * 0.6180339887) % 1.0)
    idx = ((0.3 + np.concatenate([[0.0], np.cumsum(gaps[:-1])])) * sr).astype(int)
    n = int(idx[-1] + 0.5 * sr)
    x = np.zeros(n, np.float32)
    x[idx] = 0.5
    return x, idx


def _pad(x: np.ndarray) -> np.ndarray:
    return np.concatenate([np.zeros(PAD_FRONT, np.float32), x, np.zeros(PAD_TAIL, np.float32)])


@functools.lru_cache(maxsize=256)
def _delay_cached(name: str, sr: int, semitones: float, frozen: tuple) -> int:
    eng = _ENGINES[name]
    x, idx = _clicks(sr)
    y = np.asarray(eng(_pad(x), sr, semitones, **dict(frozen)), dtype=np.float64)[PAD_FRONT:]
    if len(y) < len(x):
        y = np.concatenate([y, np.zeros(len(x) - len(y))])
    e = y**2
    w = int(0.06 * sr)
    offs = [int(np.argmax(e[i - w: i + w])) - w for i in idx]
    return int(round(float(np.median(offs))))


def delay(name: str, engine: Engine, sr: int, semitones: float, params: dict) -> int:
    """Constant delay (samples, positive = output late) of `engine` at this setting, measured once and cached."""
    _ENGINES[name] = engine
    return _delay_cached(name, int(sr), float(semitones), _freeze(params))


def limit(y: np.ndarray, sr: int, ceiling: float = CEILING) -> np.ndarray:
    """Bring peaks above `ceiling` down with a smooth local gain dip; leave everything else bit-identical."""
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak <= ceiling:
        return y
    g = np.minimum(1.0, ceiling / np.maximum(np.abs(y.astype(np.float64)), 1e-12))
    half = max(1, int(0.010 * sr))
    g = ndimage.minimum_filter1d(g, 2 * half + 1, mode="nearest")
    # smoothing with a kernel no wider than the min filter keeps g <= the raw gain at every sample
    k = signal.windows.hann(2 * half + 3)[1:-1]
    g = np.convolve(np.pad(g, half, mode="edge"), k / k.sum(), mode="valid")
    out = (y * g).astype(np.float32)
    return np.clip(out, -ceiling, ceiling)  # float rounding guard only; g already did the work


def run(name: str, engine: Engine, x: np.ndarray, sr: int, semitones: float, params: dict, compensate: bool = True) -> np.ndarray:
    x = np.nan_to_num(np.asarray(x, dtype=np.float32).reshape(-1), nan=0.0, posinf=0.0, neginf=0.0)
    n = len(x)
    if n == 0 or semitones == 0:
        return x.copy()
    dc = float(np.mean(x, dtype=np.float64))
    xc = (x - dc).astype(np.float32)
    if float(np.max(np.abs(xc))) < 1e-9:  # digital silence or a constant: nothing to shift
        return x.copy()
    d = delay(name, engine, sr, semitones, params) if compensate else 0
    y = np.asarray(engine(_pad(xc), sr, semitones, **params), dtype=np.float32).reshape(-1)
    a = PAD_FRONT + d
    out = np.zeros(n, np.float32)
    lo, hi = max(a, 0), min(a + n, len(y))
    if hi > lo:
        out[lo - a: hi - a] = y[lo:hi]
    out += np.float32(dc)
    return limit(out, sr)
