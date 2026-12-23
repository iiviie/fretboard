"""A sharp picture of the neck: the clearest frames are cut out large, laid exactly on each other, and only then averaged.
The study's own average (eye.py) is good enough for the hand but smears inlay dots, which say which fret is which."""
import cv2, numpy as np
from . import frets
H, L = 160, 1600


def grid(d, i):
    """where each point of the large strip lies in the raw (cropped) frame i of this camera"""
    C, W, n = d["cut"], d["W"], d["cut"]["L"]; X = np.linspace(0, n - 1, L); y = np.tile(np.linspace(0, W - 1, H)[:, None], (1, L)); j = X.astype(int)
    for top, bot in reversed(C["bent"]): y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
    q = np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"]; z = q @ np.stack([np.tile(X, (H, 1)), y, np.ones_like(y)]).reshape(3, -1)
    return (z[0] / z[2]).reshape(H, L).astype("float32"), (z[1] / z[2]).reshape(H, L).astype("float32")


def cut(F, d, i): a, b = grid(d, i); return cv2.remap(F[i], a, b, cv2.INTER_CUBIC)


def ridge(g):
    """wires, strings and dots stand out, light and shadow don't"""
    g = g.astype("float32"); m = cv2.blur(g, (31, 31)); s = np.sqrt(np.maximum(cv2.blur((g - m) ** 2, (61, 61)), 0)) + 4; return np.clip((g - m) / s, -3, 3)


def stack(F, d, most=36, maps=None):
    """(aligned strips [n, H, L, 3], where each is open neck [n, H, L], frame numbers): the sharpest of many moments, laid on the best one.
    maps: a dict that gets, per frame, the 3x3 from the common strip to that frame's own"""
    n = min(len(F), len(d["cover"])); lo, hi = int(H * .2), int(H * .8); ok = d["likeness"][:n]; hide = d["cover"][:n].mean(1); cand = np.arange(n)[ok > np.median(ok) - .1]
    parts = [p for p in np.array_split(cand, min(most * 2, len(cand))) if len(p)]; pre = [int(p[np.argmin(hide[p])]) for p in parts]; S = {}; q = []
    for i in pre:
        s = cut(F, d, i); g = cv2.cvtColor(s, cv2.COLOR_BGR2GRAY); S[i] = s; q.append(np.percentile(np.abs(cv2.Sobel(g[lo:hi], cv2.CV_32F, 1, 0)), 92) - .15 * hide[i])
    use = [pre[j] for j in np.argsort(q)[::-1][:most]]; G = {i: ridge(cv2.cvtColor(S[i], cv2.COLOR_BGR2GRAY)) for i in use}; ref = G[use[0]]; out = {}
    sm = cv2.resize; k = .5; small = lambda g: sm(g, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    for turn in range(2):
        out = {}
        for i in use:
            hid = cv2.resize(d["cover"][i][None].astype("float32"), (L, 1))[0]; m = np.tile((hid < np.percentile(d["cover"], 30) + 14)[None], (H, 1)).astype("uint8") * 255
            if (m > 0).mean() < .25: m[:] = 255
            A = np.eye(3, dtype="float32")
            try:
                r, A = cv2.findTransformECC(small(ref), small(G[i]), A, cv2.MOTION_HOMOGRAPHY, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 1e-4), small(m), 5)
            except cv2.error: continue
            K = np.diag([k, k, 1.]); A = np.linalg.inv(K) @ A @ K; c = cv2.perspectiveTransform(np.float32([[[0, H / 2], [L, H / 2], [L / 2, 0], [L / 2, H]]]), A)[0] - np.float32([[0, H / 2], [L, H / 2], [L / 2, 0], [L / 2, H]])
            if r < .3 or np.abs(c).max() > 90: continue
            out[i] = (r, cv2.warpPerspective(S[i], A, (L, H), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP), A)
        if len(out) < 4: break
        ref = ridge(cv2.cvtColor(np.median(np.stack([v[1] for v in out.values()]), 0).astype("uint8"), cv2.COLOR_BGR2GRAY))
    if len(out) < 4: out = {i: (0., S[i], np.eye(3)) for i in use}
    at = sorted(out); T = np.stack([out[i][1] for i in at])
    if maps is not None: maps.update({i: out[i][2] for i in at})
    med = np.median(T, 0); lab = lambda x: cv2.cvtColor(np.clip(x, 0, 255).astype("uint8"), cv2.COLOR_BGR2LAB).astype("float32") * np.float32([.5, 1.6, 1.6])
    b = lab(med); D = np.stack([cv2.GaussianBlur(np.linalg.norm(lab(x) - b, axis=2), (0, 0), 4) for x in T]); return T, D < 14, np.array(at), np.array([out[i][0] for i in at])


def picture(T, O, like=None, maps=None):
    """the open neck, pixel by pixel from the frames where it shows; like: the study's strip, on which the result is laid"""
    M = np.ma.array(T, mask=np.repeat(~O[..., None], 3, 3)); m = np.ma.median(M, 0); P = np.where(np.ma.getmaskarray(m), np.median(T, 0), m.filled(0)).astype("uint8")
    if like is not None:
        try:
            r, A = cv2.findTransformECC(ridge(cv2.cvtColor(cv2.resize(like, (L, H), interpolation=cv2.INTER_CUBIC), cv2.COLOR_BGR2GRAY)), ridge(cv2.cvtColor(P, cv2.COLOR_BGR2GRAY)), np.eye(2, 3, dtype="float32"), cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 1e-4), None, 5)
            if r > .5 and np.abs(A[:, 2]).max() < 60:
                P = cv2.warpAffine(P, A, (L, H), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)
                if maps is not None: maps["like"] = np.vstack([A, [0, 0, 1]])
        except cv2.error: pass
    return P
