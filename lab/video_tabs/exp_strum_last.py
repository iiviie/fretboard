"""The last comparison before the exam: how much lower the bar is in a strum, and whether ringing pitches still owe more there. By piece, all 20 EGDB pieces and gt.   python exp_strum_last.py"""
from exp_strum_fit import *; from exp_strum_cv import C
V = {"aligned": dict(drop=0., free=0.), "drop .05": dict(drop=.05, free=0.), "drop .1": dict(drop=.1, free=0.), "drop .15": dict(drop=.15, free=0.), "drop .1 free": dict(drop=.1, free=1.), "drop .1, 3 to 5": dict(drop=.1, free=0., start=3, full=5)}  # the last is what ships, strum.rule as it stands
def job(k): return k, {n: rule_notes(k, dict(C, **c)) for n, c in V.items()}
if __name__ == "__main__":
    A, B = strums(); T = tables([k for k in A + B if k[5] in "rwxyz"] + D_ + R_); r = np.random.default_rng(0)
    with ProcessPoolExecutor(3) as ex: Z = dict(ex.map(job, [d["k"] for d in T]))
    lone = lambda d: np.mean(np.array([sum(abs(a["t"] - b["t"]) < .05 for b in d["ref"]) for a in d["ref"]]) <= 2) > .9; ed = [d for d in T if d["k"][:2] == "ed"]
    for nm, S in (("EGDB with strums", [d for d in ed if not lone(d)]), ("EGDB without", [d for d in ed if lone(d)]), ("Guitar-TECHS player 3", [d for d in T if d["k"][:2] == "gt"]), ("Astra's clips", [d for d in T if d["k"][:2] not in ("ed", "gt")])):
        P = sorted({piece(d["k"]) for d in S}); f = {}; print(nm, len(P), "pieces")
        for w, g in dict(now=lambda d: d["base"], **{n: (lambda d, n=n: Z[d["k"]][n]) for n in V}).items():
            line("  " + w, S, g); f[w] = np.array([np.mean([f1(d["ref"], g(d), d["sp"])["f"] for d in S if piece(d["k"]) == p]) for p in P])
        print("    minus now, by piece: " + " | ".join("%s %+.4f +-%.4f"%(w, (f[w] - f["now"]).mean(), 1.96 * (f[w] - f["now"]).std() / len(P) ** .5) for w in V))
