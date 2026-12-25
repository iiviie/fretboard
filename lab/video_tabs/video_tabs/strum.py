"""Which of the candidates to write, looking at what starts together. The listeners do not agree to the frame on when a strike was, so each may be
two frames off before their evidence is weighed; and in a strum the faint notes are believed a little sooner."""
import numpy as np
from functools import reduce
from . import judge
LOW, FPS, NOTES = judge.LOW, judge.FPS, judge.NOTES
W5 = (.1, .1, .2, .4, .2)  # hear.MIX5
SIDE = 4  # frames either side that count as "together" (46 ms)
lo = lambda x: np.log((np.asarray(x, "float32") + .02) / (1.02 - np.asarray(x, "float32")))


def most(X, a, b):
    """the greatest from a frames before to b frames after every frame of [..., T, notes], mirrored at the ends: scipy's maximum_filter1d, whose import takes longer than all the rules"""
    if not X.shape[-2]: return X
    Y = np.pad(X, [(0, 0)] * (X.ndim - 2) + [(a, b), (0, 0)], mode="symmetric"); return reduce(np.maximum, [Y[..., i:i + X.shape[-2], :] for i in range(a + b + 1)])


def smooth(X, s=.6):
    """scipy's gaussian_filter1d(X, s, axis=0), to the bit, sum for sum"""
    if not len(X): return X
    r = int(4 * s + .5); w = np.exp(-.5 / (s * s) * np.arange(-r, r + 1) ** 2); w = w / w.sum(); Y = np.pad(X.astype(float), ((r, r), (0, 0)), mode="symmetric"); T = len(X); o = Y[r:r + T] * w[r]
    for i in range(r): o += (Y[i:i + T] + Y[2 * r - i:2 * r - i + T]) * w[i]
    return o.astype(X.dtype)


def listeners(p):
    """onsets and activity of the five, each [5, T, notes], on hear.py's scales"""
    f = lambda k: np.asarray(p[k], "float32")
    return np.stack([np.maximum(f("onset"), f("soft")), f("d_on"), f("bo"), np.minimum(1, 1.6 * f("go")), np.minimum(1, 1.3 * f("t_on"))]), np.stack([f("note"), f("d_n"), f("bn"), f("gn"), f("t_n")])


def mix(X, w=W5, r=0):
    """weighed sum; r: how many frames apart the listeners may put the same strike"""
    return np.tensordot(np.asarray(w, "float32"), most(X, r, r) if r else X, 1)


def candidates(p, w=W5, r=0, floor=.12, rings=.2, gap=.06):
    """[t, m] and their evidence s; the smoothed onset map and the activity"""
    P, A = listeners(p); O = smooth(mix(P, w, r)); N = mix(A, w); M = most(O, int(gap * FPS), int(gap * FPS)); T, K = np.nonzero((O >= floor) & (O >= M))
    F = most(N, 0, 6); q = F[T, K] >= rings; T, K = T[q], K[q]; return T, K, O[T, K], O, N, P, A


def before(N, T, K, n=6):
    """the least it sounded in the last n frames: 1 = it never stopped"""
    Q = np.pad(N, ((n, 0), (0, 0)), constant_values=1.); return np.min([Q[T + i, K] for i in range(n)], 0)


def crowd(T, K, s, w=SIDE, a=.3, b=.2):
    """how many other pitches surely start with each candidate: the best evidence of each within w frames, a counts as none, a + b as one"""
    u = np.clip((np.asarray(s) - a) / b, 0, 1); o = np.zeros(len(T))
    for i in range(len(T)): q = (np.abs(T - T[i]) <= w) & (K != K[i]) & (u > 0); z = np.zeros(NOTES); np.maximum.at(z, K[q], u[q]); o[i] = z.sum()
    return o


def rule(p, bar=.5, held=.15, drop=.1, start=3., full=5., r=2, w=W5, a=.3, b=.2, free=0.):
    """What hear.weigh and hear.settle give, for five listeners. A note needs evidence of `bar`, and `held` more when its pitch never stopped sounding.
    r: listeners may put one strike that many frames apart (this is most of the gain). In a strum, from `start` other sure notes on and fully from `full`,
    the bar is `drop` lower. free: ringing pitches owe less in a strum (0: they do not; strums often leave some strings alone).
    -> candidates (belief: 0.5 = the bar), activity, beliefs, which to keep, info"""
    T, K, s, O, N, P, A = candidates(p, w, r); u = np.clip((crowd(T, K, s, a=a, b=b) - start) / max(full - start, 1e-3), 0, 1); h = held * (before(N, T, K) > .5) * (1 - free * u); z = 1 / (1 + np.exp(-1.4 * (lo(np.clip(s - h, .001, 1)) - lo(bar - drop * u))))
    return [dict(t=t / FPS, f=int(t), midi=int(m) + LOW, conf=float(x), belief=float(q)) for t, m, x, q in zip(T, K, s, z)], N, z, judge.select(list(zip(T, K)), z, .5, .06), dict(bar=bar)
