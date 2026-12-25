"""Several passes over one guitar: three listeners propose, their evidence is weighed against what the clip itself makes plain;
repeats of a riff can correct each other (`repeat`, off: it only won on a reference that assumes repetition).
Every note carries `conf`, the pipeline's own belief that it is right; `doubts` are the ones it was least sure about, kept or not."""
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from . import bend, ear, judge, riff, strike, strum
from .notes import DATA
B1 = str(DATA.parent / "models/ear-b1.onnx"); MIX = dict(w=(.25, .25, .5), gain=1.6, bar=.6, rel=.7, held=.15, repeat=0.)  # three kinds of ear, best on dev (devline.py)
D1 = str(DATA.parent / "models/ear-d1.onnx"); MIX5 = dict(w=(.1, .1, .2, .4, .2), gain=1.6, bar=.5, rel=0., held=.15, repeat=0.)  # with the retrained small ear and our own model: b1, d1, basic-pitch, big ears, TabNet (combo.py)


_nets = {}


def _dev(): import torch; return "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"


def _net(kind, path, load):
    if (kind, path) not in _nets: _nets[kind, path] = load()
    return _nets[kind, path]


def ready(weights, tab=None):
    """everything read from the disk and in its place: the first second and a half of listening, which can pass while the guitar is still being split off"""
    _bigs(weights); ear.session(B1)
    if tab: ear.session(D1); N, side = _ours(tab); [n.to(_dev()) for n in N + [side] * (side is not None)]


def _bigs(paths):
    from . import big
    return [_net("big", p, lambda: big.load(p, _dev())) for p in ([paths] if isinstance(paths, (str, bytes)) or hasattr(paths, "open") else paths)]


def big_posteriors(y, sr, paths):
    """[T, 88] onset and note at 100 frames a second: the mean of what the big ears hear"""
    from . import big
    return big.posteriors(_bigs(paths), y, sr)


def evidence(y, sr, weights, tab=None):
    """what each listener heard, on one clock. What needs the processor is worked out while the networks have the graphics chip"""
    from . import big
    with ThreadPoolExecutor(2) as ex: a = ex.submit(judge.first, y, sr); n = ex.submit(_ours, tab) if tab else None; G = big_posteriors(y, sr, weights); t = _tab(tab, y, sr, n.result()) if tab else None; a = a.result()
    p = {k: v for k, v in judge.listen(y, sr, B1, a).items() if k != "S"}; d = ear.posteriors(y, sr, D1, a[0]) if tab else None; big.free(_dev()); T = len(p["note"]); i = np.minimum((np.arange(T) / judge.FPS * 100).round().astype(int), len(G["onset"]) - 1); O = G["onset"].astype("float32")
    O = np.maximum(O, np.maximum(np.pad(O, ((1, 0), (0, 0)))[:-1], np.pad(O, ((0, 1), (0, 0)))[1:])); q = slice(judge.LOW - 21, judge.LOW - 21 + judge.NOTES); p = dict(p, go=O[i][:, q], gn=G["note"][i][:, q])
    if tab is None: return p
    fit = lambda z: np.pad(np.asarray(z, "float32"), ((0, max(0, T - len(z))), (0, 0)))[:T]
    return dict(p, d_on=fit(np.maximum(d["onset"], d["soft"])), d_n=fit(d["note"]), t_on=fit(t["onset"][:, q]), t_n=fit(t["note"][:, q]), tab=t)


def _ours(path):
    """our own model, the versions beside it (tab_*.pt), and the string side taught by the camera on real reels (teach.py) or None; read from the disk, not yet on the graphics chip, which wants one thread at a time"""
    from . import tabnet, teach
    path = Path(path); N = [_net("tab", str(q), lambda: tabnet.load(q)) for q in [path] + sorted(path.parent.glob(path.stem + "_*.pt"))]; q = path.with_name("side.pt"); return N, _net("side", str(q), lambda: teach.load(str(q), N[0])) if q.exists() else None


def _tab(path, y, sr, ours=None):
    """what our own model hears: notes, and the string and fret of each. The versions beside it have a say in the notes, not in the strings:
    their mean hears notes better, but the one trained on every brightness knows strings best"""
    from . import tabnet
    N, side = ours or _ours(path); P = tabnet.together([n.to(_dev()) for n in N], y, sr, side and side.to(_dev())); return dict(P[0], onset=np.mean([p["onset"] for p in P], 0), note=np.mean([p["note"] for p in P], 0))


def weigh(p, mix=None, floor=.15, rings=.2, gap=.06):
    """candidates [dict(t, midi, conf)] and the summed note activity"""
    from scipy.ndimage import maximum_filter1d, gaussian_filter1d
    five = "t_on" in p; mix = mix or (MIX5 if five else MIX); f = lambda k: np.asarray(p[k], "float32"); A = np.maximum(f("onset"), f("soft")); big = np.minimum(1, mix["gain"] * f("go"))
    if five: a, d, b, g, t = mix["w"]; O = a * A + d * f("d_on") + b * f("bo") + g * big + t * np.minimum(1, 1.3 * f("t_on")); N = a * f("note") + d * f("d_n") + b * f("bn") + g * f("gn") + t * f("t_n")
    else: a, b, g = mix["w"]; O = a * A + b * f("bo") + g * big; N = a * f("note") + b * f("bn") + g * f("gn")
    O = gaussian_filter1d(O, .6, axis=0); M = maximum_filter1d(O, 2 * int(gap * judge.FPS) + 1, axis=0); T, P = np.nonzero((O >= floor) & (O >= M)); return [dict(t=t / judge.FPS, f=int(t), midi=int(m) + judge.LOW, conf=float(O[t, m])) for t, m in zip(T, P) if N[t:t + 6, m].max(initial=0) >= rings], N


def settle(c, N, mix=None):
    """belief per candidate (0.5 = the bar) and which to keep"""
    mix = mix or MIX; s = np.array([n["conf"] for n in c]); q = s[s > .25]; bar = min(mix["bar"], mix["rel"] * np.percentile(q, 75)) if len(q) and mix["rel"] else mix["bar"]; C = [(n["f"], n["midi"] - judge.LOW) for n in c]
    s = s - np.array([mix["held"] if N[max(0, f - 6):f, m].min(initial=1) > .5 else 0 for f, m in C]) if len(c) else s  # a pitch that never stopped must show a real attack
    z, step, info = riff.settle([n["t"] for n in c], [n["midi"] for n in c], np.clip(s, .001, 1), k=mix["repeat"], mid=bar) if len(c) >= 4 else ((s > bar).astype(float), np.zeros(len(c), int), {})
    for n, st, b in zip(c, step, z): n.update(step=int(st), belief=float(b))
    return z, judge.select(C, z, .5, .06), dict(info, bar=float(bar))


def transcribe(y, sr, weights, tab=None):
    """(notes, everything considered, info). Notes: t, off, midi, conf, how"""
    p = evidence(y, sr, weights, tab)
    if "t_on" in p: c, N, z, K, info = strum.rule(p)                     # five listeners: lined up in time first, and a lower bar inside a strum
    else: c, N = weigh(p, MIX); z, K, info = settle(c, N, MIX)
    K = sorted(K, key=lambda i: c[i]["f"])
    L = strike.really(y, sr, [dict(t=c[i]["t"], midi=c[i]["midi"], conf=float(z[i]), ring=float(N[max(0, c[i]["f"] - 6):max(1, c[i]["f"] - 1), c[i]["midi"] - judge.LOW].min(initial=1)), i=i) for i in K]); K = [n["i"] for n in L]; out = []; T = len(N); by = {}
    for i in K: by.setdefault(c[i]["midi"], []).append(c[i]["f"])
    for i in K:
        n, m = c[i], c[i]["midi"] - judge.LOW; e = n["f"] + 3; stop = min([f for f in by[n["midi"]] if f > n["f"]], default=T)
        while e < stop and N[e, m] > .28: e += 1
        q = slice(max(0, n["f"] - 3), n["f"] + 4); soft = p["soft"][q, m].max() > p["onset"][q, m].max(); out.append(dict(t=n["t"], off=e / judge.FPS, e=e, midi=n["midi"], conf=float(z[i]), how="legato" if soft and p["go"][q, m].max() < .5 else "pick"))
    info.update(expect=float(2 * z[K].sum() / (len(K) + z.sum() + 1e-9)) if len(K) else 0.); ns = bend.find(ear.how(sorted(out, key=lambda n: n["t"]), p, repitch=False), y, sr)         # a bend is written on the fret that is pressed
    if tab is not None: voices(ns, y, sr, tab, p["tab"])
    return ns, c, info


def guitars(y, sr, weights, tab=None):
    """[(name, notes, info)] of a stereo recording [n, channels]: one guitar, or two when they are panned apart and really play different things"""
    from . import pan
    one = lambda x: (lambda r: (r[0], r[2]))(transcribe(x.astype("float32"), sr, weights, tab))
    if not pan.two(y): return [("", *one(y.mean(1)))]
    P = [one(x) for x in pan.apart(y)]; s = pan.same(P[0][0], P[1][0])
    if s < pan.SAME: return [(k, ns, dict(i, same=s)) for k, (ns, i) in zip(("left", "right"), P)]
    ns, i = max(P, key=lambda p: p[1]["expect"]); return [("", ns, dict(i, same=s))]    # the same part on both sides: the side that is clearer, for their sum may cancel out


def voices(notes, y, sr, path, heard=None):
    """every note learns which string it sounded like: `voice`, six log chances (our own model, tabnet.py)"""
    from . import tabnet
    if not notes: return notes
    p = heard or _tab(path, y, sr); S = np.nan_to_num(np.asarray(tabnet.strings(p, [dict(t=n["t"], off=max(n["off"], n["t"] + .05), midi=n["midi"]) for n in notes])), nan=1 / 6)
    for n, s in zip(notes, S): n["voice"] = np.log(s + .02)
    return notes


def calibrate(notes, seen, known=None, l2=.02):
    """One correction per string, so that this song's string sounds agree with the strings the camera chose: a bright guitar makes every string
    sound like the next thinner one. known: for which notes the hand was really on screen. Changes `voice` in place."""
    from scipy.optimize import minimize
    P = [(n["voice"], q["string"]) for i, (n, q) in enumerate(zip(notes, seen)) if n.get("voice") is not None and q.get("string") is not None and (known is None or known[i])]
    if len(P) < 12: return False
    V = np.stack([v for v, _ in P]); s = np.array([x for _, x in P]); V = np.where(V > np.log(.0201), V, -9.)
    def f(b): z = V + b; z = z - z.max(1, keepdims=True); return float((np.log(np.exp(z).sum(1)) - z[np.arange(len(s)), s]).mean() + l2 * (b ** 2).sum())
    b = minimize(f, np.zeros(6), method="L-BFGS-B").x
    for n in notes:
        if n.get("voice") is not None: n["voice"] = n["voice"] + b
    return True
