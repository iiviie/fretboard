"""Video in, "which frets is the hand over" out."""
import cv2, numpy as np
from . import watch, neck, frets
from .finger import assign


def study(path, cache=None):
    """Everything that needs the picture, once per clip."""
    F = watch.frames(path); y0, y1, x0, x1 = watch.picture_box(F); F, g = watch.brighten(F[:, y0:y1, x0:x1]); H = watch.hands(F)
    return study_frames(F, H)


def study_frames(F, H):
    sc = min(1, 900 / max(F.shape[1:3]))
    f = np.stack([cv2.resize(x, None, fx=sc, fy=sc, interpolation=cv2.INTER_AREA) for x in F]) if sc < 1 else F
    G = np.stack([cv2.cvtColor(x, cv2.COLOR_BGR2GRAY) for x in f])
    T = [[neck.tips(q) * sc for q in x["hands"] if len(neck.tips(q)) >= 3] for x in H]
    i0, b = neck.reference(G, T); _, c, t, hw, sh, bp = b; size = np.hypot(*G.shape[1:]); half = size * .5
    u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]]); q = lambda a, d: c + u * a + n * d
    lo, hi = bp[0] - .12 * size, bp[-1] + .12 * size
    band = np.zeros(G.shape[1:], "uint8"); cv2.fillPoly(band, [np.int32([q(lo, -1.8 * hw), q(hi, -1.8 * hw), q(hi, 1.8 * hw), q(lo, 1.8 * hw)])], 255)
    for h in T[i0]: cv2.circle(band, tuple(int(v) for v in h.mean(0)), int(.07 * size), 0, -1)
    M, Q = neck.track(G, i0, band); W = 96
    S = np.stack([neck.warp(cv2.warpAffine(x, m, (f.shape[2], f.shape[1]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP), c, t, hw * 1.7, half, W=W) for x, m in zip(f, M)])
    med = np.median(S[::max(1, len(S) // 60)], 0)
    # hands' joints in strip coordinates: x along the neck, y across it (0..W)
    P = []
    for m, ts in zip(M, T):
        inv = cv2.invertAffineTransform(m); row = []
        for h in ts:
            z = cv2.transform(h[None].astype("float32"), inv)[0] - c
            row.append(np.stack([z @ u + half, (z @ n / (hw * 1.7) + 1) * W / 2], 1))
        P.append(row)
    # where the neck is covered: change against the clean neck, inside the neck's width
    D = np.abs(S.astype("float32") - med).max(3)[:, int(W * .25):int(W * .85)]
    cover = np.stack([np.median(d, 0) for d in D]); cover = cv2.GaussianBlur(cover, (0, 0), 3, sigmaY=.6)
    return dict(strip=med.astype("uint8"), joints=P, cover=cover, Q=Q, W=W, angle=float(np.rad2deg(t)))


def hand_at(d, law, fps=watch.FPS):
    """[frames, 2] low and high fret under the fretting hand; nan where unknown."""
    n = len(d["joints"]); out = np.full((n, 2), np.nan)
    fr = frets.inverse(law, np.arange(d["cover"].shape[1])); on = (fr > .3) & (fr < 20.5)
    noise = np.median(d["cover"][:, on]) if on.any() else 1
    for i in range(n):
        best = None
        for h in d["joints"][i]:
            y = h[:, 1] / d["W"]; x = frets.inverse(law, h[:, 0]); ok = (y > -.35) & (y < 1.35) & (x > -.5) & (x < 21)
            if ok.sum() >= 3:
                v = np.percentile(x[ok], [15, 85])
                if best is None or v.mean() < best.mean(): best = v
        if best is None and on.any():
            c = np.where(on, d["cover"][i], 0); hot = c > max(14, 2.5 * noise)
            if hot.sum() > 6:
                w = np.where(hot, c, 0) * np.abs(np.gradient(fr)); m = (w * fr)[on].sum() / w[on].sum(); s = np.sqrt((w * (fr - m) ** 2)[on].sum() / w[on].sum())
                if s < 3.5: best = np.array([m - min(s, 1.5), m + min(s, 1.5)])
        if best is not None: out[i] = best
    # a hand doesn't blink: median over half a second, gaps up to a second filled
    m = out.copy()
    for j in range(2):
        for i in range(n):
            w = out[max(0, i - 2):i + 3, j]; w = w[~np.isnan(w)]
            if len(w): m[i, j] = np.median(w)
        ok = ~np.isnan(m[:, j])
        if ok.sum() > 2:
            x = np.interp(np.arange(n), np.flatnonzero(ok), m[ok, j]); far = np.abs(np.arange(n)[:, None] - np.flatnonzero(ok)[None]).min(1) > 10
            m[:, j] = np.where(far, np.nan, x)
    return m


def seer(hand, fps=watch.FPS, cost=.55, slack=1.0, cap=4.0):
    def see(t):
        i = int(round((t + .03) * fps))
        if i >= len(hand) or np.isnan(hand[i, 0]): return None
        n = np.arange(25); v = cost * np.minimum(np.maximum(0, np.maximum(hand[i, 0] - slack - n, n - hand[i, 1] - slack)), cap / cost)
        v[0] = 0; return np.tile(v, (6, 1))
    return see


def bill(ns, see):
    """What the best fingering costs per note: low when hand, pitches and playability agree."""
    a = assign(ns, see, full=True); return a[1] / max(1, len(ns)), a[0]


def number_frets(d, ns, wires=1.0, dots=.6, sound=1.0, top=24):
    """Pick the numbering that the wires, the inlay dots and the notes heard agree on."""
    R = []
    for w, b, p in frets.laws(d["strip"])[:top]:
        h = hand_at(d, p); known = np.mean([not np.isnan(h[min(len(h) - 1, int(n["t"] * watch.FPS))][0]) for n in ns])
        c, a = bill(ns, seer(h)); R.append((sound * (c + 1.5 * (1 - known)) - wires * w - dots * b, w, b, c, known, p, h, a))
    return sorted(R, key=lambda r: r[0])
