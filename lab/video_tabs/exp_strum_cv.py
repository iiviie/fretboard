"""All 20 held-out EGDB pieces and Guitar-TECHS player 3, every piece judged by networks that never saw it, next to today's step and to letting the listeners be
two frames apart. By piece, with the spread. The rows with settings are not cross-validated: they have next to nothing to fit.   python exp_strum_cv.py"""
from exp_strum_fit import *
C = dict(a=.3, b=.2, full=4, bar=.5); lg = lambda q: np.log(np.clip(q, .002, .998) / (1 - np.clip(q, .002, .998))); FREE = "aligned"


def three(k): return k, {n: rule_notes(k, dict(C, **c)) for n, c in dict(aligned=dict(drop=0., start=99, full=100), lifted=dict(drop=.1), lifted2=dict(drop=.25)).items()}


if __name__ == "__main__":
    A, B = strums(); K = [k for k in A + B if k[5] in "rwxyz"] + [k for k in D_ + R_ if k[:2] == "gt"]; T = tables(K)
    with ProcessPoolExecutor(3) as ex: Z = dict(ex.map(three, K))
    Q = cv(T, "notab", folds=8, seeds=2); W = dict(now=lambda d: d["base"], aligned=lambda d: Z[d["k"]]["aligned"], lifted_1=lambda d: Z[d["k"]]["lifted"], lifted_25=lambda d: Z[d["k"]]["lifted2"], learned_4=lambda d: notes(d, Q[d["k"]], .4), learned_5=lambda d: notes(d, Q[d["k"]], .5)); r = np.random.default_rng(0)
    lone = lambda d: np.mean(np.array([sum(abs(a["t"] - b["t"]) < .05 for b in d["ref"]) for a in d["ref"]]) <= 2) > .9; ed = [d for d in T if d["k"][:2] == "ed"]
    for nm, S in (("EGDB, all 20", ed), ("EGDB without strums", [d for d in ed if lone(d)]), ("EGDB with strums", [d for d in ed if not lone(d)]), ("Guitar-TECHS player 3", [d for d in T if d["k"][:2] == "gt"])):
        P = sorted({piece(d["k"]) for d in S}); f = {}; print(nm, len(P), "pieces")
        for w, g in W.items(): line("  " + w, S, g); f[w] = np.array([np.mean([f1(d["ref"], g(d), d["sp"])["f"] for d in S if piece(d["k"]) == p]) for p in P])
        for w in list(W)[1:]: x = f[w] - f["now"]; b = [x[r.integers(0, len(x), len(x))].mean() for _ in range(4000)]; y = f[w] - f["aligned"]; print("   %-10s - now %+.4f (95%% %+.4f .. %+.4f) better %d worse %d, worst %+.3f | - aligned %+.4f (+- %.4f)"%(w, x.mean(), *np.percentile(b, [2.5, 97.5]), (x > .001).sum(), (x < -.001).sum(), x.min(), y.mean(), 1.96 * y.std() / len(y) ** .5))
