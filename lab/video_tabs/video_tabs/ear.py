"""The trained ear: log-frequency spectra, harmonics stacked, a small CNN (ONNX), then notes.

Features are kept outside the network and simple on purpose (two FFT sizes and one sparse matrix) so they port easily.
"""
import numpy as np, librosa
from functools import lru_cache
from pathlib import Path

SR, HOP = 22050, 256
FPS = SR / HOP
LOW, NOTES, B = 38, 53, 3                       # MIDI 38-90, 3 bins a semitone
HARM = (.5, 1, 2, 3, 4, 5, 6, 8)
BINS = (12 + NOTES + 36) * B                    # an octave below LOW up to three octaves above the top
WINS = ((4096, 8192), (1024, 4096))
SHIFT = [int(round(12 * B * (1 + np.log2(h)))) for h in HARM]


@lru_cache
def fbank(nfft):
    """[BINS, nfft/2+1] triangles centred on each log-frequency bin, at least one FFT bin wide."""
    f = np.fft.rfftfreq(nfft, 1 / SR); m = LOW - 12 + (np.arange(BINS) - (B - 1) / 2) / B
    c = 440 * 2 ** ((m - 69) / 12); w = np.maximum(c * (2 ** (1 / (12 * B)) - 1), SR / nfft)
    M = np.maximum(0, 1 - np.abs(f[None] - c[:, None]) / w[:, None]); M[c > SR / 2] = 0
    return (M / np.maximum(M.sum(1, keepdims=True), 1e-9)).astype("float32")


def level(y): return y / (np.percentile(np.abs(y), 99.8) + 1e-9)


def spectra(y):
    """[2, T, BINS], about -3.5..1 (units of 20 dB)"""
    T = len(y) // HOP + 1; out = []
    for win, nfft in WINS:
        p = np.pad(y, (win // 2, win)); w = np.hanning(win).astype("float32"); w /= w.sum() / 2; M = fbank(nfft); r = []
        F = np.lib.stride_tricks.sliding_window_view(p, win)[::HOP][:T]
        for i in range(0, T, 512): r.append(np.abs(np.fft.rfft(F[i:i + 512] * w, nfft)).astype("float32") ** 2 @ M.T)
        out.append(np.log10(np.concatenate(r) + 1e-9) / 2 + 2)
    return np.maximum(np.stack(out), -2.5).astype("float32")


def stack(S):
    """[..., T, BINS] of two spectra -> [16, T, NOTES*B]"""
    S = np.pad(S, ((0, 0), (0, 0), (0, SHIFT[-1] + NOTES * B - BINS)), constant_values=-2.5) if SHIFT[-1] + NOTES * B > BINS else S
    return np.concatenate([S[:, :, s:s + NOTES * B] for s in SHIFT])


@lru_cache
def session(path):
    import onnxruntime as ort
    o = ort.SessionOptions(); o.intra_op_num_threads = 2
    return ort.InferenceSession(str(path), o, providers=["CPUExecutionProvider"])


def posteriors(y, sr, path):
    y = librosa.resample(np.asarray(y, "float32"), orig_sr=sr, target_sr=SR) if sr != SR else np.asarray(y, "float32")
    X = stack(spectra(level(y))); T = X.shape[1]; W, H = 1024, 64; s = session(path); out = None
    for a in range(0, T, W - 2 * H):
        x = X[:, a:a + W]; k = x.shape[1]; x = np.pad(x, ((0, 0), (0, W - k), (0, 0)), constant_values=-2.5)
        r = s.run(None, {"x": x[None]})
        if out is None: out = [np.zeros((T, z.shape[-1] if z.ndim == 3 else 1), "float32") for z in r]
        u = 0 if a == 0 else H
        for o, z in zip(out, r): o[a + u:a + k] = z[0, u:k]
        if a + W >= T: break
    return dict(note=out[0], onset=out[1], soft=out[2], contour=out[3])


def decode(p, on=.5, soft=.5, fr=.35, minlen=.045, again=.05):
    """An attack or a legato arrival starts a note; it lasts while its pitch stays active."""
    N, A, L = p["note"], p["onset"], p["soft"]; O = np.maximum(A / on, L / soft); out = []; T = len(N)
    for m in range(N.shape[1]):
        o = O[:, m]; pk = []
        for t in np.flatnonzero(o >= 1):
            if o[t] < o[max(0, t - 2):t + 3].max(): continue
            if pk and t - pk[-1] < again * FPS: continue
            pk.append(int(t))
        for i, t in enumerate(pk):
            stop = pk[i + 1] if i + 1 < len(pk) else T; e = t + 1
            while e < stop and (N[e, m] > fr or (e + 2 < stop and N[e + 2, m] > fr)): e += 1
            if (e - t) / FPS >= minlen and N[t:t + 5, m].max() > fr:
                out.append(dict(t=t / FPS, off=e / FPS, midi=m + LOW, conf=float(o[t]), how="pick" if A[t, m] / on >= L[t, m] / soft else "legato"))
    return sorted(out, key=lambda n: n["t"])


def transcribe(y, sr, path, **k): return decode(posteriors(y, sr, path), **k)
