"""Single-line guitar: continuous pitch by Viterbi over harmonic salience, then notes.

Salience after Astra's kp.py (45 ms window, 5 ms hop, 12 harmonics over a local spectral floor); what it read off a
chart by eye is done by two decoders: one follows the pitch in 0.1-semitone steps, one says which note that is.
"""
import numpy as np, librosa
from scipy.ndimage import uniform_filter1d, gaussian_filter1d, maximum_filter1d
from scipy.signal import find_peaks

SR, HOP, NFFT = 24000, 120, 8192
DT = HOP / SR
LO, HI, STEP = 39.0, 89.0, 0.1
GRID = np.arange(LO, HI, STEP)


def frames(y, win):
    p = np.pad(y, (win // 2, win // 2))
    f = np.lib.stride_tricks.sliding_window_view(p, win)[::HOP]
    return f * np.hanning(win).astype("float32")


def salience(y, win=1080, chunk=1000):
    h = np.arange(1, 13)
    bins = np.rint(440 * 2 ** ((GRID[:, None] - 69) / 12) * h * NFFT / SR).astype(int)
    w = np.clip(1 - (bins - 1440) / 400, 0, 1) * np.where(h == 1, 1.8, np.where(h == 2, 1, .82))
    bins = np.minimum(bins, NFFT // 2)
    F = frames(y, win); out = []
    for i in range(0, len(F), chunk):
        z = np.abs(np.fft.rfft(F[i:i + chunk], NFFT, axis=1)).astype("float32")
        s = np.maximum(z - .8 * uniform_filter1d(z, 45, axis=1), 0) ** .65
        o = np.zeros((len(z), len(GRID)), "float32")
        for k in range(12): o += s[:, bins[:, k]] * w[:, k].astype("float32")
        out.append(o * (1 + .28 * np.minimum(6, np.sqrt(z[:, bins[:, 0]]))))
    return np.concatenate(out)


def flux(y, win=480):
    F = frames(y, win)
    z = np.log1p(30 * np.abs(np.fft.rfft(F, 1024, axis=1)))[:, 12:300]
    d = np.maximum(0, z[4:] - z[:-4]).mean(1)
    return np.concatenate([np.zeros(2), d, np.zeros(2)])


def follow(S, voice=.32, jump=1.6, glide=.05):
    """Pitch path; -1 where nothing plays. S is scaled by the loud part of the take."""
    ref = np.percentile(S.max(1), 90) + 1e-9
    E = np.minimum(S / ref, 1.2)
    T, N = E.shape; W = 4
    move = glide * np.abs(np.arange(-W, W + 1))
    D = np.zeros(N); U = 0.0
    back = np.zeros((T, N), "int16"); ub = np.zeros(T, "int16")
    for t in range(T):
        pad = np.pad(D, W, constant_values=-1e9)
        c = np.lib.stride_tricks.sliding_window_view(pad, 2 * W + 1) - move
        k = c.argmax(1); stay = c[np.arange(N), k]; b = np.arange(N) + k - W
        j = int(D.argmax()); alt, src = max((D[j] - jump, j), (U - jump * .5, -1))
        use = alt > stay
        nu = max((U, -1), (D[j] - jump * .5, j)); ub[t] = nu[1]
        D = np.where(use, alt, stay) + E[t]; back[t] = np.where(use, src, b); U = nu[0] + voice
    path = np.zeros(T, int); s = int(D.argmax()) if D.max() > U else -1
    for t in range(T - 1, -1, -1):
        path[t] = s; s = int(ub[t]) if s < 0 else int(back[t][s])
    return np.where(path < 0, -1.0, GRID[path]), E


def quantise(p, change=5.0, tune=0.0, sig=.28):
    """Which semitone the path sits on: staying is free, changing costs, so a glide's passing pitches don't count."""
    out = np.full(len(p), -1); v = p > 0
    edges = np.flatnonzero(np.diff(np.concatenate([[0], v.astype(int), [0]])))
    M = np.arange(38, 90)
    for a, b in zip(edges[::2], edges[1::2]):
        q = p[a:b] - tune
        C = np.minimum(np.abs(q[:, None] - M) / sig, 4) ** 2 * .25
        D = C[0].copy(); B = np.zeros(C.shape, int)
        for t in range(1, len(q)):
            j = int(D.argmin()); jump = D[j] + change
            use = D > jump; B[t] = np.where(use, j, np.arange(len(M))); D = np.where(use, jump, D) + C[t]
        s = int(D.argmin())
        for t in range(len(q) - 1, -1, -1): out[a + t] = M[s]; s = B[t][s]
    return out


def tuning(p):
    v = p[p > 0]
    if len(v) < 50: return 0.0
    a = np.angle(np.exp(2j * np.pi * v).mean()) / (2 * np.pi)
    return float(a)


def transcribe(y, sr, voice=.32, jump=1.6, change=5.0, onset=.22, minlen=.045, repick=.09, full=False):
    y = librosa.resample(np.asarray(y, "float32"), orig_sr=sr, target_sr=SR) if sr != SR else np.asarray(y, "float32")
    y = y / (np.percentile(np.abs(y), 99.5) + 1e-9)
    S = salience(y); p, E = follow(S, voice, jump)
    tn = tuning(p); q = quantise(p, change, tn)
    f = flux(y)[:len(p)]; f = np.pad(f, (0, len(p) - len(f))); f = f / (np.percentile(f, 99) + 1e-9)
    pk, _ = find_peaks(f, height=onset, distance=int(repick / DT), prominence=onset * .7)
    cuts = np.flatnonzero(np.diff(q)) + 1
    notes = []; starts = [0, *cuts, len(q)]
    for a, b in zip(starts, starts[1:]):
        if q[a] < 0 or (b - a) * DT < minlen: continue
        inner = [k for k in pk if a + repick / DT < k < b - .05 / DT]
        seg = [a, *inner, b]
        for i, (u, w) in enumerate(zip(seg, seg[1:])):
            near = f[max(0, u - 6):u + 7].max() if u + 7 < len(f) else 0
            notes.append(dict(t=u * DT, off=w * DT, midi=int(q[a]), attack=float(near), repick=i > 0,
                              conf=float(E[u:w].max(1).mean())))
    return (notes, dict(p=p - tn, q=q, f=f, E=E, tune=tn)) if full else notes
