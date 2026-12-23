"""The check half and rest, for candidates already chosen on tune and dev: today's step, the rule, the learned judge, their average; by piece, with the spread.
python exp_strum_check.py"""
from exp_strum_fit import *
RULE = dict(a=.3, b=.2, start=2, full=4, drop=.25, bar=.5, free=1); lg = lambda q: np.log(np.clip(q, .002, .998) / (1 - np.clip(q, .002, .998)))


def rz(k):
    p, r, sp = load(k); c, N, z, K, _ = strum.rule(p, **RULE); return k, (z[np.array([sp[0] <= x["t"] <= sp[1] for x in c])], [dict(c[i], conf=float(z[i])) for i in K])


if __name__ == "__main__":
    A, B = strums(); Tr = tables(A + [k for k in D_ if k[:2] == "gt"]); Te = tables(B + R_); M = [mlp(Tr, cols("notab"), s) for s in range(4)]
    with ProcessPoolExecutor(3) as ex: Z = dict(ex.map(rz, [d["k"] for d in Te]))
    L = {d["k"]: np.mean([logit(m, d["X"]) for m in M], 0) for d in Te}; W = dict(now=lambda d: d["base"], rule=lambda d: Z[d["k"]][1], learned=lambda d: notes(d, strum_sig(L[d["k"]] + .3)), average=lambda d: notes(d, strum_sig(.5 * (L[d["k"]] + .3) + .75 * lg(Z[d["k"]][0]))))
    alone = lambda d: np.mean(np.array([sum(abs(a["t"] - b["t"]) < .05 for b in d["ref"]) for a in d["ref"]]) <= 2) > .9; ed = [d for d in Te if d["k"][:2] == "ed"]
    for nm, S in (("check", ed), ("check, pieces without strums", [d for d in ed if alone(d)]), ("check, pieces with strums", [d for d in ed if not alone(d)]), ("rest", [d for d in Te if d["k"][:2] != "ed"])):
        P = sorted({piece(d["k"]) for d in S}); f = {}; print(nm, len(S), "clips of", len(P), "pieces")
        for w, g in W.items(): line("  " + w, S, g); f[w] = np.array([np.mean([f1(d["ref"], g(d), d["sp"])["f"] for d in S if piece(d["k"]) == p]) for p in P])
        r = np.random.default_rng(0)
        for w in list(W)[1:]: x = f[w] - f["now"]; b = [x[r.integers(0, len(x), len(x))].mean() for _ in range(4000)]; print("   %s - now, by piece: %+.3f (95%% %+.3f .. %+.3f), better on %d, worse on %d; worst %s %+.3f"%(w, x.mean(), *np.percentile(b, [2.5, 97.5]), (x > .001).sum(), (x < -.001).sum(), P[x.argmin()], x.min()))
