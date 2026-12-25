"""Fret law on the cleaned neck, and the hand's place on it."""
import cv2, numpy as np
from . import quick
R = 2 ** (-1 / 12)
N = np.arange(0, 23)
SLANTS = np.linspace(-1.2, 1.2, 25)


def crossings(strip, sign=0, floor=0.):
    """(crossbar strength per column, whatever way each bar leans, from the middle of the neck, nan past the picture; how far it leans there). sign: as in profile; floor: what is weaker may come out weaker still"""
    g = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY).astype("float32") if strip.ndim == 3 else strip.astype("float32")
    H, L = g.shape; lo, hi = int(H * .22), int(H * .78)
    best, at = quick.slants(g, lo, hi, SLANTS, sign >= 0, sign <= 0, floor)     # a wire is lighter (or darker) than its surroundings all the way across
    seen = (g[lo:hi] <= 0).sum(0) <= np.ceil(np.float32(.1) * np.float32(hi - lo - 1))      # not black in more than a tenth of the rows: the straightened strip runs past the picture
    seen = cv2.erode(seen[None].astype("uint8"), np.ones((1, 13)))[0] > 0
    seen[:8] = seen[-8:] = False
    return np.where(seen, np.clip(best.astype(float), 0, 1.0), np.nan), at


@quick.once
def leaning(strip, sign):
    """(crossings, the line over x that most strong bars lean along)"""
    pr, at = crossings(strip, sign); w = np.nan_to_num(pr) ** 2; w[w < .06] = 0; x = np.arange(len(pr)); keep = w > 0
    for _ in range(6):                                                   # robust line: most strong bars are frets
        if keep.sum() < 8: return pr, (0.0, 0.0)
        a, b = np.polyfit(x[keep], at[keep], 1, w=np.sqrt(w[keep])); r = np.abs(at - (a * x + b)); keep = (w > 0) & (r < max(.12, np.median(r[keep]) * 2))
    return pr, (float(a), float(b))


def profile(strip, lean=False, sign=0):
    """Crossbar strength per column, whatever way each bar leans, from the middle of the neck.
    lean=True adds the lean itself as a line over x: seen at an angle, wires slant, and more so at one end.
    sign: 1 only light bars, -1 only dark ones (a wire next to its own shadow is two bars)."""
    pr, line = leaning(strip, sign); return (pr.copy(), line) if lean else pr.copy()


def law(p, n):
    """x of fret n: p = (x of fret 0, x of fret 12, perspective[, what to add to every number])."""
    x0, x12, c, *k = p; s = 1 - R ** (np.asarray(n, float) - (k[0] if k else 0))        # 0 at the nut, .5 at the 12th, 1 at the bridge
    # projective map with s=0 -> x0, s=.5 -> x12
    return x0 + (x12 - x0) * s * (1 + c * .5) / (.5 * (1 + c * s))


def inverse(p, x):
    x0, x12, c, *k = p; z = (np.asarray(x, float) - x0) / (x12 - x0) * .5 / (1 + c * .5)
    s = np.clip(z / np.where(np.abs(1 - c * z) < 1e-6, 1e-6, 1 - c * z), -1, .95)
    return -12 * np.log2(1 - s) + (k[0] if k else 0)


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
        sc = (g(xn).sum(1) - g(xm).sum(1)) / np.sqrt(np.maximum(inside.sum(1), 9)) * (gap > 2.2)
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


def laws(strip, top=8, reach=14, probe=None, free=None):
    """Candidate numberings: [(wires, dots, params)]."""
    pr, lean = profile(strip, True); ed = edges(strip, lean); L = len(pr); bad = np.isnan(pr); f = cv2.GaussianBlur(np.where(bad, 0, pr)[None].astype("float32"), (0, 0), 1.3)[0]
    f = np.where(bad, 0, f - .13); out = []
    raw = np.where(bad, 0, cv2.GaussianBlur(np.where(bad, 0, pr)[None].astype("float32"), (0, 0), 1.3)[0])
    top3 = lambda x: np.maximum(np.maximum(np.interp(x - 1, np.arange(L), raw, 0, 0), np.interp(x, np.arange(L), raw, 0, 0)), np.interp(x + 1, np.arange(L), raw, 0, 0))
    seen = ~bad; strong = np.percentile(raw[(raw > .15)], 50) if (raw > .15).any() else .3
    def wires(p, full=False):
        """Share of the wires this law predicts inside the picture that are there, over what sits halfway between."""
        x, m = law(p, N[:20]), law(p, N[:19] + .5); on = (x >= 0) & (x < L - 1); on[on] = seen[x[on].astype(int)]
        mo = (m >= 0) & (m < L - 1); mo[mo] = seen[m[mo].astype(int)]
        if on.sum() < 6 or np.abs(np.diff(x)).min() < 1.2: return -9.0
        hit = np.minimum(top3(x[on]) / strong, 1); mid = np.minimum(np.interp(m[mo], np.arange(L), raw) / strong, 1)
        P = max(0.0, hit.mean() - mid.mean())
        near = np.abs(PK[:, None] - law(p, np.arange(0, 25))[None]).min(1) if len(PK) else np.zeros(0)
        Rc = float((PW * np.clip(1.5 - near / 2.5, 0, 1)).sum() / PW.sum()) if len(PK) else 0.0
        return float(2 * P * Rc / (P + Rc + 1e-6)) * 2
    PK = np.flatnonzero((raw >= np.roll(raw, 1)) & (raw > np.roll(raw, -1)) & (raw > .18) & seen); PW = np.minimum(raw[PK], strong * 1.5)
    from scipy.optimize import minimize
    def polish(p):
        r = minimize(lambda z: -wires(z), p, method="Nelder-Mead", options=dict(maxiter=120, initial_simplex=[p, (p[0] + 5, p[1], p[2]), (p[0], p[1] + 5, p[2]), (p[0], p[1], p[2] + .1)]))
        return -float(r.fun), tuple(float(v) for v in r.x)
    if probe is not None: return [(round(wires(q), 2), round(read_dots(strip, q, lean, ed, pr, free), 2)) for q in probe]
    for sc, p in fit(pr)[:top]:
        for k in range(-reach, reach + 1):
            q = shifted(p, k)
            if q is None: continue
            w = wires(q)
            if w < .2: continue
            w, q = polish(q)
            if w > .3 and not any(abs(law(q, 3) - law(o[2], 3)) + abs(law(q, 12) - law(o[2], 12)) < 6 for o in out): out.append((w, read_dots(strip, q, lean, ed, pr, free), q))
    return sorted(out, key=lambda o: -(o[0] + .6 * o[1]))


# --- the flat fretboard: one equal cell per fret ------------------------------------------------------------------

def edges(strip, lean, raw=None):
    """Top and bottom of the neck across the strip, as lines over x: the rows where wires exist."""
    return sides(strip, *map(float, lean))


@quick.once
def sides(strip, *lean):
    g = cv2.cvtColor(strip, cv2.COLOR_BGR2GRAY).astype("float32"); H, L = g.shape
    pr = np.nan_to_num(profile(strip)); pk = np.flatnonzero((pr >= np.roll(pr, 1)) & (pr > np.roll(pr, -1)) & (pr > .22)); Y = np.arange(H, dtype="float32")
    if len(pk) < 6: return (0, H * .22), (0, H * .78)
    rows = []
    for x in pk:
        q = np.clip(lean[0] * x + lean[1], -1.25, 1.25); X = (x + q * (Y - H / 2)).astype("float32")
        at = lambda o: cv2.remap(g, (X + o)[:, None], Y[:, None], cv2.INTER_LINEAR)[:, 0]
        rows.append(np.abs(2 * at(0) - at(-3) - at(3)))
    rows = np.array(rows); T = []
    for part in (pk <= np.median(pk), pk > np.median(pk)):
        r = cv2.GaussianBlur(np.median(rows[part], 0)[:, None], (1, 0), 0, sigmaY=2.5)[:, 0] if part.sum() > 1 else rows[part].mean(0)
        hot = r > .38 * np.percentile(r, 92); best = (0, 0); a = None
        for y in range(H + 1):
            if y < H and hot[y]: a = y if a is None else a
            elif a is not None:
                if y - a > best[1] - best[0]: best = (a, y)
                a = None
        T.append((np.mean(pk[part]), *best))
    (xa, ta, ba), (xb, tb, bb) = T
    if min(ba - ta, bb - tb) < H * .2: return (0, H * .22), (0, H * .78)
    f = lambda u, v: ((v - u) / (xb - xa), u - (v - u) / (xb - xa) * xa)
    return f(ta, tb), f(ba, bb)


def snug(strip):
    """(slope, height at mid strip, thickness, slant of its wires) of the neck inside the strip, or None if its edges don't show."""
    pr, lean = profile(strip, True); (ta, tb), (ba, bb) = edges(strip, lean)
    if ta == 0 and ba == 0: return None
    p = np.nan_to_num(pr); pk = np.flatnonzero(p > .22); x = np.median(pk); L = strip.shape[1]; top, bot = ta * x + tb, ba * x + bb
    if bot - top < .15 * strip.shape[0]: return None
    s = (ta + ba) / 2; m = (top + bot) / 2 + s * (L / 2 - x)
    return float(s), float(m), float(bot - top), float(np.clip(lean[0] * x + lean[1], -1.25, 1.25))


def rows(strip):
    """Top and bottom row of the neck for every column, or None. Beyond the visible wires the thickness stops changing much."""
    pr, lean = profile(strip, True); (ta, tb), (ba, bb) = edges(strip, lean)
    if ta == 0 and ba == 0: return None
    pk = np.flatnonzero(np.nan_to_num(pr) > .22); x = np.arange(strip.shape[1], dtype=float); m = np.median(pk); q = np.percentile(pk, [5, 95]); w = q[1] - q[0]
    x = np.clip(x, q[0] - .15 * w, q[1] + .15 * w); top, bot = ta * x + tb, ba * x + bb; mid = bot[int(m)] - top[int(m)]
    if mid < .15 * strip.shape[0] or (bot - top).min() < .35 * mid: return None
    return top, bot


CELL, TALL = 20, 40


def flat(strip, p, lean, ed, first=0, last=22):
    """The neck redrawn with wires vertical and every fret CELL wide."""
    phi = np.arange(first * CELL, last * CELL) / CELL + .5 / CELL; x = law(p, phi); (ta, tb), (ba, bb) = ed
    y = (np.arange(TALL) + .5) / TALL; top, bot = ta * x + tb, ba * x + bb; H = strip.shape[0]
    Yy = top[None] + (bot - top)[None] * y[:, None]; q = np.clip(lean[0] * x + lean[1], -1.25, 1.25)
    Xx = x[None] + q[None] * (Yy - H / 2)
    return cv2.remap(strip, Xx.astype("float32"), Yy.astype("float32"), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)


def read_dots(strip, p, lean, ed, pr=None, free=None):
    """-1..1: do single dots sit on 3 5 7 9 15 17 19 21, a pair on 12, and none elsewhere?"""
    (ta, tb), (ba, bb) = ed; wide = ((ta - .14 * (ba - ta), tb - .14 * (bb - tb)), (ba + .14 * (ba - ta), bb + .14 * (bb - tb)))      # pairs sit near the edges
    g = cv2.cvtColor(flat(strip, p, lean, wide, 0, 22), cv2.COLOR_BGR2GRAY).astype("float32"); yy, xx = np.mgrid[:TALL, :CELL]
    x = law(p, np.arange(23)); L = strip.shape[1]; idx, V, sure = [], [], []; ys = np.linspace(.1, .9, 25)
    clear = np.nan_to_num(profile(strip) if pr is None else pr)              # a fret whose own wires are smeared can't show its dot either
    # a string is a row, a wire's shadow a column; a dot is neither, so take both away and look for what is left
    a, z = int(CELL * .2), int(np.ceil(CELL * .8)); xc = (np.arange(a, z) - CELL / 2 + .5) / (CELL * .15); yc = (np.arange(TALL)[None] - ys[:, None] * TALL) / (TALL * .085)
    B = np.exp(-.5 * (yc[:, :, None] ** 2 + xc[None, None] ** 2)); B = B - B.mean(2, keepdims=True); B = B - B.mean(1, keepdims=True); B /= np.linalg.norm(B, axis=(1, 2), keepdims=True)
    for n in range(1, 23):
        c = g[:, (n - 1) * CELL:n * CELL]; u, v = sorted((x[n - 1], x[n]))
        if u < 2 or v > L - 2 or v - u < 5 or (c < 1).mean() > .05: continue
        c = c[:, a:z]; c = c - np.median(c, 1, keepdims=True); c = c - np.median(c, 0, keepdims=True); c = np.clip(c, -40, 40)
        V.append(np.tensordot(B, c, 2)); idx.append(n)
        near = lambda q: float(np.nanmax(np.append(clear[max(0, int(q) - 4):int(q) + 5], 0))); sure.append(.1 + min(1, near(x[n - 1]) / .6) * min(1, near(x[n]) / .6))
        if free is not None: sure[-1] *= float(free[max(0, int(u)):int(v) + 1].mean())
    if len(idx) < 8: return 0.0
    V, idx, sure = np.array(V), np.array(idx), np.minimum(1, np.array(sure)); mark = np.isin(idx, list(DOTS)); best = -1.0
    if (mark & (idx != 12)).sum() < 2 or (~mark).sum() < 3: return 0.0
    V = V / (1.48 * np.median(np.abs(V[sure > .3] if (sure > .3).sum() > 3 else V)) + 1.5); f = (idx - idx[0]) / max(1, idx[-1] - idx[0]); m = np.arange(len(idx)); R = len(ys)
    for sign in (1, -1):                                                  # light dots or dark ones
        Z = np.maximum(0, sign * V); top = np.sort((Z.max(1) * (sure > .25)))[-3]; Z = np.minimum(Z / np.clip(top, 2.0, 6.0), 1)     # faint dots count too, if they are the clearest thing there
        far = np.abs(ys[:, None] - ys[None]) > .25; two = np.array([(np.minimum(q[:, None], q[None]) * far).max() for q in Z]) * sure; at = idx == 12
        pair = float(np.clip((two[at].max() if at.any() else 0) - two[~at].max(), -1, 1)) if two.max() > .25 else 0.0        # the 12th alone wears two
        for y0 in np.linspace(.2, .8, 13):                                 # single dots stand in one straight line down the neck
            for y1 in np.linspace(.2, .8, 13):
                r = np.clip(np.round((y0 + (y1 - y0) * f - ys[0]) / (ys[1] - ys[0])).astype(int), 1, R - 2); E = np.maximum(Z[m, r], np.maximum(Z[m, r - 1], Z[m, r + 1])) * sure; E = np.where(idx == 12, 0, E); k = mark & (idx != 12)
                on, off = E[k].sum() / (sure[k].sum() + .5), E[~mark].sum() / (sure[~mark].sum() + .5)
                sc = (on - off) / (on + off + .15) * min(1.0, E[k].sum() / 1.5) + .5 * pair
                if sc > best: best = sc; read_dots.last = (sign, idx, np.round(E, 1), np.round(two, 1), np.round(sure, 1), round(float(top), 1), (round(float(y0), 2), round(float(y1), 2)))
    return float(max(best, 0))


def not_board(strip, p, lean, ed, near):
    """Share of the frets 1-19 this numbering puts inside the picture that don't look like the wood under the hand.
    near: (x0, x1) along the strip where the hand usually is, which has to be fretboard."""
    f = flat(strip, p, lean, ed, 0, 20); lab = cv2.cvtColor(f, cv2.COLOR_BGR2LAB).astype("float32"); C, X = [], []; L = strip.shape[1]
    x = law(p, np.arange(21)); m = slice(int(TALL * .2), int(TALL * .8))
    for n in range(1, 20):
        u, v = sorted((x[n - 1], x[n]))
        if u < 2 or v > L - 2 or v - u < 2.5: continue
        c = lab[m, (n - 1) * CELL + 4:n * CELL - 4].reshape(-1, 3)
        if (c[:, 0] < 1).mean() > .2: continue
        C.append([*np.median(c, 0), c[:, 0].std()]); X.append((u + v) / 2)
    if len(C) < 6: return 0.0
    C, X = np.array(C), np.array(X); C[:, 0] *= .5; order = np.argsort(np.abs(X - np.mean(near)))
    # walk outwards from the hand: a cell is board if it resembles board already accepted next to it
    ok = {int(order[0])}; seed = [i for i in order[:4]]; ok |= set(int(i) for i in seed); ref = {i: C[i] for i in ok}; bad = 0
    for i in order[4:]:
        j = min(ref, key=lambda q: abs(q - i)); d = np.abs(C[i] - ref[j]); dist = np.hypot(np.hypot(d[0], 1.6 * d[1]), 1.6 * d[2]) + .7 * max(0, C[i][3] - ref[j][3])
        if dist < 17: ref[int(i)] = C[i]
        else: bad += 1
    return bad / len(C)
