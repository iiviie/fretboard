"""A learned way to weigh the listeners. For every note any of them suspects: what each said, what rang before, what else sounds, and how
strong the evidence is in this clip as a whole. A tiny network turns that into a chance. Fitted by fit_blend.py on exact labels no listener saw."""
import numpy as np
from functools import lru_cache
from scipy.ndimage import maximum_filter1d, gaussian_filter1d
from . import judge
lo = lambda x: np.log((np.asarray(x, "float32") + .02) / (1.02 - np.asarray(x, "float32")))


def maps(p):
    """p: onset, soft, note (small ear), bo, bn (basic-pitch), GO, GN lists of the big ears' onset and note, all [T, notes] on one clock"""
    A = np.maximum(p["onset"], p["soft"]).astype("float32"); G = np.stack(p["GO"]).astype("float32"); Q = .25 * A + .25 * p["bo"] + .5 * np.minimum(1, 1.6 * G.mean(0)); N = np.maximum(np.maximum(p["note"], p["bn"]), np.stack(p["GN"]).mean(0)).astype("float32"); return A, G, Q.astype("float32"), N


def candidates(p, floor=.1, gap=.06):
    A, G, Q, N = maps(p); L = gaussian_filter1d(np.maximum(Q, .8 * np.maximum(np.maximum(A, p["bo"]), np.minimum(1, 1.6 * G.max(0)))), .6, axis=0); M = maximum_filter1d(L, 2 * int(gap * judge.FPS) + 1, axis=0); T, P = np.nonzero((L >= floor) & (L >= M)); return [(int(t), int(m)) for t, m in zip(T, P) if N[t:t + 6, m].max(initial=0) >= .12]


def features(p, C):
    A, G, Q, N = maps(p); gm = G.mean(0); w = 7; mx = lambda Z: maximum_filter1d(np.asarray(Z, "float32"), w, axis=0); E = [mx(p["onset"]), mx(p["soft"]), mx(p["bo"]), mx(gm), mx(G.max(0)), mx(G.min(0))]; q = mx(Q); X = []; t, m = np.array(C, int).reshape(-1, 2).T; s = q[t, m]
    lvl = [np.percentile(e[t, m][e[t, m] > .2], 75) if (e[t, m] > .2).sum() > 3 else .5 for e in (np.maximum(E[0], E[1]), E[2], E[3])]; pad = np.pad(q, ((0, 0), (28, 28))); nt = [np.asarray(p["note"], "float32"), np.asarray(p["bn"], "float32"), np.stack(p["GN"]).mean(0).astype("float32")]; T = len(Q); strong = s > .45; order = {}
    for i, (a, b) in enumerate(C): order.setdefault(b, []).append((a, s[i]))
    for i, (a, b) in enumerate(C):
        near = [x for x, v in order[b] if v > .4 and x < a - 3]; back = (a - near[-1]) / judge.FPS if near else 3.; u = pad[a, b:b + 57] if False else pad[a]; c = b + 28
        X.append([*(lo(e[a, b]) for e in E), *(lo(n[a:a + 6, b].max()) for n in nt), *(lo(n[max(0, a - 6):max(1, a - 1), b].min()) for n in nt), *lvl, s[i], *(u[c + d] - s[i] for d in (-24, -19, -12, -7, -1, 1, 7, 12)), (pad[a] > .4).sum() / 6, np.log(min(back, 3.) + .05), ((np.abs(t - a) < judge.FPS) & strong).sum() / 12, b / 24 - 1, (N[a:a + 12, b] > .3).mean(), float(s[i] - max(lvl))])
    return np.array(X, "float32").reshape(len(C), -1)


@lru_cache(2)
def net(path): z = np.load(path); return [(z[f"w{i}"], z[f"b{i}"]) for i in range((len(z.files) - 3) // 2)], z["mu"], z["sd"], float(z["bar"])


def chance(X, path):
    L, mu, sd, _ = net(path); X = (X - mu) / sd
    for i, (w, b) in enumerate(L): X = X @ w + b; X = np.maximum(X, 0) if i < len(L) - 1 else X
    return 1 / (1 + np.exp(-X[:, 0]))


def hear(p, path, bar=None):
    """[dict(t, f, midi, conf)] kept, and every candidate with its chance"""
    C = candidates(p); q = chance(features(p, C), path) if C else np.zeros(0); K = judge.select(C, q, bar or net(path)[3], .06); return [dict(t=C[i][0] / judge.FPS, f=C[i][0], midi=C[i][1] + judge.LOW, conf=float(q[i])) for i in K], C, q
