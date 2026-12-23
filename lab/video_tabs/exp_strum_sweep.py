"""Many settings of strum.rule on the tune half and dev only.   python exp_strum_sweep.py   -> best ones by the mean over groups"""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, itertools; from exp_strum import *; import exp_strum_features as strum
GRID = [dict(bar=b, held=h, drop=d, start=s, full=f, a=a, b=w) for b in (.5, .55) for h in (.1, .15) for d in (.15, .2, .25, .3) for s, f in ((1, 3), (1.5, 3), (2, 3), (2, 4), (3, 4)) for a, w in ((.25, .2), (.3, .2), (.35, .3), (.45, .2))]


def fast(k):
    """[settings] F, and right / written / wanted among strums of four and more"""
    p, r, sp = load(k); T, K, s, O, N, P, A = strum.candidates(p, r=2); B = strum.before(N, T, K) > .5; o = []; C = {}; import exp_strum_methods as M
    R = [n for n in r if sp[0] <= n["t"] <= sp[1]]; g = together([n["t"] for n in R]) >= 4; base_ = base(p)
    def one(n): n = [x for x in n if sp[0] <= x["t"] <= sp[1]]; m = quick(R, n); hp = together([x["t"] for x in n]) >= 4 if n else np.zeros(0, bool); return 2 * len(m) / max(1, len(R) + len(n)), sum(g[i] for i, _ in m), g.sum(), sum(hp[j] for _, j in m), hp.sum()
    for c in GRID:
        if (c["a"], c["b"]) not in C: C[c["a"], c["b"]] = strum.crowd(T, K, s, a=c["a"], b=c["b"])
        u = np.clip((C[c["a"], c["b"]] - c["start"]) / (c["full"] - c["start"]), 0, 1); o.append(one(M.pick(T, K, s, c["bar"] - c["drop"] * u + c["held"] * B * (1 - u))))
    return k, [one(base_)] + o


if __name__ == "__main__":
    A, _ = strums(); S = A + D_; gr = lambda k: ("ed " + KIND(k)) if k[:2] == "ed" else grp(k)
    with ProcessPoolExecutor(3) as ex: R = dict(ex.map(fast, S))
    G = list(dict.fromkeys(map(gr, S))); F = np.array([[np.mean([R[k][j][0] for k in S if gr(k) == g]) for g in G] for j in range(len(GRID) + 1)]); ed = [g[:2] == "ed" for g in G]; ed = np.array(ed); m = (F[:, ed].mean(1) + F[:, ~ed].mean(1)) / 2
    def row(j): X = np.array([R[k][j][1:] for k in S if k[:2] == "ed"]).sum(0); return "%.4f ed %.3f dev %.3f | strums R %.3f P %.3f | "%(m[j], F[j, ed].mean(), F[j, ~ed].mean(), X[0] / X[1], X[2] / X[3]) + " ".join("%s %.3f"%(g, f) for g, f in zip(G, F[j]))
    print("now".ljust(75), row(0))
    for j in np.argsort(-m[1:])[:14] + 1: print(str({k: v for k, v in GRID[j - 1].items()}).ljust(75), row(j))
    for q in GRID[0]:
        print(q, " ".join("%s: %.4f"%(v, m[1:][[c[q] == v for c in GRID]].mean()) for v in dict.fromkeys(c[q] for c in GRID)), end=" | ")
    print(); print("start,full", " ".join("%s: %.4f"%(v, m[1:][[(c["start"], c["full"]) == v for c in GRID]].mean()) for v in dict.fromkeys((c["start"], c["full"]) for c in GRID)))
