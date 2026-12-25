"""Where is the neck? Our own vision model (boardnet.py) looks at single frames; the view most frames agree with starts the tracking, which used to
start from anything with evenly changing bars (captions, curtains, knitwear)."""
import numpy as np
from . import boardnet as bn
from .notes import DATA
NET = DATA / "models/live/board.pt"; _net = {}


def net():
    if not NET.exists(): return None
    if "n" not in _net: _net["n"] = bn.load(str(NET))
    return _net["n"]


def boards(F, many=16, n=None):
    """[(frame, Board)] of an even sample of frames"""
    n = n or net(); at = np.unique(np.linspace(len(F) * .04, len(F) * .96, min(many, len(F))).astype(int)).clip(0, len(F) - 1); return [(int(i), b) for i, b in zip(at, bn.looks(n, [F[i] for i in at])) if b is not None]


def line(b, shape):
    """(ends of the visible board, half its width in the middle, pixels of the visible wires along its middle)"""
    h, w = shape; n = np.arange(0, 23); p = b.at(n, .5); ok = np.isfinite(p).all(1) & (p[:, 0] > -.05 * w) & (p[:, 0] < 1.05 * w) & (p[:, 1] > -.05 * h) & (p[:, 1] < 1.05 * h)
    if ok.sum() < 6: return None
    p = p[ok]; m = int(np.median(n[ok])); e = b.at([m, m], [0., 1.]); return p[0], p[-1], float(np.hypot(*(e[0] - e[1])) / 2), p


def alike(a, b, size):
    """0..1: do two boards lie on the same line in the picture? (the camera or the player may move a little)"""
    d = max(min(np.hypot(*(a[0] - b[0])), np.hypot(*(a[0] - b[1]))), min(np.hypot(*(a[1] - b[0])), np.hypot(*(a[1] - b[1])))); u, v = (q[1] - q[0] for q in (a, b)); c = abs(u @ v) / (np.hypot(*u) * np.hypot(*v) + 1e-9); return float(np.exp(-(d / (.22 * size)) ** 2) * (c > .9))


def reference(F, sc, many=16, n=None):
    """(frame, (score, middle, angle, half width, slant, wires along it)) as neck.reference gives it, in pixels of the picture times sc; None if no neck is seen"""
    B = boards(F, many, n); size = np.hypot(*F.shape[1:3]); L = [(i, b, line(b, F.shape[1:3])) for i, b in B]; L = [q for q in L if q[2] is not None]
    if not L: return None
    vote = [b.score * sum(z.score * alike(l, m, size) for _, z, m in L) for _, b, l in L]; i, b, l = L[int(np.argmax(vote))]; p = l[3] * sc; c = (p[0] + p[-1]) / 2; d = p[-1] - p[0]; t = float(np.arctan2(d[1], d[0])); t = (t + np.pi / 2) % np.pi - np.pi / 2
    u = np.array([np.cos(t), np.sin(t)]); return i, (float(b.score), c, t, max(4., l[2] * sc), 0., np.sort((p - c) @ u))


def votes(F, d, many=12, n=None):
    """[(frame, score, places along the study's strip, the fret our eye sees at each)] from the frames where the neck lies most open"""
    n = n or net(); C, W, L = d["cut"], d["W"], d["cut"]["L"]; k = min(len(F), len(d["likeness"])); q = d["likeness"][:k]; ok = np.flatnonzero(q >= np.median(q) - .03); hide = d["cover"][:k].mean(1); out = []; h, w = F.shape[1:3]; x = np.linspace(.03, .97, 40) * L; j = x.astype(int)
    I = [int(part[np.argmin(hide[part])]) for part in np.array_split(ok, min(many, len(ok)))]
    for i, b in zip(I, bn.looks(n, [F[i] for i in I])):
        y = np.full(len(x), W / 2.)
        if b is None: continue
        for top, bot in reversed(C["bent"]): y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
        p = np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"] @ np.stack([x, y, np.ones_like(x)]); p = (p[:2] / p[2]).T; inn = (p[:, 0] > 0) & (p[:, 0] < w) & (p[:, 1] > 0) & (p[:, 1] < h)
        if inn.sum() < 8: continue
        f = b.fret(p[inn]); good = (f[:, 0] > -.5) & (f[:, 0] < 22) & (np.abs(f[:, 1] - .5) < .75)
        if good.sum() >= 5: out.append((i, b.score, x[inn][good], f[good, 0]))
    return out
