"""Where along the neck is the fretting hand, in frets?

1. neck axis: the dominant bundle of long parallel lines (strings, neck edges) that the hands sit on
2. straighten a strip along it; fret wires are lines across the whole strip
3. fit the fret law x(n) = (a + b r^n) / (1 + c r^n), r = 2^(-1/12), to them: spacing tells everything but the number of
   the first fret, because shifting n only rescales b. The audio supplies that number (calibrate.py).
"""
import cv2, numpy as np

_lsd = cv2.createLineSegmentDetector(0)


def segments(g):
    l = _lsd.detect(g)[0]
    return np.zeros((0, 4)) if l is None else l.reshape(-1, 4)


def axis(g, pts):
    """(point, unit vector, half width) of the neck, or None. pts: the hands' joints, which lie on or near it."""
    s = segments(g)
    if len(s) < 8 or not len(pts): return None
    d = s[:, 2:] - s[:, :2]; L = np.hypot(*d.T); th = np.arctan2(d[:, 1], d[:, 0]) % np.pi
    h = g.shape[0]; keep = L > .05 * h; s, L, th = s[keep], L[keep], th[keep]
    if len(s) < 5: return None
    mid = (s[:, :2] + s[:, 2:]) / 2; c = np.asarray(pts).mean(0)
    best = None
    for t in np.deg2rad(np.arange(0, 180, 2)):
        dt = np.abs((th - t + np.pi / 2) % np.pi - np.pi / 2)
        nrm = np.array([-np.sin(t), np.cos(t)]); off = (mid - c) @ nrm
        w = L * np.exp(-(dt / .05) ** 2) * np.exp(-(off / (.12 * h)) ** 2)
        sc = w.sum()
        if best is None or sc > best[0]: best = (sc, t, off, w)
    _, t, off, w = best
    dth = (th - t + np.pi / 2) % np.pi - np.pi / 2
    t = t + (w * dth).sum() / w.sum()
    ok = w > .15 * w.max(); nrm = np.array([-np.sin(t), np.cos(t)]); off = (mid - c) @ nrm
    lo, hi = np.percentile(off[ok], [8, 92])
    return c + nrm * (lo + hi) / 2, np.array([np.cos(t), np.sin(t)]), max(8.0, (hi - lo) / 2)


def strip(img, ax, length=1100, width=64, pad=1.0):
    p, u, hw = ax; n = np.array([-u[1], u[0]]); hw = hw * pad
    H, W = img.shape[:2]; R = np.hypot(H, W) * .75
    src = np.float32([p - u * R - n * hw, p + u * R - n * hw, p - u * R + n * hw]); dst = np.float32([[0, 0], [length, 0], [0, width]])
    M = cv2.getAffineTransform(src, dst)
    return cv2.warpAffine(img, M, (length, width)), M


# --- finding the neck by its ladder of fret wires ---------------------------------------------------------------

SHEAR = (-.5, -.25, 0, .25, .5)


def warp(g, c, t, hw, half, W=48, step=1.0, shear=0.0):
    """Strip centred on c along angle t; x runs +-half px along the neck, y across it. shear slants the crossbars."""
    u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]]) + shear * u
    L = int(2 * half / step)
    A = np.float32([[u[0] * step, n[0] * 2 * hw / W, c[0] - u[0] * half - n[0] * hw], [u[1] * step, n[1] * 2 * hw / W, c[1] - u[1] * half - n[1] * hw]])
    return cv2.warpAffine(g, A, (L, W), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)


def bars(s):
    """How strongly each column is a line that crosses the whole strip."""
    s = s.astype("float32"); s = cv2.GaussianBlur(s, (1, 5), 0)
    ridge = np.abs(2 * s - np.roll(s, 3, 1) - np.roll(s, -3, 1))
    ridge /= 12 + cv2.blur(np.abs(s - cv2.blur(s, (31, 1))), (31, 1)) * 2
    return np.percentile(ridge, 30, axis=0)


def ladder(b, lo=5, hi=150):
    """Best run of crossbars whose spacing changes slowly: (score, positions)."""
    k = np.flatnonzero((b > .22) & (b >= np.roll(b, 1)) & (b > np.roll(b, -1)) & (b >= cv2.dilate(b[None].astype("float32"), np.ones((1, 7)))[0]))
    k = k[(k > 5) & (k < len(b) - 5)]
    if len(k) < 5: return 0.0, k[:0]
    k = k[np.argsort(-b[k])[:45]]; k.sort(); m = len(k)
    D = {}; best = (0.0, None)
    for j in range(m):
        for i in range(j):
            d = k[j] - k[i]
            if not lo <= d <= hi: continue
            v = min(b[k[i]], .8) + min(b[k[j]], .8); p = None
            for h in range(i):
                e = k[i] - k[h]
                if (h, i) in D and .8 < d / e < 1.22:
                    q = D[h, i][0] + min(b[k[j]], .8) * (1 - 3 * abs(np.log(d / e)))
                    if q > v: v, p = q, h
            D[i, j] = (v, p)
            if v > best[0]: best = (v, (i, j))
    if best[1] is None: return 0.0, k[:0]
    i, j = best[1]; out = [k[j], k[i]]
    while D[i, j][1] is not None: i, j = D[i, j][1], i; out.append(k[i])
    return best[0], np.array(out[::-1])


def tips(hand):
    p = hand["pts"]; return np.array([p[x][:2] for x in ("indexTip", "middleTip", "ringTip", "littleTip", "indexDIP", "indexPIP", "middlePIP") if x in p])


def search(g, centres, angles=None, wide=(.02, .035, .055), n=7):
    """Try strips through each centre; returns the best (score, c, t, hw, shear, bar positions along the strip)."""
    h, w = g.shape; size = np.hypot(h, w); half = size * .5; best = (0.0,)
    if angles is None:
        s = segments(g); d = s[:, 2:] - s[:, :2]; L = np.hypot(*d.T); th = np.rad2deg(np.arctan2(d[:, 1], d[:, 0])) % 180
        H = np.histogram(th, 90, (0, 180), weights=L)[0]; H = H + np.roll(H, 1) + np.roll(H, -1)
        angles = [a * 2 + 1 for a in range(90) if H[a] == max(H[(a + q) % 90] for q in (-2, -1, 0, 1, 2)) and H[a] > .12 * H.max()]
    for c in centres:
        for a in angles:
            t = np.deg2rad(a); nrm = np.array([-np.sin(t), np.cos(t)])
            for f in wide:
                hw = f * size
                for o in np.linspace(-2, 2, n):
                    p = np.asarray(c) + nrm * o * hw
                    for sh in SHEAR:
                        q, k = ladder(bars(warp(g, p, t, hw, half, shear=sh)))
                        if q > best[0]: best = (q, p, t, hw, sh, k - half)
    return best
