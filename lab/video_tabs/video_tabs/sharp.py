"""A sharp picture of the neck: the clearest frames are cut out large, laid exactly on each other, and only then averaged.
The study's own average (eye.py) is good enough for the hand but smears inlay dots, which say which fret is which."""
import cv2, numpy as np
from . import follow
H, L = 160, 1600


def grid(d, i):
    """where each point of the large strip lies in the raw (cropped) frame i of this camera"""
    C, W, n = d["cut"], d["W"], d["cut"]["L"]; X = np.linspace(0, n - 1, L); y = np.tile(np.linspace(0, W - 1, H)[:, None], (1, L)); j = X.astype(int)
    for top, bot in reversed(C["bent"]): y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
    a, b = np.empty((2, H, L), "float32"); follow.through(np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"], X, y, a, b); return a, b


def cut(F, d, i): a, b = grid(d, i); return cv2.remap(F[i], a, b, cv2.INTER_CUBIC)


def ridge(g):
    """wires, strings and dots stand out, light and shadow don't"""
    g = g.astype("float32"); m = cv2.blur(g, (31, 31)); s = np.sqrt(np.maximum(cv2.blur((g - m) ** 2, (61, 61)), 0)) + 4; return np.clip((g - m) / s, -3, 3)


def stack(F, d, most=36, maps=None):
    """(aligned strips [n, H, L, 3], where each is open neck [n, H, L], frame numbers): the sharpest of many moments, laid on the best one.
    maps: a dict that gets, per frame, the 3x3 from the common strip to that frame's own"""
    n = min(len(F), len(d["cover"])); lo, hi = int(H * .2), int(H * .8); ok = d["likeness"][:n]; hide = d["cover"][:n].mean(1); cand = np.arange(n)[ok > np.median(ok) - .1]
    parts = [p for p in np.array_split(cand, min(most * 2, len(cand))) if len(p)]; pre = [int(p[np.argmin(hide[p])]) for p in parts]; grey = lambda s: cv2.cvtColor(s, cv2.COLOR_BGR2GRAY)
    def look(i): s = cut(F, d, i); g = grey(s); return s, np.percentile(np.abs(cv2.Sobel(g[lo:hi], cv2.CV_32F, 1, 0)), 92) - .15 * hide[i]
    S, q = zip(*follow.each(look, pre)); S = dict(zip(pre, S)); use = [pre[j] for j in np.argsort(q)[::-1][:most]]; k = .5; small = lambda g: cv2.resize(g, None, fx=k, fy=k, interpolation=cv2.INTER_AREA); G = dict(zip(use, follow.each(lambda i: ridge(grey(S[i])), use))); ref = G[use[0]]; G = {i: small(g) for i, g in G.items()}
    bar = np.percentile(d["cover"], 30) + 14; K = np.diag([k, k, 1.]); ends = np.float32([[[0, H / 2], [L, H / 2], [L / 2, 0], [L / 2, H]]])
    for turn in range(2):
        like = cv2.GaussianBlur(small(ref), (5, 5), 0)
        def lay(i):
            m = np.tile((cv2.resize(d["cover"][i][None].astype("float32"), (L, 1))[0] < bar)[None], (H, 1)).astype("uint8") * 255
            if (m > 0).mean() < .25: m[:] = 255
            r = follow.ecc(like, G[i], np.eye(3), 40, 1e-4, small(m))
            if r is None: return None
            r, A = r; A = np.linalg.inv(K) @ A @ K
            return None if r < .3 or np.abs(cv2.perspectiveTransform(ends, A) - ends).max() > 90 else (r, cv2.warpPerspective(S[i], A, (L, H), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP), A)
        out = {i: v for i, v in zip(use, follow.each(lay, use)) if v is not None}
        if len(out) < 4: break
        ref = ridge(grey(follow.middle(np.stack([v[1] for v in out.values()])).astype("uint8")))
    if len(out) < 4: out = {i: (0., S[i], np.eye(3)) for i in use}
    at = sorted(out); T = np.stack([out[i][1] for i in at])
    if maps is not None: maps.update({i: out[i][2] for i in at})
    lab = lambda x: cv2.cvtColor(x, cv2.COLOR_BGR2LAB); b = lab(follow.middle(T).astype("uint8")).astype("float32") * follow.LAB
    def far(x): D = np.empty((H, L), "float32"); follow.unlike(lab(x), b, np.zeros((0, 3), "float32"), D); return cv2.GaussianBlur(D, (0, 0), 4) < 14
    return T, np.stack(follow.each(far, T)), np.array(at), np.array([out[i][0] for i in at])


def picture(T, O, like=None, maps=None):
    """the open neck, pixel by pixel from the frames where it shows; like: the study's strip, on which the result is laid"""
    P = np.where(O.any(0)[..., None], follow.middle(T, open_=np.repeat(O[..., None], 3, 3).view("uint8")), follow.middle(T)).astype("uint8")
    if like is not None:
        try:
            r, A = cv2.findTransformECC(ridge(cv2.cvtColor(cv2.resize(like, (L, H), interpolation=cv2.INTER_CUBIC), cv2.COLOR_BGR2GRAY)), ridge(cv2.cvtColor(P, cv2.COLOR_BGR2GRAY)), np.eye(2, 3, dtype="float32"), cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 1e-4), None, 5)
            if r > .5 and np.abs(A[:, 2]).max() < 60:
                P = cv2.warpAffine(P, A, (L, H), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)
                if maps is not None: maps["like"] = np.vstack([A, [0, 0, 1]])
        except cv2.error: pass
    return P
