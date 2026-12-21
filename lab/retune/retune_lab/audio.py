"""Small audio helpers shared by corpus, metrics and runner."""

from __future__ import annotations

from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

SR = 44100


def to_mono(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x)
    if x.ndim == 2:
        x = x.mean(axis=1)
    return x.astype(np.float32)


def resample(x: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    if sr_in == sr_out:
        return np.asarray(x, dtype=np.float32)
    g = gcd(sr_in, sr_out)
    return signal.resample_poly(x, sr_out // g, sr_in // g).astype(np.float32)


def load_mono(path: str | Path, sr: int = SR, start: float = 0.0, dur: float | None = None) -> np.ndarray:
    info = sf.info(str(path))
    s0 = int(round(start * info.samplerate))
    n = -1 if dur is None else int(round(dur * info.samplerate))
    x, sr_in = sf.read(str(path), start=s0, frames=n, dtype="float32", always_2d=False)
    return resample(to_mono(x), sr_in, sr)


def write_wav(path: str | Path, x: np.ndarray, sr: int = SR) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.asarray(x, dtype=np.float32), sr, subtype="FLOAT")


def write_wav16(path: str | Path, x: np.ndarray, sr: int = SR) -> None:
    """16-bit PCM for the browser pages (smaller, plays everywhere)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.clip(np.asarray(x, dtype=np.float32), -1, 1), sr, subtype="PCM_16")


def fit_length(y: np.ndarray, n: int) -> np.ndarray:
    """Zero-pad or cut to n samples (used only to *score* outputs that broke the length contract)."""
    y = np.asarray(y, dtype=np.float32).reshape(-1)
    if len(y) >= n:
        return y[:n]
    return np.concatenate([y, np.zeros(n - len(y), np.float32)])


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64)) + 1e-20))


def db(x: float) -> float:
    return float(20 * np.log10(max(x, 1e-12)))


def biquad(kind: str, f0: float, sr: int, q: float = 0.707, gain_db: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """RBJ cookbook biquad (b, a)."""
    a_ = 10 ** (gain_db / 40)
    w0 = 2 * np.pi * f0 / sr
    cw, sw = np.cos(w0), np.sin(w0)
    alpha = sw / (2 * q)
    if kind == "lowpass":
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
        a = [1 + alpha, -2 * cw, 1 - alpha]
    elif kind == "highpass":
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
        a = [1 + alpha, -2 * cw, 1 - alpha]
    elif kind == "peak":
        b = [1 + alpha * a_, -2 * cw, 1 - alpha * a_]
        a = [1 + alpha / a_, -2 * cw, 1 - alpha / a_]
    elif kind == "bandpass":
        b = [alpha, 0, -alpha]
        a = [1 + alpha, -2 * cw, 1 - alpha]
    else:
        raise ValueError(kind)
    b, a = np.array(b, float), np.array(a, float)
    return b / a[0], a / a[0]


def apply_chain(x: np.ndarray, chain: list[tuple], sr: int = SR) -> np.ndarray:
    y = np.asarray(x, dtype=np.float64)
    for spec in chain:
        b, a = biquad(*spec[:2], sr, *spec[2:])
        y = signal.lfilter(b, a, y)
    return y.astype(np.float32)
