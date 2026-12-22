"""Several passes over one guitar: three listeners propose, their evidence is weighed, repeats of a riff correct each other.
Every note carries `conf`, the pipeline's own belief that it is right; `doubts` are the ones it was least sure about, kept or not."""
import numpy as np
from . import ear, judge, riff
from .notes import DATA
B1 = str(DATA.parent / "models/ear-b1.onnx"); MIX = dict(w=(.4, .2, .4), bar=.5)


def big_posteriors(y, sr, path):
    """[T, 88] onset and note at 100 frames a second, from a .pth (torch) or .onnx"""
    from . import big
    import torch
    d = "mps" if torch.backends.mps.is_available() else "cpu"; return big.posteriors(_net(path, d), y, sr)


_nets = {}
def _net(path, d):
    from . import big
    if (path, d) not in _nets: _nets[path, d] = big.load(path, d)
    return _nets[path, d]


def evidence(y, sr, weights):
    """what each listener heard, on one clock"""
    p = {k: v for k, v in judge.listen(y, sr, B1).items() if k != "S"}; G = big_posteriors(y, sr, weights); T = len(p["note"]); i = np.minimum((np.arange(T) / judge.FPS * 100).round().astype(int), len(G["onset"]) - 1); O = G["onset"].astype("float32")
    O = np.maximum(O, np.maximum(np.pad(O, ((1, 0), (0, 0)))[:-1], np.pad(O, ((0, 1), (0, 0)))[1:])); q = slice(judge.LOW - 21, judge.LOW - 21 + judge.NOTES); return dict(p, go=O[i][:, q], gn=G["note"][i][:, q])


def weigh(p, w=None, floor=.15, rings=.15, gap=.06):
    """candidates [dict(t, midi, conf)] and the summed note activity"""
    from scipy.ndimage import maximum_filter1d, gaussian_filter1d
    a, b, g = w or MIX["w"]; A = np.maximum(p["onset"], p["soft"]).astype("float32"); O = gaussian_filter1d(a * A + b * p["bo"].astype("float32") + g * np.minimum(1, 1.6 * p["go"].astype("float32")), .6, axis=0); N = a * p["note"].astype("float32") + b * p["bn"].astype("float32") + g * p["gn"].astype("float32")
    M = maximum_filter1d(O, 2 * int(gap * judge.FPS) + 1, axis=0); T, P = np.nonzero((O >= floor) & (O >= M)); return [dict(t=t / judge.FPS, f=int(t), midi=int(m) + judge.LOW, conf=float(O[t, m])) for t, m in zip(T, P) if N[t:t + 6, m].max(initial=0) >= rings], N


def settle(c, bar=None):
    """belief per candidate after the riff has corrected itself, and which to keep"""
    if len(c) < 4: return np.array([float(n["conf"] > (bar or MIX["bar"])) for n in c]), [i for i, n in enumerate(c) if n["conf"] > (bar or MIX["bar"])], {}
    z, step, info = riff.settle([n["t"] for n in c], [n["midi"] for n in c], [n["conf"] for n in c], k=.5, half=16, need=.6, mid=bar or MIX["bar"]); C = [(n["f"], n["midi"] - judge.LOW) for n in c]
    for n, s, b in zip(c, step, z): n.update(step=int(s), belief=float(b))
    return z, judge.select(C, z, .5, .06), info


def transcribe(y, sr, weights, w=None, bar=None):
    """(notes, everything considered, info). Notes: t, off, midi, conf, how"""
    p = evidence(y, sr, weights); c, N = weigh(p, w); z, K, info = settle(c, bar); out = []; T = len(N); by = {}
    for i in K: by.setdefault(c[i]["midi"], []).append(c[i]["f"])
    for i in K:
        n, m = c[i], c[i]["midi"] - judge.LOW; e = n["f"] + 3; stop = min([f for f in by[n["midi"]] if f > n["f"]], default=T)
        while e < stop and N[e, m] > .28: e += 1
        q = slice(max(0, n["f"] - 3), n["f"] + 4); soft = p["soft"][q, m].max() > p["onset"][q, m].max(); out.append(dict(t=n["t"], off=e / judge.FPS, e=e, midi=n["midi"], conf=float(z[i]), how="legato" if soft and p["go"][q, m].max() < .5 else "pick"))
    sure = float(np.mean(np.abs(z - .5) > .3)) if len(z) else 0.; info.update(doubtful=float(np.sum(np.abs(z - .5) < .3) / max(1, len(K)))); return ear.how(sorted(out, key=lambda n: n["t"]), p), c, info
