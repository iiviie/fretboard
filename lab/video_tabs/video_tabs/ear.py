"""The trained ear: log-frequency spectra, harmonics stacked, a small CNN (ONNX), then notes.

Features are kept outside the network and simple on purpose (two FFT sizes and one sparse matrix) so they port easily.
"""
import numpy as np
from functools import lru_cache
from pathlib import Path

SR, HOP = 22050, 256
FPS = SR / HOP
LOW, NOTES, B = 38, 53, 3                       # MIDI 38-90, 3 bins a semitone
HARM = (.5, 1, 2, 3, 4, 5, 6, 8)
BINS = (12 + NOTES + 36) * B                    # an octave below LOW up to three octaves above the top
WINS = ((4096, 8192), (1024, 4096))
OUT = ("note", "onset", "soft", "contour", "slide", "bend")  # a2 has only the first four
SHIFT = [int(round(12 * B * (1 + np.log2(h)))) for h in HARM]


@lru_cache
def fbank(nfft):
    """[BINS, nfft/2+1] triangles centred on each log-frequency bin, at least one FFT bin wide."""
    f = np.fft.rfftfreq(nfft, 1 / SR); m = LOW - 12 + (np.arange(BINS) - (B - 1) / 2) / B
    c = 440 * 2 ** ((m - 69) / 12); w = np.maximum(c * (2 ** (1 / (12 * B)) - 1), SR / nfft)
    M = np.maximum(0, 1 - np.abs(f[None] - c[:, None]) / w[:, None]); M[c > SR / 2] = 0
    return (M / np.maximum(M.sum(1, keepdims=True), 1e-9)).astype("float32")


def resample(y, sr, to):
    """mono sound at another rate, to the bit what librosa.resample makes of it: librosa itself takes a second to import"""
    y = np.asarray(y, "float32")
    if not np.isfinite(y).all(): raise ValueError("the sound has samples that are not numbers")
    if sr == to: return y
    import soxr; n = int(np.ceil(len(y) * (float(to) / sr))); y = soxr.resample(y, sr, to, "soxr_hq")[:n]; return np.pad(y, (0, n - len(y)))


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


class Chip:
    """an ear's ONNX file played by PyTorch on a Mac's graphics chip, with onnxruntime's two calls. The same to 1e-5; onnxruntime wanted two and a half seconds of the processor for each ear on a reel"""
    def __init__(s, path):
        import onnx, torch; from onnx.helper import get_attribute_value as get; from onnx.numpy_helper import to_array
        g = onnx.load(path).graph; s.out = g.output; s.W = {i.name: torch.from_numpy(to_array(i).copy()).to("mps") for i in g.initializer}; s.g = [(n.op_type, list(n.input), n.output[0], {a.name: get(a) for a in n.attribute}) for n in g.node]; s.at = {o: int(to_array(a["value"])) for t, _, o, a in s.g if t == "Constant" and not a["value"].dims}; s.last = {n: j for j, (_, i, _, _) in enumerate(s.g) for n in i}
    def get_outputs(s): return s.out
    def run(s, _, x):
        import torch, torch.nn.functional as F
        V = {**s.W, **{k: torch.from_numpy(v).to("mps") for k, v in x.items()}}
        with torch.no_grad():
            for j, (t, i, o, a) in enumerate(s.g):
                if t == "Conv": V[o] = F.conv2d(V[i[0]], V[i[1]], V[i[2]] if len(i) > 2 else None, a["strides"], a["pads"][:2], a["dilations"], a["group"])
                elif t == "Relu": V[o] = V[i[0]].relu()
                elif t == "Add": V[o] = V[i[0]] + V[i[1]]
                elif t == "Resize": V[o] = V[i[0]].repeat_interleave(B, -1)                                          # from semitones back to bins, the only one there is
                elif t == "Gather": V[o] = V[i[0]].select(a["axis"], s.at[i[1]])
                elif t == "Sigmoid": V[o] = V[i[0]].sigmoid()
                elif t != "Constant": raise NotImplementedError(t)
                for n in set(i):
                    if s.last[n] == j: V.pop(n, None)                      # not needed any more: a window takes a sixth of the memory
        return [V[o.name].cpu().numpy() for o in s.out]


@lru_cache
def session(path):
    import torch
    if torch.backends.mps.is_available(): return Chip(path)
    import onnxruntime as ort
    o = ort.SessionOptions(); o.intra_op_num_threads = 2
    return ort.InferenceSession(str(path), o, providers=["CPUExecutionProvider"])


def posteriors(y, sr, path, S=None):
    """S: the spectra() of level(y), if somebody has them already"""
    X = stack(spectra(level(resample(y, sr, SR))) if S is None else S); T = X.shape[1]; W, H = 1024, 64; s = session(path); out = None
    for a in range(0, T, W - 2 * H):
        x = X[:, a:a + W]; k = x.shape[1]; x = np.pad(x, ((0, 0), (0, W - k), (0, 0)), constant_values=-2.5)
        r = s.run(None, {"x": x[None]})
        if out is None: out = [np.zeros((T, z.shape[-1] if z.ndim == 3 else 1), "float32") for z in r]
        u = 0 if a == 0 else H
        for o, z in zip(out, r): o[a + u:a + k] = z[0, u:k]
        if a + W >= T: break
    return dict(zip((o.name for o in s.get_outputs()), out))


def decode(p, on=.7, soft=.4, fr=.25, minlen=.045, again=.12, held=.7, w=0., bend=.5, ring=.12):
    """An attack or a legato arrival starts a note; it lasts while its pitch stays active.
    A new attack on a pitch that is already sounding must clear a higher bar (`held`): ripple in a held note looks like one.
    The more steadily it rang on until then, the higher (`ring`): a string struck again dips first.
    w: share of basic-pitch in the onset and note maps (needs p["bp"])."""
    N, A, L = p["note"], p["onset"], p["soft"]
    if w:
        T = min(len(N), len(p["bp"]["note"])); q = [p["bp"][k][:T, LOW - 21:LOW - 21 + NOTES] for k in ("note", "onset")]
        N = (1 - w) * N[:T] + w * q[0]; A = (1 - w) * np.maximum(A, L)[:T] + w * q[1]; L = A * 0
    O = np.maximum(A / on, L / soft); out = []; T = len(N); g = int(round(again * FPS))
    for m in range(N.shape[1]):
        o = O[:, m]; c = [t for t in np.flatnonzero(o >= 1) if o[t] >= o[max(0, t - 2):t + 3].max()]; pk = []
        for t in sorted(c, key=lambda t: -o[t]):  # strongest first, neighbours within `again` give way
            if all(abs(t - u) >= g for u in pk): pk.append(int(t))
        pk.sort(); cur = None
        for i, t in enumerate(pk):
            stop = pk[i + 1] if i + 1 < len(pk) else T; e = t + 1
            while e < stop and (N[e, m] > fr or (e + 2 < stop and N[e + 2, m] > fr)): e += 1
            if cur and t - cur["e"] <= 1 and A[t, m] < held + ring * float(N[max(0, t - 5):t + 1, m].min()): cur["e"] = e; cur["off"] = e / FPS; continue
            if (e - t) / FPS >= minlen and N[t:t + 5, m].max() > fr:
                cur = dict(t=t / FPS, off=e / FPS, e=e, midi=m + LOW, conf=float(o[t]), how="pick" if A[t, m] / on >= L[t, m] / soft else "legato"); out.append(cur)
    return how(sorted(out, key=lambda n: n["t"]), p, bend)


def track(C, t, e, p, lo=1.0, hi=1.0):
    """Follow one line on the contour from pitch p. The first frame may look lo below and hi above; nan where it's lost."""
    m = LOW + (np.arange(C.shape[1]) - 1) / B; out = np.full(max(0, e - t), np.nan); cur = p
    for i in range(len(out)):
        k = np.flatnonzero((m >= cur - (.8 if i else lo)) & (m <= cur + (.8 if i else hi))); c = C[t + i, k]
        if not len(k) or c.max() < .15: continue
        j = c.argmax(); q = slice(max(0, j - 1), j + 2); cur = out[i] = (c[q] * m[k][q]).sum() / c[q].sum()
    return out


def tuning(C):
    t, k = np.nonzero(C > .5)
    return float(np.angle(np.exp(2j * np.pi * (k - 1) / B).mean()) / (2 * np.pi)) if len(t) > 50 else 0.0


def how(notes, p, bend=.5, repitch=True):
    """Name each note's articulation: pick, hammer, pull, slide or bend (midi = the fret held, peak = highest pitch reached)."""
    if "contour" not in p: return notes
    C = np.asarray(p["contour"], "float32"); tn = tuning(C); out = []
    for n in notes:
        a, e, m = int(round(n["t"] * FPS)), min(n["e"], len(C)), n["midi"]
        prev = max((q for q in out if q["t"] < n["t"] - .03 and q["off"] > n["t"] - .06 and 0 < abs(q["midi"] - m) <= 12), key=lambda q: (abs(q["midi"] - m) <= 5, q["t"]), default=None)
        if "bend" in p:
            # a fast bend is first heard a fret or two high; on the way back the bend output lights up on the fret really held
            z2 = min(e + int(.12 * FPS), len(C))
            for b in (m - 1, m - 2) if repitch else ():  # only when this ear alone chose the pitch
                if b < LOW: break
                r = b - LOW; q = np.flatnonzero(p["bend"][a + 2:z2, r] > bend)
                if len(q) >= 3 and max(p["onset"][a + 3:a + 3 + q[-1], r].max(initial=0), p["soft"][a + 3:a + 3 + q[-1], r].max(initial=0)) < .5:
                    e2 = a + 3 + int(q[-1]); n["midi"] = m = b; e = max(e, e2); n["off"] = max(n["off"], e2 / FPS); break
            z = np.flatnonzero(p["bend"][a:e, m - LOW] > bend)
            if len(z) >= 3:
                x = track(C, a + int(z[0]), e, m + tn + 1, 1.2, 2.5) - tn; top = np.nanmax(x) if np.isfinite(x).any() else m
                if top > m + .4: n.update(how="bend", peak=int(max(m + 1, round(top))))
        if n["how"] == "pick" and "slide" in p and prev:  # a hammer-on also sounds like an attack: half as much "soft" is enough
            w = slice(max(0, a - 3), a + 4)
            if p["soft"][w, m - LOW].max() > max(.3, .5 * p["onset"][w, m - LOW].max()): n["how"] = "legato"
        if n["how"] == "legato":
            n["how"] = "pick" if prev is None else "slide" if "slide" in p and p["slide"][max(0, a - 2):a + 3, m - LOW].max() > .5 * p["soft"][max(0, a - 2):a + 3, m - LOW].max() \
                else "hammer" if m > prev["midi"] else "pull"
        out.append(n)
    for n in out: n.pop("e", None)
    return out


FUSED = dict(on=.55, held=.8, again=.07, fr=.35, w=.5, ring=0.)  # tuned on dev for ear-b1, like the defaults of decode()


HEARS = .5  # basic-pitch joins in when its typical certainty about the ear's notes is above this: muted low riffs .33-.38, all else .66 up


def transcribe(y, sr, path, fuse=False, **k):
    """Notes: t, off, midi, conf, how (pick, hammer, pull, slide, bend) and, for a bend, peak.
    fuse: average with basic-pitch; "auto": only when it hears what the ear hears."""
    p = posteriors(y, sr, path); q = {**p}
    if fuse:
        from . import bp
        q["bp"] = bp.posteriors(np.clip(np.asarray(y, "float32") / (np.percentile(np.abs(y), 99.8) + 1e-9) * .8, -1, 1), sr)
    if fuse == "auto":
        ns = decode(p, **k); h = [q["bp"]["note"][int(n["t"] * FPS):int(n["t"] * FPS) + 8, n["midi"] - 21].max(initial=0) for n in ns]
        if not h or np.median(h) < HEARS: return ns
    return decode(q, **({**FUSED, **k} if fuse else k))
