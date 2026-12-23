"""Ideas for strums that were tried and did not earn their place (exp_strum_fit.py, exp_strum_cv.py measure them): describing every candidate for a learned
judge, the same chord struck elsewhere, shapes a hand can hold. What ships is video_tabs/strum.py."""
import numpy as np
from scipy.ndimage import maximum_filter1d, gaussian_filter1d
from video_tabs import judge; from video_tabs.notes import OPEN, DATA; from video_tabs.strum import *; from video_tabs.strum import SIDE, lo


def events(O, a=.3, near=5):
    """strikes: frames where the summed evidence over all pitches peaks, and what every pitch had around then [E, notes]"""
    e = gaussian_filter1d(np.clip(O - .1, 0, None).sum(1), 1.); M = maximum_filter1d(e, 2 * near + 1); t = np.flatnonzero((e >= M) & (e >= a)); return t, maximum_filter1d(O, 2 * SIDE + 1, axis=0)[t]


def again(O, T, K, far=6., need=.6):
    """the same chord struck elsewhere: how much this pitch had there (weighed by likeness and nearness), and how much there is to go by"""
    t, V = events(O)
    if len(t) < 2: return np.zeros(len(T)), np.zeros(len(T))
    U = V / (np.linalg.norm(V, axis=1, keepdims=True) + 1e-6); G = U @ U.T; W = np.clip((G - need) / (1 - need), 0, 1) ** 2 * np.exp(-np.abs(t[:, None] - t[None]) / FPS / far); W *= (V > .35).sum(1)[None] >= 2; np.fill_diagonal(W, 0); S = W.sum(1); Z = W @ V / (S[:, None] + 1e-6)
    j = np.abs(t[None] - T[:, None]).argmin(1); return Z[j, K], np.minimum(S[j], 3.)


def fits(m, ms, span=4):
    """could one hand hold pitch m with the pitches ms, each on its own string (open strings are free)?"""
    P = [[(s, x - OPEN[s]) for s in range(6) if 0 <= x - OPEN[s] <= 22] for x in [m, *ms]]
    if any(not q for q in P): return False
    P.sort(key=len)
    def go(i, used, a, b):
        if i == len(P): return True
        for s, f in P[i]:
            if used >> s & 1: continue
            x, y = (min(a, f), max(b, f)) if f else (a, b)
            if y - x <= span and go(i + 1, used | 1 << s, x, y): return True
        return False
    return go(0, 0, 99, -1)


NAMES = ["on0", "on1", "on2", "on3", "on4", "s", "min2", "ac0", "ac1", "ac2", "ac3", "ac4", "bef", "jump", "str", "pick", "picks", "sure", "soft", "rank", "top", "d-12", "d-19", "d-24", "d-28", "d-7", "d12", "d-1", "d1", "pool", "poolw", "fits", "level", "pitch", "low", "gap", "len"]


def describe(p, T, K, s, O, N, P, A):
    """[n, features]"""
    n = len(T); L = len(O); r = 3; D = maximum_filter1d(P, 2 * r + 1, axis=1); on = D[:, T, K]; F = maximum_filter1d(A, 8, axis=1, origin=-4); ac = F[:, T, K]; bef = before(N, T, K); naft = maximum_filter1d(N, 8, axis=0, origin=-4)[T, K]
    near = maximum_filter1d(O, 2 * SIDE + 1, axis=0); pad = np.pad(near, ((0, 0), (36, 36))); d = lambda q: pad[T, K + 36 + q]
    if "pick" in p:
        S, G = np.asarray(p["string"], "float32"), np.asarray(p["pick"], "float32"); G = G[:L]; pk = maximum_filter1d(G, 2 * SIDE + 1, axis=0); st = np.zeros(n); pq = np.zeros(n); SF = maximum_filter1d(S[:L], 6, axis=0, origin=-3)
        for x in range(6):
            f = K + LOW - OPEN[x]; ok = (f >= 0) & (f <= 22); v = np.where(ok, SF[T, x, np.clip(f, 0, 22) + 1], 0); b = v > st; st = np.where(b, v, st); pq = np.where(b, pk[T, x], pq)
        picks = pk[T].sum(1)
    else: st = pq = picks = np.zeros(n)
    u = np.clip((s - .35) / .3, 0, 1); C = np.zeros((n, 6)); last = {}
    for i in range(n):
        q = np.flatnonzero((np.abs(T - T[i]) <= SIDE) & (K != K[i])); b = {}
        for j in q: b[K[j]] = max(b.get(K[j], 0), s[j])
        v = np.array(list(b.values())); ks = np.array(list(b)); w = np.clip((v - .35) / .3, 0, 1) if len(v) else v; sure = [k for k, x in b.items() if x > .5]
        C[i] = (w.sum(), v.sum(), (v > s[i]).sum(), v.max(initial=0), fits(K[i] + LOW, [k + LOW for k in sorted(sure, key=lambda k: -b[k])[:5]]) if sure else 1, K[i] - min(sure, default=K[i]))
    g = np.full(n, 3.); o = np.argsort(T, kind="stable")
    for i in o:
        k = K[i]
        if k in last: g[i] = min(3., (T[i] - last[k]) / FPS)
        if s[i] > .4: last[k] = T[i]
    z, zw = again(O, T, K); lev = np.percentile(s[s > .25], 75) if (s > .25).sum() > 3 else .6
    ln = np.zeros(n)
    for i in range(n): a = N[T[i]:T[i] + 60, K[i]] > .28; ln[i] = (len(a) if a.all() else a.argmin()) / 60
    X = [*lo(on), s, lo(np.sort(on, 0)[1]), *lo(ac), bef, naft - bef, st, pq, picks, C[:, 0], C[:, 1], C[:, 2], C[:, 3], *(d(-h) - s for h in (12, 19, 24, 28, 7)), d(12) - s, d(-1) - s, d(1) - s, z - s, zw, C[:, 4], np.full(n, lev), K / 24 - 1, C[:, 5] / 12, np.log(g + .05), ln]
    return np.stack([np.asarray(x, "float32") for x in X], 1)


_shapes = {}


def shapes(path=None):
    """[shapes, notes] which pitches each placed hand shape sounds, and the log of how common it is"""
    path = str(path or DATA.parent / "models/shapes.npz")
    if path not in _shapes:
        z = np.load(path); F = z["frets"].astype(int); M = np.zeros((len(F), NOTES), "float32")
        for x in range(6): q = F[:, x] >= 0; k = F[q, x] + OPEN[x] - LOW; i = np.flatnonzero(q); M[i[(k >= 0) & (k < NOTES)], k[(k >= 0) & (k < NOTES)]] = 1
        _shapes[path] = M, np.log(z["weight"])
    return _shapes[path]


def groups(T, s, w=SIDE):
    """which strike each candidate belongs to: the strongest one gathers all within w frames"""
    g = np.full(len(T), -1); k = 0
    for i in np.argsort(-s):
        if g[i] < 0: g[(np.abs(T - T[i]) <= w) & (g < 0)] = k; k += 1
    return g


def voicing(T, K, q, trust=.6, free=.05, none=.02, path=None):
    """chances q of candidates taken one by one -> chances once each strike must be something a hand can hold, likelier the commoner it is"""
    if not len(T): return q
    M, lw = shapes(path); g = groups(T, q); n = g.max() + 1; q = np.clip(q, .003, .997); L = np.full((n, NOTES), np.log(none / (1 - none)), "float32"); B = np.zeros((n, NOTES), "float32")
    for i in np.argsort(q): L[g[i], K[i]] = np.log(q[i] / (1 - q[i])); B[g[i], K[i]] = q[i]
    c = np.zeros(n); np.add.at(c, g, 1); Z = M @ L.T + trust * lw[:, None]; top = np.maximum(Z.max(0), 0); Z = np.exp(Z - top); Zs = Z.sum(0); P = Z.T @ M
    f = free * np.exp((np.log1p(np.exp(np.where(B > 0, L, -99))) - np.where(B > 0, np.log(2), 0)).sum(1) - top) * np.exp(trust * np.log(1e-4)) ; o = (P + f[:, None] * B) / (Zs + f)[:, None]; return o[g, K]


def company(T, K, q, far=6., need=.5, trust=1., none=.02):
    """second look, from the first one's chances q: [n, 6] own log odds; what the other notes of the strike say about this one through the shapes
    hands make (own evidence left out); how many others there are; the best of them; how likely this pitch was in like strikes elsewhere, and how many there were"""
    n = len(T)
    if not n: return np.zeros((0, 6), "float32")
    M, lw = shapes(); q = np.clip(q, .003, .997); own = np.log(q / (1 - q)); g = groups(T, q); e = g.max() + 1; L = np.full((e, NOTES), np.log(none / (1 - none)), "float32"); Q = np.zeros((e, NOTES), "float32"); at = np.zeros(e)
    for i in np.argsort(q): L[g[i], K[i]] = own[i]; Q[g[i], K[i]] = q[i]; at[g[i]] = T[i]
    Z = M @ L.T + trust * lw[:, None]; Z = np.exp(Z - Z.max(0)); P = np.clip(Z.T @ M / Z.sum(0)[:, None], 1e-6, 1 - 1e-6); shape = np.log(P / (1 - P)) - L
    U = Q / (np.linalg.norm(Q, axis=1, keepdims=True) + 1e-6); G = U @ U.T; W = np.clip((G - need) / (1 - need), 0, 1) ** 2 * np.exp(-np.abs(at[:, None] - at[None]) / FPS / far); np.fill_diagonal(W, 0); S = W.sum(1); R = (W @ Q) / (S[:, None] + 1e-6)
    o = Q[g].copy(); o[np.arange(n), K] = 0; return np.stack([own, np.clip(shape[g, K], -6, 6), o.sum(1), o.max(1), R[g, K] * np.minimum(S[g], 2) / 2, np.minimum(S[g], 3)], 1).astype("float32")
