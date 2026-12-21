"""Fret law on the cleaned neck, and the hand's place on it."""
import cv2, numpy as np
R = 2 ** (-1 / 12)
N = np.arange(0, 23)


def profile(strip, lean=False):
    """Crossbar strength per column, whatever way each bar leans, from the middle of the neck.
    lean=True adds the lean itself as a line over x: seen at an angle, wires slant, and more so at one end."""
    g = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY).astype("float32") if strip.ndim == 3 else strip.astype("float32")
    H, L = g.shape; best = np.zeros(L); at = np.zeros(L)
    lo, hi = int(H * .22), int(H * .78)
    for sh in np.linspace(-.9, .9, 19):
        A = np.float32([[1, sh, -sh * H / 2], [0, 1, 0]])
        s = cv2.warpAffine(g, A, (L, H), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)[lo:hi]
        rd = np.abs(2 * s - np.roll(s, 3, 1) - np.roll(s, -3, 1)); sg = 2 * s - np.roll(s, 3, 1) - np.roll(s, -3, 1)
        # a wire is lighter (or darker) than its surroundings all the way across
        v = np.maximum(np.percentile(sg, 25, axis=0), np.percentile(-sg, 25, axis=0))
        v = v / (4 + 1.2 * cv2.blur(rd, (41, 1)).mean(0)); at = np.where(v > best, sh, at); best = np.maximum(best, v)
    seen = np.percentile(g[lo:hi], 10, axis=0) > 0                       # the straightened strip runs past the picture
    seen = cv2.erode(seen[None].astype("uint8"), np.ones((1, 13)))[0] > 0
    pr = np.where(seen, np.clip(best, 0, 1.0), np.nan)
    if not lean: return pr
    w = np.where(seen, np.clip(best, 0, 1), 0) ** 2; w[w < .06] = 0; x = np.arange(L); keep = w > 0
    for _ in range(6):                                                   # robust line: most strong bars are frets
        if keep.sum() < 8: return pr, (0.0, 0.0)
        a, b = np.polyfit(x[keep], at[keep], 1, w=np.sqrt(w[keep])); r = np.abs(at - (a * x + b)); keep = (w > 0) & (r < max(.12, np.median(r[keep]) * 2))
    return pr, (float(a), float(b))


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
    L = len(prof); bad = np.isnan(prof)
    f = cv2.GaussianBlur(np.where(bad, 0, prof)[None].astype("float32"), (0, 0), 1.3)[0]
    f = np.append(np.where(bad, 0, f - .13), 0.0)                        # a wire that should show and doesn't counts against
    X12 = np.arange(0, L, 3); out = []
    for c in np.linspace(-.8, 1.5, 20):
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


def shifted(p, k):
    """The same wires with every number moved by k (exact: a shift only re-parametrises the projective law)."""
    x0, x12, x24 = law(p, k), law(p, 12 + k), law(p, 24 + k)
    if abs(x12 - x0) < 1: return None
    q = (x24 - x0) / (x12 - x0) / 1.5; d = .75 * q - .5
    if abs(d) < 1e-3: return None
    c = (1 - q) / d
    return (float(x0), float(x12), float(c)) if -.93 < c < 6 else None


DOTS = {3, 5, 7, 9, 12, 15, 17, 19, 21}


def dots(strip):
    """Round spots, light or dark: both curvatures large and of one sign, which wires, strings and edges don't have."""
    g = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY).astype("float32") if strip.ndim == 3 else strip.astype("float32")
    H = g.shape[0]; best = np.zeros_like(g)
    for s in (H * .028, H * .042, H * .06):
        b = cv2.GaussianBlur(g, (0, 0), s)
        xx, yy, xy = cv2.Sobel(b, cv2.CV_32F, 2, 0), cv2.Sobel(b, cv2.CV_32F, 0, 2), cv2.Sobel(b, cv2.CV_32F, 1, 1)
        m = (xx + yy) / 2; r = np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2)
        best = np.maximum(best, np.maximum(np.abs(m) - r, 0) * s ** 2)
    loc = cv2.blur(np.abs(g - cv2.blur(g, (15, 15))), (61, 15)) + 4
    return best / loc


def barcode(blob, p):
    """How much better the marked frets (3 5 7 9 12 ...) are dotted than the others."""
    H, L = blob.shape; a, b = int(H * .24), int(H * .8); z = {}
    x = law(p, np.arange(0, 22))
    for n in range(1, 22):
        u, v = sorted((x[n - 1], x[n])); w = v - u
        if w < 7 or u < 0 or v >= L: continue
        cell = blob[a:b, int(u + .12 * w):int(np.ceil(v - .12 * w)) + 1]
        if cell.size: z[n] = float(cell.max())
    on = [v for n, v in z.items() if n in DOTS]; off = [v for n, v in z.items() if n not in DOTS]
    if len(on) < 2 or len(off) < 3: return 0.0
    med = np.median(list(z.values())) + 1e-6; f = lambda v: np.minimum(np.array(v) / med, 4)
    return float((f(on).mean() - f(off).mean()) / (np.std(f(list(z.values()))) + .35) * np.sqrt(min(len(on), len(off)) / 4))


def laws(strip, top=8, reach=9):
    """Candidate numberings: [(wires, dots, params)]."""
    pr = profile(strip); L = len(pr); bad = np.isnan(pr); f = cv2.GaussianBlur(np.where(bad, 0, pr)[None].astype("float32"), (0, 0), 1.3)[0]
    f = np.where(bad, 0, f - .13); B = dots(strip); out = []
    def wires(p):
        x = law(p, N[:21]); on = (x >= 0) & (x < L)
        if on.sum() < 5 or np.abs(np.diff(x)).min() < 2.5: return -9
        g = lambda v: np.interp(v, np.arange(L), f, 0, 0)
        return float((g(x).sum() - g(law(p, N[:20] + .5)).sum()) / np.sqrt(max(9, on.sum())))
    for sc, p in fit(pr)[:top]:
        for k in range(-reach, reach + 1):
            q = shifted(p, k)
            if q is None: continue
            w = wires(q)
            if w > .3 and not any(abs(law(q, 3) - law(o[2], 3)) + abs(law(q, 12) - law(o[2], 12)) < 6 for o in out): out.append((w, barcode(B, q), q))
    return sorted(out, key=lambda o: -(o[0] + .6 * o[1]))
