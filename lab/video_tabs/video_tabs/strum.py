"""Notes struck together. Every candidate note is looked at with what else starts within a few hundredths of a second: how many strings go at
once, whether the same chord comes back elsewhere with this note in it, whether a hand could hold it with the others."""
import numpy as np
from scipy.ndimage import maximum_filter1d, gaussian_filter1d
from . import judge
from .notes import OPEN
LOW, FPS, NOTES = judge.LOW, judge.FPS, judge.NOTES
W5 = (.1, .1, .2, .4, .2)
lo = lambda x: np.log((np.asarray(x, "float32") + .02) / (1.02 - np.asarray(x, "float32")))


def listeners(p):
    """onsets and activity of the five, each [5, T, notes], on hear.py's scales"""
    f = lambda k: np.asarray(p[k], "float32")
    return np.stack([np.maximum(f("onset"), f("soft")), f("d_on"), f("bo"), np.minimum(1, 1.6 * f("go")), np.minimum(1, 1.3 * f("t_on"))]), np.stack([f("note"), f("d_n"), f("bn"), f("gn"), f("t_n")])


def mix(X, w=W5, r=0):
    """weighed sum; r: how many frames apart the listeners may put the same strike"""
    return np.tensordot(np.asarray(w, "float32"), maximum_filter1d(X, 2 * r + 1, axis=1) if r else X, 1)


def candidates(p, w=W5, r=0, floor=.12, rings=.2, gap=.06):
    """[t, m] and their evidence s; the smoothed onset map and the activity"""
    P, A = listeners(p); O = gaussian_filter1d(mix(P, w, r), .6, axis=0); N = mix(A, w); M = maximum_filter1d(O, 2 * int(gap * FPS) + 1, axis=0); T, K = np.nonzero((O >= floor) & (O >= M))
    F = maximum_filter1d(N, 7, axis=0, origin=-3); q = F[T, K] >= rings; T, K = T[q], K[q]; return T, K, O[T, K], O, N, P, A


def before(N, T, K, n=6):
    """the least it sounded in the last n frames: 1 = it never stopped"""
    Q = np.pad(N, ((n, 0), (0, 0)), constant_values=1.); return np.min([Q[T + i, K] for i in range(n)], 0)


SIDE = 4  # frames either side that count as "together" (46 ms)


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
    from .notes import DATA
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


_judges = {}


def chances(X, path=None):
    """[n] how likely each described candidate is a real note: the mean of a few small networks"""
    from .notes import DATA
    path = str(path or DATA.parent / "models/strum.npz")
    if path not in _judges: z = np.load(path); _judges[path] = [NAMES.index(n) for n in z["names"]], z["mu"], z["sd"], [[(z[f"w{j}_{i}"], z[f"b{j}_{i}"]) for i in range(int(z["layers"]))] for j in range(int(z["nets"]))], float(z["shift"]), int(z["r"])
    c, mu, sd, nets, shift, r = _judges[path]; X = (X[:, c] - mu) / sd; o = 0
    for L in nets:
        x = X
        for i, (w, b) in enumerate(L): x = x @ w + b; x = np.maximum(x, 0) if i < len(L) - 1 else x
        o = o + x[:, 0] / len(nets)
    return 1 / (1 + np.exp(-o - shift))


def crowd(T, K, s, w=SIDE, a=.35, b=.3):
    """how many other pitches surely start with each candidate: the best evidence of each within w frames, .35 counts as none and .65 as one"""
    u = np.clip((np.asarray(s) - a) / b, 0, 1); o = np.zeros(len(T))
    for i in range(len(T)): q = (np.abs(T - T[i]) <= w) & (K != K[i]) & (u > 0); z = np.zeros(NOTES); np.maximum.at(z, K[q], u[q]); o[i] = z.sum()
    return o


def rule(p, bar=.55, held=.15, drop=.2, start=2., full=3., r=2, w=W5, a=.35, b=.3, rel=0., free=1.):
    """A note needs evidence of `bar`, and `held` more when its pitch never stopped sounding. In a strum (from `start` other sure notes on, fully from `full`)
    the bar is `drop` lower and ringing costs nothing: a chord struck again strikes what still rings. r: listeners may be that many frames apart.
    -> candidates (belief: 0.5 = the bar), activity, beliefs, which to keep, info"""
    T, K, s, O, N, P, A = candidates(p, w, r); q = s[s > .25]; bar = min(bar, rel * np.percentile(q, 75)) if rel and len(q) else bar; u = np.clip((crowd(T, K, s, a=a, b=b) - start) / max(full - start, 1e-3), 0, 1); need = bar - drop * u; h = held * (before(N, T, K) > .5) * (1 - free * u); z = 1 / (1 + np.exp(-1.4 * (lo(np.clip(s - h, .001, 1)) - lo(need))))
    return [dict(t=t / FPS, f=int(t), midi=int(m) + LOW, conf=float(x), belief=float(q)) for t, m, x, q in zip(T, K, s, z)], N, z, judge.select(list(zip(T, K)), z, .5, .06), dict(bar=bar, strums=float(np.mean(u > .5)) if len(u) else 0.)


def decide(p, path=None):
    """what hear.weigh and hear.settle give, for the five listeners: candidates, activity, belief of each (0.5 = the bar), which to keep, info"""
    T, K, s, O, N, P, A = candidates(p, r=2); z = chances(describe(p, T, K, s, O, N, P, A), path) if len(T) else np.zeros(0); c = [dict(t=t / FPS, f=int(t), midi=int(m) + LOW, conf=float(x), belief=float(q)) for t, m, x, q in zip(T, K, s, z)]
    return c, N, z, judge.select(list(zip(T, K)), z, .5, .06), dict(bar=.5)
