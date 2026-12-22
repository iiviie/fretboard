"""Which string made this note? Every string has its own overtones: how strong each one is, how fast it fades, and how far stiffness
pushes it sharp. Cut the spectrum along the note's own overtones, let a small network read it.  -> [6] chances, impossible strings 0."""
import numpy as np
from functools import lru_cache
from .notes import OPEN
SR, N, HOP = 22050, 4096, 441; H = np.arange(1, 25); C = np.arange(-40, 121, 20); AT = np.array([.05, .09, .15, .23, .34]); DIM = len(H) * len(C) * len(AT) + len(AT) + 1


def spectrum(y):
    y = np.pad(y, (N // 2, N)); f = np.lib.stride_tricks.sliding_window_view(y, N)[::HOP] * np.hanning(N).astype("float32")
    return np.log10(np.abs(np.fft.rfft(f, axis=1)).astype("float32") + 1e-3)


def cut(S, t, off, midi):
    """[DIM] what the note's overtones look like over its first third of a second"""
    f = 440 * 2 ** ((midi - 69) / 12) * np.outer(H, 2 ** (C / 1200)).ravel(); b = np.minimum(f * N / SR, S.shape[1] - 2); i = b.astype(int); u = (b - i).astype("float32"); L = max(.06, off - t)
    k = np.clip(((t + np.minimum(AT, L)) * SR / HOP).round().astype(int), 0, len(S) - 1); X = S[k][:, i] * (1 - u) + S[k][:, i + 1] * u; X[:, f > SR / 2 - 300] = X.min()
    m = X.max(1, keepdims=True); return np.concatenate([np.maximum(X - m, -4).ravel(), (m[:, 0] - m.max()), [min(L, .5) * 2]]).astype("float32")


def possible(midi): return np.array([0 <= midi - o <= 22 for o in OPEN], "float32")


@lru_cache(4)
def net(path):
    z = np.load(path); return [(z[f"w{i}"], z[f"b{i}"]) for i in range(len(z.files) // 2 - 1)], z["mu"], z["sd"]


def guess(y, sr, notes, path):
    """[n, 6]: chance of each string for each note"""
    if sr != SR:
        import librosa; y = librosa.resample(np.asarray(y, "float32"), orig_sr=sr, target_sr=SR)
    if not len(notes): return np.zeros((0, 6))
    S = spectrum(y / (np.abs(y).max() + 1e-9)); L, mu, sd = net(path); M = np.array([n["midi"] for n in notes]); X = np.stack([cut(S, n["t"], n.get("off", n["t"] + .3), n["midi"]) for n in notes]); X = np.concatenate([(X - mu) / sd, np.eye(60, dtype="float32")[np.clip(M - 36, 0, 59)]], 1)
    for i, (w, b) in enumerate(L): X = X @ w + b; X = np.maximum(X, 0) if i < len(L) - 1 else X
    P = np.stack([possible(m) for m in M]); X = np.where(P > 0, X, -99); X = np.exp(X - X.max(1, keepdims=True)) * P; return X / (X.sum(1, keepdims=True) + 1e-9)
