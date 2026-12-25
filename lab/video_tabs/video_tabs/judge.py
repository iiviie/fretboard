"""Second pass: every candidate note is described with its surroundings, then judged.

The ear is asked for far too many notes (recall .9-.99, most of them wrong). What tells right from wrong is mostly not in the
instant itself: is it an overtone of a louder note, did the pitch simply ring on, does the phrase come back elsewhere
with this note in it, is the pitch used in this song at all.
"""
import numpy as np
from . import ear, bp
FPS, LOW, NOTES = ear.FPS, ear.LOW, ear.NOTES
OFF = (-24, -19, -12, -7, -5, -2, -1, 1, 2, 5, 7, 12, 19, 24)


def first(y, sr):
    """what the processor does for listen(): the spectra the small ears look at, and what basic-pitch hears"""
    y = np.asarray(y, "float32"); return ear.spectra(ear.level(ear.resample(y, sr, ear.SR))), bp.posteriors(np.clip(ear.level(y) * .8, -1, 1), sr)


def listen(y, sr, path, done=None):
    """what a small ear and basic-pitch hear, and the spectra. done: first(y, sr), if it was worked out meanwhile"""
    S, b = done or first(y, sr); p = ear.posteriors(y, sr, path, S)
    T = min(len(p["note"]), len(b["note"]), S.shape[1]); q = slice(LOW - 21, LOW - 21 + NOTES)
    return dict({k: v[:T] for k, v in p.items()}, bn=b["note"][:T, q], bo=b["onset"][:T, q], S=S[:, :T])


def candidates(p, floor=.2, gap=.06, rings=.2):
    """[(frame, pitch index)]: local peaks of the best of three onset maps, thinned within `gap` seconds"""
    O = np.maximum(np.maximum(p["onset"], p["soft"]), p["bo"]); N = np.maximum(p["note"], p["bn"]); g = int(round(gap * FPS)); out = []
    for m in range(O.shape[1]):
        o = O[:, m]; c = [t for t in np.flatnonzero(o >= floor) if o[t] >= o[max(0, t - 2):t + 3].max()]; pk = []
        for t in sorted(c, key=lambda t: -o[t]):
            if all(abs(t - u) >= g for u in pk): pk.append(int(t))
        out += [(t, m) for t in pk if 6 <= t < len(o) - 10 and N[t:t + 6, m].max() > rings]
    return sorted(out)


def echoes(O, C, half=1.2, k=4, away=.35):
    """For every candidate: how strongly the same pitch starts at the matching moment of the passages most like this one."""
    from scipy.ndimage import gaussian_filter1d
    h = int(half * FPS) // 4; X = gaussian_filter1d(np.minimum(O, 1.), 2.5, axis=0)
    T = len(X) // 4; Y = X[:T * 4].reshape(T, 4, -1).max(1); pad = np.pad(Y, ((h, h), (0, 0)))
    W = np.lib.stride_tricks.sliding_window_view(pad, 2 * h + 1, axis=0).reshape(T, -1); n = np.linalg.norm(W, axis=1) + 1e-6; W = W / n[:, None]
    G = W @ W.T; w = int(away * FPS) // 4; res = np.zeros((len(C), 5), "float32")
    M = gaussian_filter1d(O, 1.2, axis=0); M = M / max(M.max(), 1e-6)
    for i, (t, m) in enumerate(C):
        u = min(t // 4, T - 1); g = G[u].copy(); g[max(0, u - w):u + w + 1] = -1; s = []; v = []
        for _ in range(k):
            j = int(g.argmax()); 
            if g[j] < .3: break
            s.append(g[j]); c = j * 4 + t % 4; v.append(M[max(0, c - 4):c + 5, m].max(initial=0)); g[max(0, j - w):j + w + 1] = -1
        if s: s, v = np.array(s), np.array(v); z = s ** 4; res[i] = (s[0], (z * v).sum() / z.sum(), v[0], v.max(), (z * (v > .3)).sum() / z.sum())
    return res


def describe(p, C):
    N, A, L, BN, BO, S = p["note"], p["onset"], p["soft"], p["bn"], p["bo"], p["S"]; T = len(N); O = np.maximum(A, L)
    F = np.maximum(O, BO); strong = [(t, m) for t, m in C if .5 * O[t, m] + .5 * BO[t, m] > .45 or A[t, m] > .7]
    use = np.zeros(NOTES + 60); pc = np.zeros(12)
    for t, m in strong: use[m + 30] += 1; pc[(m + LOW) % 12] += 1
    ns = max(1, len(strong)); med = np.median([O[t, m] for t, m in strong]) if strong else 0; medb = np.median([BO[t, m] for t, m in strong]) if strong else 0
    st = np.array([t for t, _ in strong]) if strong else np.array([-999]); sm = np.array([m for _, m in strong]) if strong else np.array([0])
    E = echoes(F, C); X = []; pad = lambda Z: np.pad(Z, ((0, 0), (30, 30))); PO, PN, PB = pad(O), pad(N), pad(BN)
    last = {}
    for i, (t, m) in enumerate(C):
        a, b, c = max(0, t - 3), min(T, t + 4), max(0, t - 9); e = t + 1
        while e < T and (N[e, m] > .25 or BN[e, m] > .25) and e - t < 120: e += 1
        q = m + 30; near = slice(max(0, t - 4), t + 5); on = PO[near].max(0); nn = PN[t:t + 6].max(0); bb = PB[t:t + 6].max(0)
        f = [A[a:b, m].max(), L[a:b, m].max(), BO[a:b, m].max(), N[t:t + 5, m].max(), N[t:t + 9, m].mean(), BN[t:t + 5, m].max(), BN[t:t + 9, m].mean(), N[c:max(c + 1, t - 1), m].mean(), BN[c:max(c + 1, t - 1), m].mean(), N[c:t + 1, m].min(),
             (e - t) / FPS, m, p["slide"][a:b, m].max(), p["bend"][t:t + 8, m].max(), med, medb]
        f += [on[q + d] for d in OFF] + [nn[q + d] for d in OFF] + [bb[q + d] for d in (-12, 12, -1, 1, 19)]
        # sound around the note's first partials: how loud, and how much louder than just before
        for w in (0, 1):
            for h in (1, 2, 3, 4):
                k = int(round((12 + m + 12 * np.log2(h)) * ear.B + 1))
                if k + 2 >= S.shape[2]: f += [-2.5, 0]; continue
                z = S[w, :, k - 1:k + 2]; f += [z[t:t + 5].max(), z[t + 1:t + 6].max() - z[max(0, t - 6):max(1, t - 1)].mean()]
        f.append(S[1, t:t + 5].max()); f.append(np.maximum(0, S[1, min(T - 1, t + 2)] - S[1, max(0, t - 3)]).mean())
        d = st - t; same = np.abs(d) <= 4; other = same & (sm != m)
        f += [other.sum(), (sm[other] - m).max(initial=-60) if other.any() else 99, (sm[other] - m).min(initial=60) if other.any() else 99,
              ((np.abs(d) < FPS * 1.5) & ~same).sum(), np.min(np.where(d < -4, -d, 999)) / FPS, np.min(np.where(d > 4, d, 999)) / FPS, (t - last.get(m, -999)) / FPS,
              (use[q] - (F[t, m] > .5)) / ns, (pc[(m + LOW) % 12] - (F[t, m] > .5)) / ns]
        prev = np.flatnonzero(d < -4); f.append(m - sm[prev[-1]] if len(prev) else 0); nxt = np.flatnonzero(d > 4); f.append(m - sm[nxt[0]] if len(nxt) else 0)
        f.append(np.sum(on[30:-30] > on[q])); f += list(E[i]); X.append(f)
        if F[t, m] > .4: last[m] = t
    return np.array(X, "float32")


def label(C, ref, tol=.08, lag=0.):
    """Which candidates are notes of the reference (one to one, closest first)."""
    P = sorted((abs(t / FPS + lag - r["t"]), i, j) for i, (t, m) in enumerate(C) for j, r in enumerate(ref) if r["midi"] == m + LOW and abs(t / FPS + lag - r["t"]) <= tol)
    a, b = set(), set()
    for d, i, j in P:
        if i not in a and j not in b: a.add(i); b.add(j)
    y = np.zeros(len(C)); y[list(a)] = 1
    return y


def select(C, q, bar, gap=.07):
    """Best first; a weaker candidate on the same pitch within `gap` is the same note."""
    keep = []
    for i in np.argsort(-q):
        if q[i] < bar: break
        if all(C[i][1] != C[j][1] or abs(C[i][0] - C[j][0]) >= gap * FPS for j in keep): keep.append(int(i))
    return sorted(keep)
