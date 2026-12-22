"""Riffs correct themselves. On the bar grid every note is judged together with the same cell of the passages most like it; what comes out
makes the passages more alike, so it is done again, a few rounds. Belief only moves where the music really repeats."""
import numpy as np
lo = lambda x: np.log((np.asarray(x) + .02) / (1.02 - np.asarray(x))); sg = lambda z: 1 / (1 + np.exp(-z))


def pulse(t, w, a=.095, b=.27):
    """step and phase that the sure attacks agree on; a finer step must earn its keep"""
    S = np.exp(np.linspace(np.log(a), np.log(b), 9000)); z = np.exp(2j * np.pi * t[None] / S[:, None]) @ w / w.sum(); k = int((np.abs(z) - .10 * np.log(b / S)).argmax())
    return S[k], float(np.angle(z[k]) / 2 / np.pi * S[k]), float(np.abs(z[k]))


def settle(t, midi, conf, k=1.2, rounds=4, half=12, passes=5, need=.5, mid=.47, slope=1.4):
    """conf of each candidate -> belief (0-1, 0.5 = keep) after listening to the other passes; also the step index of each"""
    t, m, s = np.asarray(t), np.asarray(midi), np.asarray(conf); w = np.clip(s - .3, 0, 1) + 1e-6; st, ph, q = pulse(t, w); n = np.rint((t - ph) / st).astype(int); n -= n.min(); N = n.max() + 1; z0 = slope * (lo(s) - lo(mid)); z = z0.copy(); d = np.arange(-half, half + 1); wt = np.sqrt(np.exp(-np.abs(d) / (half * .7)))[None, :, None]
    for _ in range(rounds):
        p = sg(z); M = np.zeros((N, 128)); np.maximum.at(M, (n, m), p); P = np.pad(M, ((half, half), (0, 0))); V = (np.lib.stride_tricks.sliding_window_view(P, 2 * half + 1, axis=0).transpose(0, 2, 1) * wt).reshape(N, -1); V = V / (np.linalg.norm(V, axis=1, keepdims=True) + 1e-6); G = V @ V.T
        near = np.maximum(M, .75 * np.maximum(np.pad(M, ((1, 0), (0, 0)))[:-1], np.pad(M, ((0, 1), (0, 0)))[1:])); e = np.zeros(len(z)); r = np.zeros(len(z)); J = {}
        for i in np.unique(n):
            g = G[i].copy(); g[max(0, i - 3):i + 4] = -1; j = []
            while len(j) < passes and g.max() > need: a = int(g.argmax()); j.append(a); g[max(0, a - 1):a + 2] = -1
            J[i] = j
        for c in range(len(z)):
            j = J[n[c]]
            if not j: continue
            g = np.clip((G[n[c], j] - need) / (.9 - need), 0, 1); e[c] = (g * (near[j, m[c]] - .42)).sum() / (g.sum() + .35); r[c] = g.max()
        z = z0 + k * 6 * e
    return sg(z), n, dict(step=st, phase=ph, agree=q, repeat=float(np.mean([max((G[i, j].max() for j in [J[i]] if j), default=0) for i in J])))
