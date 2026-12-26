"""Places on the neck that are plainly bare: a pressed string has a finger on it, so where the board shows through nothing was fretted.
The hand's range (eye.hand_at) only says which frets are near and prices all six strings alike. This says it place by place, from colour alone: what skin looks like in this clip against what its open board looks like.
Not from the change against the averaged neck (`touch`): where the hand rests most of the time the hand itself is in that average, and it looks bare just there."""
import cv2, numpy as np
from . import eye, frets, watch

PRICE, FREE = 1.5, .6                                                    # what a bare place costs, and from which share covered on it costs nothing (exp_bare.py: lessons do not care between 1 and 5, the filmed clips lose from 3 on)
SIZE, BINS = (500, 48), 16                                               # the small strip, half of eye.study_frames' in both directions


def side(d, law, hand):
    """> 0: the high e string is at the bottom of the strip, < 0: at the top, by how far the knuckles lie on that side of the fingertips; about 0: unknown"""
    J = [q[:, 1] / d["W"] for h, row in zip(hand, d["named"]) for q in row if np.isfinite(h[0]) and np.isfinite(q[:, 0]).any() and abs(np.nanmedian(frets.inverse(law, q[:, 0])) - h.mean()) < 4]
    return float(np.nan_to_num(np.nanmedian([np.nanmean(y[5:]) - np.nanmean(y[:4]) for y in J if np.isfinite(y[5:]).any() and np.isfinite(y[:4]).any()] or [0.])))


def share(X):
    """how often each colour comes, [BINS] * 3, a little blurred"""
    h = np.zeros((BINS,) * 3, "float32"); np.add.at(h, tuple((X // (256 // BINS)).T.astype(int)), 1)
    for k in range(3): h = np.moveaxis(cv2.GaussianBlur(np.ascontiguousarray(np.moveaxis(h, k, 0)).reshape(BINS, -1), (1, 5), 0, sigmaY=.8, borderType=cv2.BORDER_CONSTANT).reshape((BINS,) * 3), 0, k)
    return (h + 1e-3) / (h + 1e-3).sum()


def skin(d, law, hand):
    """[n, 48, 500] how covered each pixel of the strip is, 0 as the open board to 1 as skin, and how clearly the two differ in this clip, 0..1; None when it cannot be said"""
    S = d["small"]; n = min(len(S), len(hand)); L = np.stack([cv2.cvtColor(x, cv2.COLOR_BGR2LAB) for x in S[:n]]); w, h = SIZE; fr = frets.inverse(law, np.arange(w) * 2. + 1); rows = slice(int(.23 * h), int(.79 * h))
    at = [(i, int(y / 2), int(x / 2)) for i, row in enumerate(d["joints"][:n]) for q in row for x, y in q[:, :2] if 4 <= x < 2 * w - 4 and 4 <= y < 2 * h - 4]
    open_ = np.isfinite(hand[:n, :1]) & (fr > .5) & (fr < 20) & ((fr < hand[:n, :1] - 4) | (fr > hand[:n, 1:] + 4)); open_ &= pictured(d, np.arange(w) * 2. + 1, np.full(w, d["W"] / 2.))[:n]; some = [i for i in range(0, n, max(1, n // 40)) if open_[i].any()]      # more than four frets from the hand, and in the picture
    if len(at) < 3 or not some: return None
    a, b = share(np.concatenate([L[i, y - 1:y + 2, x - 1:x + 2].reshape(-1, 3) for i, y, x in at])), share(np.concatenate([L[i, rows][:, open_[i]].reshape(-1, 3) for i in some]))
    q = (L // (256 // BINS)).astype(int); z = np.log(a / b)[q[..., 0], q[..., 1], q[..., 2]]; P = 1 / (1 + np.exp(-np.stack([cv2.GaussianBlur(x, (0, 0), 1.) for x in z])))
    board = np.concatenate([P[i, rows][:, open_[i]].ravel() for i in some]); on = [P[i, y, x] for i, y, x in at if .2 * h <= y < .8 * h]
    if not on: return None
    lo, hi = float(np.median(board)), float(np.median(on)); return np.clip((P - lo) / max(.05, hi - lo), 0, 1), float(np.clip((hi - np.percentile(board, 95)) / .25, 0, 1))


def pictured(d, x, y):
    """[n, places] is this point of the strip inside the picture? Where a neck runs out of it the strip is black, and black looks like board"""
    C = d["cut"]; i = np.clip(x, 0, C["L"] - 1).astype(int)
    for top, bot in reversed(C["bent"]): y = top[i] + (y / d["W"] - .2) / .6 * (bot[i] - top[i])
    u, v, z = np.moveaxis(np.stack(C["M"]) @ C["A"] @ np.stack([x, y, np.ones(len(x))]), 1, 0); h, w = C["frame"]; return (u >= 0) & (u < w * z) & (v >= 0) & (v < h * z)


def covered(d, law, hand):
    """([n, 6, 25] how covered the place of each string and fret is, nan off the strip and out of the picture; how far that can be trusted) or None. The clearest spot from a quarter fret behind to half a fret past where the finger should stand counts: fingers lean, and the camera looks from one side"""
    if "small" not in d or "named" not in d: return None
    s, m = side(d, law, hand), skin(d, law, hand)
    if m is None or abs(s) < .15 or m[1] == 0: return None
    if "lean" not in d: d["lean"] = frets.profile(d["strip"], True)[1]
    P = np.stack([cv2.blur(x, (3, 3)) for x in m[0]]); e = frets.edges(d["strip"], d["lean"]); W = d["W"]; o = np.full((len(P), 6, 25), np.nan, "float32"); f = np.arange(1, 25)
    for i in range(6):
        v = .07 + .172 * i; v = 1 - v if s > 0 else v; best = np.full((len(P), 24), -1., "float32")
        for dx in (-.25, 0, .25, .5):
            for dv in (-.06, 0, .06):
                x = frets.law(law, f - .35 + dx); y0, y1 = (a * x + b for a, b in e); y = y0 + (v + dv) * (y1 - y0); x = x + np.clip(d["lean"][0] * x + d["lean"][1], -1.25, 1.25) * (y - W / 2)
                ok = (x >= 0) & (x < 2 * SIZE[0]) & (y >= 0) & (y < 2 * SIZE[1]); best[:, ok] = np.maximum(best[:, ok], np.where(pictured(d, x[ok], y[ok])[:len(P)], P[:, (y[ok] / 2).astype(int), (x[ok] / 2).astype(int)], -1.))
        o[:, i, 1:] = np.where(best < 0, np.nan, best)
    return o, m[1]


def prices(seen, cams, hand):
    """[n, 6, 25] what every place costs for being bare in this frame and the next: 0 for open strings and wherever nothing can be said"""
    o = np.zeros((len(hand) + 1, 6, 25), "float32")
    for c in cams:
        if c.get("no_neck"): continue
        idx, d = seen[c["camera"]]; r = covered(d, c["law"], hand[idx])
        if r is None: continue
        E, sure = r; E = np.fmax(E, np.concatenate([E[1:], E[-1:]])); o[np.asarray(idx)[:len(E)]] = PRICE * sure * np.nan_to_num(np.clip(1 - E / FREE, 0, 1))
    return o


def seer(seen, cams, hand):
    """eye.seer with the bare places dearer"""
    near, P = eye.seer(hand), prices(seen, cams, hand)
    def see(t): v = near(t); return None if v is None else v + P[int(round((t + .03) * watch.FPS))]
    return see
