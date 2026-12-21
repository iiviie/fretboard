"""Fret law on the cleaned neck, and the hand's place on it."""
import cv2, numpy as np
R = 2 ** (-1 / 12)
N = np.arange(0, 23)


def profile(strip):
    """Crossbar strength per column, whatever way each bar leans, from the middle of the neck."""
    g = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY).astype("float32") if strip.ndim == 3 else strip.astype("float32")
    H, L = g.shape; best = np.zeros(L)
    lo, hi = int(H * .22), int(H * .78)
    for sh in np.linspace(-.9, .9, 19):
        A = np.float32([[1, sh, -sh * H / 2], [0, 1, 0]])
        s = cv2.warpAffine(g, A, (L, H), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)[lo:hi]
        rd = np.abs(2 * s - np.roll(s, 3, 1) - np.roll(s, -3, 1)); sg = 2 * s - np.roll(s, 3, 1) - np.roll(s, -3, 1)
        # a wire is lighter (or darker) than its surroundings all the way across
        v = np.maximum(np.percentile(sg, 25, axis=0), np.percentile(-sg, 25, axis=0))
        best = np.maximum(best, v / (4 + 1.2 * cv2.blur(rd, (41, 1)).mean(0)))
    return np.clip(best, 0, 1.0)


def law(p, n):
    """x of fret n: p = (x of fret 0, x of fret 12, perspective)."""
    x0, x12, c = p; s = 1 - R ** np.asarray(n, float)        # 0 at the nut, .5 at the 12th, 1 at the bridge
    # projective map with s=0 -> x0, s=.5 -> x12
    return x0 + (x12 - x0) * s * (1 + c * .5) / (.5 * (1 + c * s))


def inverse(p, x):
    x0, x12, c = p; z = (np.asarray(x, float) - x0) / (x12 - x0) * .5 / (1 + c * .5)
    s = np.clip(z / np.where(np.abs(1 - c * z) < 1e-6, 1e-6, 1 - c * z), -1, .95)
    return -12 * np.log2(1 - s)


def fit(prof, keep=40, minlen=.25):
    """Best fret laws: wires where the law says, none halfway between. Returns [(score, params)], best first."""
    L = len(prof); f = np.maximum(cv2.GaussianBlur(prof[None].astype("float32"), (0, 0), 1.3)[0], 0); f = np.append(f, 0.0)
    X12 = np.arange(0, L, 3); out = []
    for c in np.linspace(-.85, 2.5, 24):
        x0, x12 = np.meshgrid(np.arange(-L * .6, L * 1.6, 3), X12, indexing="ij")
        x0, x12 = x0.ravel(), x12.ravel(); d = np.abs(x12 - x0); ok = (d > minlen * L * .5) & (d < 1.4 * L); x0, x12 = x0[ok], x12[ok]
        s = lambda n: x0[:, None] + (x12 - x0)[:, None] * (1 - R ** n) * (1 + c * .5) / (.5 * (1 + c * (1 - R ** n)))
        g = lambda x: f[np.where((x >= 0) & (x < L), x, L).astype(int)]
        xn, xm = s(N[:21].astype(float)), s(N[:20] + .5)
        inside = ((xn >= 0) & (xn < L)); gap = np.abs(np.diff(xn, axis=1)).min(1)
        sc = (g(xn).sum(1) - g(xm).sum(1)) / np.sqrt(np.maximum(inside.sum(1), 9)) * (gap > 3.5)
        for i in np.argsort(-sc)[:keep]: out.append((float(sc[i]), (float(x0[i]), float(x12[i]), float(c))))
    out.sort(reverse=True); res = []
    from scipy.optimize import minimize
    for sc, p in out:
        if any(abs(law(p, 5) - law(q, 5)) + abs(law(p, 12) - law(q, 12)) < 8 for _, q in res): continue
        fun = lambda z: -(np.interp(law(z, N[:21]), np.arange(L), f[:L], 0, 0).sum() - np.interp(law(z, N[:20] + .5), np.arange(L), f[:L], 0, 0).sum()) / np.sqrt(max(9, ((law(z, N[:21]) >= 0) & (law(z, N[:21]) < L)).sum()))
        r = minimize(fun, p, method="Nelder-Mead", options=dict(maxiter=250, initial_simplex=[p, (p[0] + 4, p[1], p[2]), (p[0], p[1] + 4, p[2]), (p[0], p[1], p[2] + .08)]))
        res.append((-float(r.fun), tuple(r.x)))
        if len(res) >= 14: break
    return sorted(res, reverse=True)
