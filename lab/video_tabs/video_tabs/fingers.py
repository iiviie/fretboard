"""Where every fingertip is, in strip coordinates.

Apple's Vision finds a guitarist's hand reliably only when the picture holds the whole hand, large, and not at an odd angle.
So: sweep the neck with such pictures to find the hands, then look at each again from several angles and keep what the looks
agree on.
"""
import cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from . import neck, watch

SIZE = 384


class Board:
    """Strip coordinates to picture coordinates and back, for one frame at a time."""
    def __init__(self, d, scale=1.0, at=(0, 0)):
        self.C, self.W, self.S, self.at = d["cut"], d["W"], scale, np.float64(at); self.L = d["strip"].shape[1]
        self.hw = np.linalg.norm(self.C["A"][:2, 1]) * self.W / 3.4 * scale; self.step = np.linalg.norm(self.C["A"][:2, 0]) * scale
    def out(self, i, x, y):
        q = self.C["M"][i] @ self.C["A"] @ np.array([x, y, 1.0]); return q[:2] / q[2] * self.S + self.at
    def back(self, i, p):
        p = (np.asarray(p, float) - self.at) / self.S; q = np.linalg.inv(self.C["M"][i] @ self.C["A"]) @ np.vstack([p.T, np.ones(len(p))]); x, y = q[:2] / q[2]
        j = np.clip(np.nan_to_num(x), 0, self.L - 1).astype(int)
        for top, bot in self.C["bent"]: y = ((y - top[j]) / (bot - top)[j] * .6 + .2) * self.W
        return np.stack([x, y], 1)
    def turn(self, i, x):
        a, b = self.out(i, x - 20, self.W / 2), self.out(i, x + 20, self.W / 2); return np.rad2deg(np.arctan2(*(b - a)[::-1]))


def ask(F, B, jobs, workers=4):
    """jobs: (frame, centre in picture px, half side in px, degrees) -> per job, hands as [9, 3] in strip coordinates."""
    def run(part):
        X, T = [], []
        for i, q, half, turn in part:
            a = np.deg2rad(turn); s = 2 * half / SIZE; R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]) * s; A = np.column_stack([R, q - R @ [SIZE / 2, SIZE / 2]])
            X.append(cv2.warpAffine(F[i], A, (SIZE, SIZE), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)); T.append(A)
        out = []
        for (i, _, half, _), A, r in zip(part, T, watch.hands(np.stack(X))):
            hs = []
            for h in r["hands"]:
                j = neck.joints(h)
                if np.isfinite(j[:4, 0]).sum() < 2 or np.nanmin(j[:, :2]) < 2 or np.nanmax(j[:, :2]) > SIZE - 2: continue
                if np.hypot(*np.nanstd(j[:, :2], 0)) * 2 * half / SIZE < .45 * B.hw: continue      # a hand has some size: cords and buttons don't
                hs.append(np.column_stack([B.back(i, j[:, :2] @ A[:, :2].T + A[:, 2]), j[:, 2]]))
            out.append(hs)
        return out
    n = 64; parts = [jobs[a:a + n] for a in range(0, len(jobs), n)]
    if not parts: return []
    watch.ready()
    with ThreadPoolExecutor(workers) as ex: return [h for p in ex.map(run, parts) for h in p]


def agree(hs, W, near):
    """Looks at one frame -> its hands: looks whose joints sit together are one hand; joint by joint the median. [9, 3]: x, y, looks."""
    G = []
    for h in sorted(hs, key=lambda h: -np.nansum(h[:, 2])):
        for g in G:
            if np.nanmedian(np.hypot(*(h - g[0])[:, :2].T)) < near: g.append(h); break
        else: G.append([h])
    R = [np.column_stack([np.nanmedian(np.stack(g)[:, :, :2], 0), np.isfinite(np.stack(g)[:, :, 0]).sum(0)]) for g in G]
    return sorted(R, key=lambda r: -r[:, 2].sum())


def find(F, d, scale=1.0, at=(0, 0)):
    """[frame] -> list of hands on or beside the neck."""
    import warnings; warnings.simplefilter("ignore", RuntimeWarning)
    B = Board(d, scale, at); n = len(d["cut"]["M"]); half = 8 * B.hw; W = B.W; near = 1.6 * B.hw / B.step
    xs = np.linspace(0, B.L, max(2, int(np.ceil(B.L * B.step / (.8 * half))) + 1)); jobs = []
    for i in range(0, n, 2):
        for j, x in enumerate(xs): t = B.turn(i, x); jobs.append((i, B.out(i, x, W / 2), half, 0.0 if (i // 2 + j) % 2 else t))
    seen = [[] for _ in range(n)]
    for (i, *_), hs in zip(jobs, ask(F, B, jobs)):
        for h in hs:
            if -1.2 * W < np.nanmedian(h[:4, 1]) < 2.2 * W: seen[i].append(h)
    first = len(jobs); hits = [(i, float(np.nanmedian(h[:, 0]))) for i in range(n) for h in seen[i]]
    if not hits: return [[] for _ in range(n)], first
    T, X = np.array(hits).T; jobs = []
    for i in range(n):                                                   # where hands were seen within half a second, look closer
        x = np.sort(X[np.abs(T - i) <= 4]); c = []
        while len(x): m = x < x[0] + 6 * B.hw / B.step; c.append(np.median(x[m])); x = x[~m]
        for x0 in c[:3]:
            q = B.out(i, x0, W * .6); t = B.turn(i, np.clip(x0, 20, B.L - 20))
            jobs += [(i, q, 7 * B.hw, 0.0), (i, q, 7 * B.hw, t), (i, q, 6 * B.hw, t + 90), (i, q, 8 * B.hw, t + 180)]
    for (i, *_), hs in zip(jobs, ask(F, B, jobs)): seen[i] += [h for h in hs if -1.2 * W < np.nanmedian(h[:4, 1]) < 2.2 * W]
    return [agree(s, W, near) for s in seen], first + len(jobs)
