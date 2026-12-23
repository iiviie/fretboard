"""Several passes over one guitar: three listeners propose, their evidence is weighed against what the clip itself makes plain;
repeats of a riff can correct each other (`repeat`, off: it only won on a reference that assumes repetition).
Every note carries `conf`, the pipeline's own belief that it is right; `doubts` are the ones it was least sure about, kept or not."""
import numpy as np
from . import ear, judge, riff
from .notes import DATA
B1 = str(DATA.parent / "models/ear-b1.onnx"); MIX = dict(w=(.25, .25, .5), gain=1.6, bar=.6, rel=.7, held=.15, repeat=0.)  # best on dev with both big ears (devline.py); a learned mix was no better (fit_blend.py)


_nets = {}


def big_posteriors(y, sr, paths):
    """[T, 88] onset and note at 100 frames a second: the mean of what the big ears hear"""
    import torch
    from . import big
    d = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"; G = []
    for p in [paths] if isinstance(paths, (str, bytes)) or hasattr(paths, "open") else paths:
        if (p, d) not in _nets: _nets[p, d] = big.load(p, d)
        G.append(big.posteriors(_nets[p, d], y, sr))
    return {k: np.mean([g[k] for g in G], 0) for k in ("onset", "note")}


def evidence(y, sr, weights):
    """what each listener heard, on one clock"""
    p = {k: v for k, v in judge.listen(y, sr, B1).items() if k != "S"}; G = big_posteriors(y, sr, weights); T = len(p["note"]); i = np.minimum((np.arange(T) / judge.FPS * 100).round().astype(int), len(G["onset"]) - 1); O = G["onset"].astype("float32")
    O = np.maximum(O, np.maximum(np.pad(O, ((1, 0), (0, 0)))[:-1], np.pad(O, ((0, 1), (0, 0)))[1:])); q = slice(judge.LOW - 21, judge.LOW - 21 + judge.NOTES); return dict(p, go=O[i][:, q], gn=G["note"][i][:, q])


def weigh(p, w=None, floor=.15, rings=.15, gap=.06):
    """candidates [dict(t, midi, conf)] and the summed note activity"""
    from scipy.ndimage import maximum_filter1d, gaussian_filter1d
    a, b, g = w or MIX["w"]; A = np.maximum(p["onset"], p["soft"]).astype("float32"); O = gaussian_filter1d(a * A + b * p["bo"].astype("float32") + g * np.minimum(1, MIX["gain"] * p["go"].astype("float32")), .6, axis=0); N = a * p["note"].astype("float32") + b * p["bn"].astype("float32") + g * p["gn"].astype("float32")
    M = maximum_filter1d(O, 2 * int(gap * judge.FPS) + 1, axis=0); T, P = np.nonzero((O >= floor) & (O >= M)); return [dict(t=t / judge.FPS, f=int(t), midi=int(m) + judge.LOW, conf=float(O[t, m])) for t, m in zip(T, P) if N[t:t + 6, m].max(initial=0) >= rings], N


def settle(c, N):
    """belief per candidate (0.5 = the bar) and which to keep"""
    s = np.array([n["conf"] for n in c]); q = s[s > .25]; bar = min(MIX["bar"], MIX["rel"] * np.percentile(q, 75)) if len(q) else MIX["bar"]; C = [(n["f"], n["midi"] - judge.LOW) for n in c]
    s = s - np.array([MIX["held"] if N[max(0, f - 6):f, m].min(initial=1) > .5 else 0 for f, m in C]) if len(c) else s  # a pitch that never stopped must show a real attack
    z, step, info = riff.settle([n["t"] for n in c], [n["midi"] for n in c], np.clip(s, .001, 1), k=MIX["repeat"], mid=bar) if len(c) >= 4 else ((s > bar).astype(float), np.zeros(len(c), int), {})
    for n, st, b in zip(c, step, z): n.update(step=int(st), belief=float(b))
    return z, judge.select(C, z, .5, .06), dict(info, bar=float(bar))


def transcribe(y, sr, weights):
    """(notes, everything considered, info). Notes: t, off, midi, conf, how"""
    p = evidence(y, sr, weights); c, N = weigh(p); z, K, info = settle(c, N); out = []; T = len(N); by = {}
    for i in K: by.setdefault(c[i]["midi"], []).append(c[i]["f"])
    for i in K:
        n, m = c[i], c[i]["midi"] - judge.LOW; e = n["f"] + 3; stop = min([f for f in by[n["midi"]] if f > n["f"]], default=T)
        while e < stop and N[e, m] > .28: e += 1
        q = slice(max(0, n["f"] - 3), n["f"] + 4); soft = p["soft"][q, m].max() > p["onset"][q, m].max(); out.append(dict(t=n["t"], off=e / judge.FPS, e=e, midi=n["midi"], conf=float(z[i]), how="legato" if soft and p["go"][q, m].max() < .5 else "pick"))
    info.update(expect=float(2 * z[K].sum() / (len(K) + z.sum() + 1e-9)) if len(K) else 0.); return ear.how(sorted(out, key=lambda n: n["t"]), p), c, info


def voices(notes, y, sr, path):
    """every note learns which string it sounded like: `voice`, six log chances (our own model, tabnet.py)"""
    from . import tabnet
    import torch
    if not notes: return notes
    d = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    if ("tab", path) not in _nets: _nets["tab", path] = tabnet.load(path, d)
    p = tabnet.posteriors(_nets["tab", path], y, sr); S = np.nan_to_num(np.asarray(tabnet.strings(p, [dict(t=n["t"], off=max(n["off"], n["t"] + .05), midi=n["midi"]) for n in notes])), nan=1 / 6)
    for n, s in zip(notes, S): n["voice"] = np.log(s + .02)
    return notes


def calibrate(notes, seen, l2=.02):
    """One correction per string, so that this song's string sounds agree with the strings the camera chose: a bright guitar makes every string
    sound like the next thinner one. Changes `voice` in place."""
    from scipy.optimize import minimize
    P = [(n["voice"], q["string"]) for n, q in zip(notes, seen) if n.get("voice") is not None and q.get("string") is not None]
    if len(P) < 12: return False
    V = np.stack([v for v, _ in P]); s = np.array([x for _, x in P]); V = np.where(V > np.log(.0201), V, -9.)
    def f(b): z = V + b; z = z - z.max(1, keepdims=True); return float((np.log(np.exp(z).sum(1)) - z[np.arange(len(s)), s]).mean() + l2 * (b ** 2).sum())
    b = minimize(f, np.zeros(6), method="L-BFGS-B").x
    for n in notes:
        if n.get("voice") is not None: n["voice"] = n["voice"] + b
    return True
