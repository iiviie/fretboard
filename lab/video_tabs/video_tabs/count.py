"""Which fret is which, from a sharp picture of the neck (sharp.py): find the ladder of wires, look into every cell for a dot or a pair, and count.

The ladder alone cannot say where counting starts (a shift of all numbers only re-parametrises the law), the marks can: single dots
at 3 5 7 9 15 17 19 21, a pair at 12 and 24, so gaps of 2 2 2 3 3 2 2 2. Every start is scored by how well it explains all the cells seen."""
import cv2, numpy as np
from . import frets
CW, CH = 40, 144; MARK = {3: 1, 5: 1, 7: 1, 9: 1, 12: 2, 15: 1, 17: 1, 19: 1, 21: 1, 24: 2}; TYPE = np.array([MARK.get(n, 0) for n in range(40)])


def bars(s):
    """(where the wires are, how clear each is, slant): in a sharp picture a wire shows both its edges, so what lies closer than wires ever do is one"""
    pr, lean = frets.profile(s, True); bad = np.isnan(pr); g = cv2.GaussianBlur(np.where(bad, 0, pr)[None].astype("float32"), (0, 0), 2.6)[0]; i = np.flatnonzero((g >= np.roll(g, 1)) & (g > np.roll(g, -1)) & (g > .09)); keep = []
    for j in i[np.argsort(-g[i])]:
        if all(abs(j - k) > 7 for k in keep): keep.append(int(j))
    keep = np.array(sorted(keep), int); return keep, g[keep], lean, bad


def ladder(pic, top=6):
    """[(how well the wires fit, law on the 1000-wide strip)]: ladders that differ by more than where counting starts"""
    s = cv2.resize(pic, (1000, 96), interpolation=cv2.INTER_AREA); pk, w, lean, bad = bars(s); ed = frets.edges(s, lean); L = len(bad); out = []
    if len(pk) < 6: return [], lean, ed
    strong = np.median(np.sort(w)[-16:]); w = np.minimum(w, 1.3 * strong) / strong; raw = np.zeros(L); xx = np.arange(L)
    for x, v in zip(pk, w): raw = np.maximum(raw, v * np.exp(-.5 * ((xx - x) / 2.) ** 2))
    pr = np.where(bad, np.nan, raw); strong = 1.
    def worth(p, first=-12, last=36):
        n = np.arange(first, last); x = law(p, n); on = (x > 2) & (x < L - 3) & (np.abs(np.gradient(x)) > 4); m = law(p, n[:-1] + .5); mo = on[:-1] & on[1:]
        if on.sum() < 6: return -9., 0
        at = lambda q: np.max([np.interp(q + o, np.arange(L), raw) for o in (-1, 0, 1)], 0); a, b = np.minimum(at(x[on]) / strong, 1), np.minimum(np.interp(m[mo], np.arange(L), raw) / strong, 1)
        # the longest run of rungs that are there: beyond the neck's end there are none, and that is no fault of the ladder
        g = np.where(np.minimum(at(x) / strong, 1) > .25, 1., -1.2) * on; best = run = 0.; lo = hi = s0 = 0
        for i, v in enumerate(g):
            if run <= 0: run = 0.; s0 = i
            run += v
            if run > best: best, lo, hi = run, s0, i
        inside = (pk > min(x[lo], x[hi]) - 3) & (pk < max(x[lo], x[hi]) + 3); near = np.abs(pk[inside, None] - x[None]).min(1) if inside.any() else np.zeros(1); expl = float((w[inside] * np.clip(1.6 - near / 2.5, 0, 1)).sum() / max(w[inside].sum(), 1e-6))
        k = [i for i in range(lo, hi + 1)]; mids = np.minimum(np.interp(law(p, n[k[:-1]] + .5), np.arange(L), raw) / strong, 1).mean() if len(k) > 1 else 1
        return (best / 14) ** .5 * expl - mids, (int(n[lo]), int(n[hi]))
    from scipy.optimize import minimize
    for sc, p in frets.fit(pr)[:14]:
        r = minimize(lambda z: -worth(z)[0], p, method="Nelder-Mead", options=dict(maxiter=160, initial_simplex=[p, (p[0] + 5, p[1], p[2]), (p[0], p[1] + 5, p[2]), (p[0], p[1], p[2] + .1)])); q = tuple(float(v) for v in r.x); v, run = worth(q)
        if v > .2 and run and run[1] - run[0] >= 6:
            f = lambda z: frets.inverse(z, np.linspace(*law(q, [run[0], run[1]]), 7))
            if not any(np.ptp(f(q) - f(o[1])) < .5 and abs(np.median(f(q) - f(o[1])) - round(np.median(f(q) - f(o[1])))) < .3 for o in out): out.append((v, q, run))
    return sorted(out, key=lambda o: -o[0])[:top], lean, ed


def law(p, n):
    """frets.law, also left of the nut and past the body: numbers may still be off by any whole count"""
    x0, x12, c = p; s = 1 - frets.R ** np.asarray(n, float); d = 1 + c * s; return np.where(d > .02, x0 + (x12 - x0) * s * (1 + c * .5) / (.5 * np.maximum(d, .02)), np.nan)


def cells(pic, p, run, lean, ed):
    """every cell of the ladder redrawn upright, CW x CH: (index of the wire that closes it, picture)"""
    H, L = pic.shape[:2]; kx, ky = L / 1000, H / 96; (ta, tb), (ba, bb) = ed; o = []
    for n in range(run[0] + 1, run[1] + 1):
        x = law(p, n - 1 + (np.arange(CW) + .5) / CW)
        if np.isnan(x).any() or x.min() < 0 or x.max() > 999: continue
        t, b = ta * x + tb, ba * x + bb; t, b = t - .4 * (b - t), b + .4 * (b - t); Y = t[None] + (b - t)[None] * ((np.arange(CH) + .5) / CH)[:, None]; X = x[None] + np.clip(lean[0] * x + lean[1], -1.25, 1.25)[None] * (Y - 48)
        o.append((n, cv2.remap(pic, (X * kx).astype("float32"), (Y * ky).astype("float32"), cv2.INTER_LINEAR), abs(x[-1] - x[0]) * kx, float(np.mean(b - t)) * ky))
    return o


def blobs(c, w, h):
    """[CH] how dot-like the best place in each row is, + light, - dark: a round spot of a dot's size, matched by shape, not by brightness"""
    g = cv2.cvtColor(c, cv2.COLOR_BGR2GRAY).astype("float32"); g = g - np.median(g[:, 6:-6], 1, keepdims=True) * .8; best = np.zeros((2, CH))
    for size in (.036, .05):                                              # a dot is 6-8 mm on a neck some 50 mm wide, and the picture is 1.8 necks tall: the edges found may be wrong
        ry = size * CH; rx = np.clip(size * h / w * CW, 2.5, CW * .36); y, x = np.mgrid[-int(2.2 * ry):int(2.2 * ry) + 1, -int(min(2 * rx, CW * .42)):int(min(2 * rx, CW * .42)) + 1]; r = np.sqrt((x / rx) ** 2 + (y / ry) ** 2); T = np.clip(1.25 - r, 0, .5) * 2; T = cv2.GaussianBlur(T.astype("float32"), (3, 3), 0)
        q = cv2.matchTemplate(g.astype("float32"), T, cv2.TM_CCOEFF_NORMED); f = cv2.matchTemplate(g.astype("float32"), np.ones_like(T), cv2.TM_CCORR) / T.size; sd = np.sqrt(np.maximum(cv2.matchTemplate((g ** 2).astype("float32"), np.ones_like(T), cv2.TM_CCORR) / T.size - f ** 2, 0)); q = q * np.clip(sd / 5, 0, 1)
        off = q.shape[1] // 2; k = max(1, int(CW * .1)); q = q[:, max(0, off - k):off + k + 1]; y0 = T.shape[0] // 2; best[0, y0:y0 + len(q)] = np.maximum(best[0, y0:y0 + len(q)], q.max(1)); best[1, y0:y0 + len(q)] = np.maximum(best[1, y0:y0 + len(q)], (-q).max(1))
    return best


LINES = [(a, b) for a in np.linspace(.26, .74, 13) for b in np.linspace(.26, .74, 13) if abs(a - b) < .25]


def start(C, lo=.35, hi=.72):
    """[(score, shift, [(n, dot, pair)])]: number = index + shift. Single dots stand on one line down the neck, pairs evenly on both sides of it, all of
    one colour; every cell seen speaks for or against a shift."""
    if len(C) < 5: return []
    B = np.stack([blobs(c, w, h) for _, c, w, h in C]); n = np.array([c[0] for c in C]); f = (n - n[0]) / max(1, n[-1] - n[0]); I = np.arange(len(n)); best = {}
    wide = np.stack([cv2.dilate(B[:, s].astype("float32"), np.ones((1, 9))) for s in (0, 1)])                       # a little off the line is fine
    for s in (0, 1):
        Z = wide[s]; g = lambda y: Z[I, np.clip((y * CH).astype(int), 0, CH - 1)]
        for y0, y1 in LINES:
            c = y0 + (y1 - y0) * f; one = g(c)
            for d in (.08, .11, .14, .17, .2):
                two = np.minimum(g(c - d), g(c + d)); top = np.sort(np.maximum(one, two))[-3]; k = np.clip(.68 / max(top, .3), 1, 1.6); A, P = (np.clip((v * k - lo) / (hi - lo), 0, 1) for v in (one, two))
                on1, on2, off = 2 * A - 1 - .5 * np.maximum(P - .5, 0), 1.7 * (2 * P - 1) - .7 * np.maximum(A - .4, 0), .5 - 1.5 * np.maximum(A, .8 * P)
                for q in range(max(-30, 0 - n[0]), 26 - n[-1]):
                    t = TYPE[n + q]; z = float(np.where(t == 1, on1, np.where(t == 2, on2, off)).sum() / len(n) ** .5)
                    if q not in best or z > best[q][0]: best[q] = (z, q, one, two)
    return [(z, q, [(int(i), float(u), float(v)) for i, u, v in zip(n, a, b)]) for z, q, a, b in sorted(best.values(), key=lambda o: -o[0])]


def read(pic):
    """[(score, law with the right numbers, details)], best first"""
    G, lean, ed = ladder(pic); out = []
    for v, p, run in G:
        for z, s, M in start(cells(pic, p, run, lean, ed))[:5]:
            q = frets.shifted(p, -s)                                      # wire i carries number i + s
            if q: out.append((z + 1.5 * v, q, dict(ladder=round(v, 2), marks=round(z, 2), shift=s, run=run, cells=[(n + s, round(a, 2), round(b, 2)) for n, a, b in M])))
    return sorted(out, key=lambda o: -o[0])
