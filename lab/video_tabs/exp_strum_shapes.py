"""How hands strike several strings: counts of fret shapes in EGDB's training pieces and GuitarSet (labels only) -> models/shapes.npz
Never from EGDB's held-out pieces, nor the exam. A shape with an open string belongs to its place on the neck, any other can move."""
import numpy as np, egdb
from collections import Counter
from itertools import combinations
from video_tabs.notes import DATA, OPEN


def strikes(q, w=.05): q = q[np.argsort(q[:, 0])]; return np.split(q, np.flatnonzero(np.diff(q[:, 0]) > w) + 1)


def shape(g):
    """six frets, -1 = not struck"""
    f = [-1] * 6
    for _, _, s, m, *_ in g:
        x = int(round(m)) - OPEN[int(s)]
        if not 0 <= x <= 22 or f[int(s)] >= 0: return None
        f[int(s)] = x
    z = [x for x in f if x > 0]; return tuple(f) if not z or max(z) - min(z) <= 6 else None


def table():
    C = Counter(); H = set(egdb.held()); L = [egdb.label(i) for i in range(1, 241) if i not in H and egdb.whole(i)] + [np.load(f) for f in sorted((DATA / "real").glob("gs*.npy"))]
    for q in L:
        c = Counter(s for s in map(shape, strikes(q)) if s); n = sum(c.values())
        for s, k in c.items(): C[s] += k ** .5 * min(1, 200 / n)  # one piece strumming one chord for long is not that much evidence
    M = Counter()
    for s, k in C.items():
        z = [x for x in s if x > 0]; free = 0 not in s and z; W = [(s, k)] + [(tuple(x if i not in d else -1 for i, x in enumerate(s)), k * .15 / len(list(combinations(range(6), r)))) for r in (1, 2) for d in combinations(range(6), r) if all(s[i] >= 0 for i in d) and sum(x >= 0 for x in s) - r >= 2]
        for u, v in W:
            y = [x for x in u if x > 0]
            if free or (0 not in u and y):  # it can move: spread over the neck, thinner high up
                lo_, hi = min(y), max(y); P = np.array([np.exp(-abs(a - lo_) / 5) for a in range(1, 21 - (hi - lo_))]); P /= P.sum()
                for a, w in enumerate(P, 1): M[tuple(x + a - lo_ if x > 0 else x for x in u)] += v * w
            else: M[u] += v
    return M


if __name__ == "__main__":
    M = table(); S = np.array(list(M), "int8"); w = np.array(list(M.values()), "float32"); n = (S >= 0).sum(1); q = w > .002; S, w = S[q], w[q]; np.savez_compressed("models/shapes.npz", frets=S, weight=w / w.sum()); n = (S >= 0).sum(1); print(len(S), "placed shapes, share by strings struck", [round(float(w[n == k].sum() / w.sum()), 3) for k in range(1, 7)])
