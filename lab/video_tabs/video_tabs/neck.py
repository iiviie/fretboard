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
    r = ridge[1::3]; return np.partition(r, int(.3 * (len(r) - 1)), axis=0)[int(.3 * (len(r) - 1))]      # rows are blurred: every third says it all


def ladder(b, lo=5, hi=150, beat=0.0):
    """Best run of crossbars whose spacing changes slowly: (score, positions)."""
    k = np.flatnonzero((b > .22) & (b >= np.roll(b, 1)) & (b > np.roll(b, -1)) & (b >= cv2.dilate(b[None].astype("float32"), np.ones((1, 7)))[0]))
    k = k[(k > 5) & (k < len(b) - 5)]
    if len(k) < 5: return 0.0, k[:0]
    k = k[np.argsort(-b[k])[:45]]; k.sort(); m = len(k)
    if np.minimum(b[k], .8).sum() <= beat: return 0.0, k[:0]             # even using every bar it couldn't win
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
                        q, k = ladder(bars(warp(g, p, t, hw, half, shear=sh)), beat=best[0])
                        if q > best[0]: best = (q, p, t, hw, sh, k - half)
    return best


# --- following it through the clip -------------------------------------------------------------------------------

def level(g, c, t, hw, lo, hi):
    """Turn and centre the strip on the strings and neck edges, the long lines that run along it: (c, t, hw)."""
    s = segments(g); d = s[:, 2:] - s[:, :2]; L = np.hypot(*d.T); th = np.arctan2(d[:, 1], d[:, 0]); size = np.hypot(*g.shape)
    for tol, wide in ((14, 1.7), (7, 1.5), (4, 1.4)):
        u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]]); m = (s[:, :2] + s[:, 2:]) / 2 - c
        a = (th - t + np.pi / 2) % np.pi - np.pi / 2; x, y = m @ u, m @ n
        ok = (np.abs(a) < np.deg2rad(tol)) & (np.abs(y) < wide * hw) & (x > lo - .03 * size) & (x < hi + .03 * size) & (L > .02 * size)
        if L[ok].sum() < .5 * (hi - lo): return c, t, hw
        t = t + float((a * L)[ok].sum() / L[ok].sum())
        u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]]); y = m[ok] @ n; o = np.argsort(y); w = np.cumsum(L[ok][o]) / L[ok].sum()
        a_, b_ = y[o][np.searchsorted(w, .06)], y[o][min(len(o) - 1, np.searchsorted(w, .94))]
        c = c + n * (a_ + b_) / 2; hw = float(np.clip((b_ - a_) / 2, .8 * hw, 1.35 * hw))
    return c, t, hw


def between(tip_lists, size, share=.5):
    """Angles worth trying when two hands are in view: the neck runs roughly from one to the other."""
    A = []
    for t in tip_lists:
        if len(t) < 2: continue
        m = [h.mean(0) for h in t]; a, b = max(((x, y) for i, x in enumerate(m) for y in m[:i]), key=lambda q: np.hypot(*(q[0] - q[1])))
        if np.hypot(*(a - b)) > .16 * size: A.append(np.arctan2(*(a - b)[::-1]))
    if len(A) < share * len(tip_lists): return None
    A = np.array(A); mid = np.rad2deg(np.angle(np.exp(2j * A).mean()) / 2)
    return [(mid + o) % 180 for o in range(-16, 17, 2)]


def reference(G, tip_lists, tries=10):
    """The sampled frame whose ladder is clearest, agreeing with the others on the angle."""
    idx = np.linspace(len(G) * .08, len(G) * .92, tries).astype(int); R = []; line = between(tip_lists, np.hypot(*G.shape[1:]))
    for i in idx:
        cs = [t.mean(0) for t in tip_lists[i] if len(t)] or [np.array([G.shape[2] * x, G.shape[1] * y]) for x in (.35, .65) for y in (.4, .6)]
        R.append((i, search(G[i], cs, angles=line, n=5)))
    R = [r for r in R if len(r[1]) > 1]
    vote = lambda r: sum(q[1][0] for q in R if abs((np.rad2deg(q[1][2] - r[1][2]) + 90) % 180 - 90) < 8) * r[1][0] ** .5
    return max(R, key=vote)


def likeness(g, ref, H, mask, cells):
    """How well frame g, brought back by H, matches the reference neck: mean over cells of their correlation, so a hand
    over part of the neck costs only that part."""
    w = cv2.warpPerspective(g, H, (ref.shape[1], ref.shape[0]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP).astype("float32"); v = []
    for y0, y1, x0, x1 in cells:
        m = mask[y0:y1, x0:x1] > 0; a, b = w[y0:y1, x0:x1][m], ref[y0:y1, x0:x1][m].astype("float32"); a = a - a.mean(); b = b - b.mean()
        v.append(max(0.0, float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 60 * len(a) ** .5))))
    return float(np.mean(v)) if v else 0.0


def sane(H, box, size):
    """A neck seen again: not mirrored, not blown up, not folded."""
    if H is None or not np.isfinite(H).all() or abs(H[2, 2]) < 1e-6: return False
    p = cv2.perspectiveTransform(box[None].astype("float32"), H)[0]; e = lambda q: np.hypot(*(q - np.roll(q, 1, 0)).T); r = e(p) / e(box)
    return cv2.contourArea(p.astype("float32"), True) * cv2.contourArea(box.astype("float32"), True) > 0 and r.min() > .45 and r.max() < 2.2 and np.isfinite(p).all() and np.abs(p).max() < 3 * size


def track(G, i0, box, ref=None, start=None, seen=None):
    """3x3 maps from reference pixels to each frame. The neck is a flat board, so a homography says it all.
    box: its four corners in the reference. Two guesses per frame, flow from the last frame and matched features;
    the one that makes the neck look most like the reference wins."""
    n = len(G); size = np.hypot(*G.shape[1:]); ref = G[i0] if ref is None else ref; mask = np.zeros(ref.shape[:2], "uint8"); cv2.fillPoly(mask, [np.int32(box)], 255)
    x0, y0, w, h = cv2.boundingRect(np.int32(box)); st = max(14, int(size / 45)); cells = []
    for y in range(max(0, y0), min(ref.shape[0], y0 + h) - st // 2, st):
        for x in range(max(0, x0), min(ref.shape[1], x0 + w) - st // 2, st):
            if (mask[y:y + st, x:x + st] > 0).sum() > .4 * st * st and ref[y:y + st, x:x + st].std() > 4: cells.append((y, y + st, x, x + st))
    more = cv2.SIFT_create(4000, contrastThreshold=.015); sift = cv2.SIFT_create(1500, contrastThreshold=.015); k0, d0 = sift.detectAndCompute(ref, mask); p0 = np.float32([k.pt for k in k0]); bf = cv2.BFMatcher()
    c0 = cv2.goodFeaturesToTrack(ref, 400, .005, 5, mask=mask); lk = dict(winSize=(21, 21), maxLevel=3); H = [None] * n; q = np.zeros(n); seen = {} if seen is None else seen

    def by_features(i, near):
        lim = cv2.perspectiveTransform(box[None].astype("float32"), near)[0]; m = np.zeros(G.shape[1:], "uint8"); cv2.fillPoly(m, [np.int32(lim)], 255); m = cv2.dilate(m, np.ones((int(size * .08) | 1,) * 2))
        if i not in seen:                                                 # one detection per frame, in a region wide enough for every try
            k, d = more.detectAndCompute(G[i], cv2.dilate(m, np.ones((int(size * .06) | 1,) * 2))); seen[i] = (np.float32([x.pt for x in k]).reshape(-1, 2), d)
        p, d = seen[i]
        if d is None or len(p) < 12 or d0 is None: return None
        ok = m[np.clip(p[:, 1].astype(int), 0, m.shape[0] - 1), np.clip(p[:, 0].astype(int), 0, m.shape[1] - 1)] > 0; p, d = p[ok], d[ok]
        if len(p) < 12: return None
        at = cv2.perspectiveTransform(p0[None], near)[0]; a, b = [], []
        for ms in bf.knnMatch(d0, d, k=4):                                 # frets repeat: among the look-alikes, only near ones count
            ms = [x for x in ms if np.hypot(*(p[x.trainIdx] - at[x.queryIdx])) < .07 * size]
            if ms and (len(ms) < 2 or ms[0].distance < .85 * ms[1].distance): a.append(p0[ms[0].queryIdx]); b.append(p[ms[0].trainIdx])
        return cv2.findHomography(np.float32(a), np.float32(b), cv2.USAC_MAGSAC, 2.5, maxIters=3000)[0] if len(a) >= 10 else None

    def by_flow(i, j, near):
        a = cv2.perspectiveTransform(c0, near).astype("float32"); b, s1, _ = cv2.calcOpticalFlowPyrLK(G[j], G[i], a, None, **lk); r, s2, _ = cv2.calcOpticalFlowPyrLK(G[i], G[j], b, None, **lk)
        ok = (s1[:, 0] > 0) & (s2[:, 0] > 0) & (np.hypot(*(r - a)[:, 0].T) < 1.0)
        return cv2.findHomography(c0[ok], b[ok], cv2.USAC_MAGSAC, 2.0, maxIters=2000)[0] if ok.sum() >= 12 else None

    def best(i, guesses):
        good = [(likeness(G[i], ref, g, mask, cells), g) for g in guesses if sane(g, box, size)]
        return max(good, key=lambda z: z[0]) if good else (0.0, None)

    if start is not None:
        for i in range(n):
            near = [start[i]] + ([H[i - 1]] if i else []); near += [by_features(i, x) for x in near]; q[i], H[i] = best(i, [x for x in near if x is not None])
            if H[i] is None: H[i] = start[i]
        return H, q
    H[i0] = np.eye(3); q[i0] = 1.0
    for rng, step in ((range(i0 + 1, n), 1), (range(i0 - 1, -1, -1), -1)):
        last = H[i0]
        for i in rng:
            f = by_flow(i, i - step, last); near = f if sane(f, box, size) else last; g = by_features(i, near); q[i], h_ = best(i, [x for x in (last, f, g) if x is not None])
            if h_ is not None: last = h_
            H[i] = last
    return H, q


def settle(G, i0, box, rounds=2):
    """Track, then track again against the average of the frames that fitted best: there the hand has moved out of the way."""
    seen = {}; H, q = track(G, i0, box, seen=seen)
    for _ in range(rounds):
        top = np.argsort(-q)[:max(12, int(.4 * len(q)))]; top = top[np.linspace(0, len(top) - 1, min(45, len(top))).astype(int)]
        ref = np.median(np.stack([cv2.warpPerspective(G[i], H[i], (G.shape[2], G.shape[1]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP) for i in top]), 0).astype("uint8")
        H, q = track(G, None, box, ref=ref, start=H, seen=seen)
    return H, q, ref


def clean(F, M, c, t, hw, half, sel, W=96, shear=0.0):
    """Median of the straightened neck over the clip: hands and captions move, the fretboard doesn't."""
    S = []
    for i in sel:
        im = cv2.warpPerspective(F[i], M[i], (F.shape[2], F.shape[1]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        S.append(warp(im, c, t, hw, half, W=W, shear=shear))
    return np.median(np.stack(S), 0).astype("uint8")
