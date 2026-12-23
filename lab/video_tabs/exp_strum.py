"""Notes struck together: compare ways of deciding on them.   python exp_strum.py [names of methods]
Clips: EGDB's held-out pieces (exp_strum_data.py), halves by piece: tune and check; dev and rest as in combo.py. Never the exam (exp_strum_exam.py, once)."""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, pickle, warnings; warnings.simplefilter("ignore"); import numpy as np
from functools import lru_cache
from concurrent.futures import ProcessPoolExecutor
from ladder import D_, R_, grp; from video_tabs import hear, judge; from video_tabs.notes import DATA, match, score
from exp_strum_data import TUNE, O, SPLIT, OWN
KIND = lambda k: "split" if k[5] in SPLIT else "direct" if k[5] == "d" else "own" if k[5] in OWN else "amps"


def strums():
    K = sorted(f.stem[3:] for f in O.glob("ev_ed*.pkl")); return [k for k in K if int(k[2:5]) in TUNE], [k for k in K if int(k[2:5]) not in TUNE]


@lru_cache(3)
def load(k):
    d = pickle.load(open(O / f"ev_{k}.pkl" if k[:2] == "ed" else DATA / f"judge/allTF_{k}.pkl", "rb")); return {q: v.astype("float32") for q, v in d["p"].items()}, d["ref"], d["span"]


def quick(ref, est, tol=.08):
    """notes.match for whole pitches, without comparing every pair"""
    by = {}; P = []
    for j, e in enumerate(est): by.setdefault(e["midi"], []).append(j)
    for i, r in enumerate(ref): P += [(abs(r["t"] - est[j]["t"]), i, j) for j in by.get(r["midi"], ()) if abs(r["t"] - est[j]["t"]) <= tol]
    a, b, o = set(), set(), []
    for d, i, j in sorted(P):
        if i not in a and j not in b: a.add(i); b.add(j); o.append((i, j))
    return o


def together(T, w=.05): T = np.asarray(T); return np.array([(np.abs(T - t) < w).sum() for t in T], int)


def count(ref, est, sp):
    """by how many start together: [7, 4] reference notes, found; notes written, right (both within 80 ms, as the F score)"""
    R = [n for n in ref if sp[0] <= n["t"] <= sp[1]]; E = [n for n in est if sp[0] <= n["t"] <= sp[1]]; m = quick(R, E); a = {i for i, _ in m}; b = {j for _, j in m}; o = np.zeros((7, 4), int); g = together([n["t"] for n in R]) if R else []; h = together([n["t"] for n in E]) if E else []
    for i, k in enumerate(g): o[min(k, 6), 0] += 1; o[min(k, 6), 1] += i in a
    for j, k in enumerate(h): o[min(k, 6), 2] += 1; o[min(k, 6), 3] += j in b
    return o


def f1(ref, est, sp):
    """score(...)["note"], quicker"""
    R = [n for n in ref if sp[0] <= n["t"] <= sp[1]]; E = [n for n in est if sp[0] <= n["t"] <= sp[1]]; m = len(quick(R, E)); a, b = m / max(1, len(E)), m / max(1, len(R)); return dict(p=a, r=b, f=2 * a * b / (a + b) if m else 0.)


def base(p):
    c, N = hear.weigh(p); z, K, i = hear.settle(c, N, hear.MIX5); return [c[j] for j in K]


def job(a):
    k, ms = a; p, r, sp = load(k); import exp_strum_methods as M; o = {}
    for m in ms: n = base(p) if m == "base" else M.run(m, p); o[m] = (f1(r, n, sp), count(r, n, sp))
    return k, o


COMMON = 'lift:r=2;bar=.5;a=.3;b=.2;start=2;full=4'


def show(R, ms, sets):
    for nm, S in sets:
        S = [k for k in S if k in R]
        if not S: continue
        gs = list(dict.fromkeys(map(lambda k: KIND(k) if k[:2] == "ed" else grp(k), S)))
        for m in ms:
            G = {g: [R[k][m] for k in S if (KIND(k) if k[:2] == "ed" else grp(k)) == g] for g in gs}; C = sum(R[k][m][1] for k in S)
            print("%-5s %-34s F %.3f | "%(nm, m.replace(COMMON, '~')[-34:], np.mean([np.mean([x[0]["f"] for x in v]) for v in G.values()])) + " ".join("%s %.3f"%(g, np.mean([x[0]["f"] for x in v])) for g, v in G.items()) + " | R " + " ".join("%d:%.3f"%(n, C[n, 1] / C[n, 0]) for n in range(1, 7) if C[n, 0] > 20) + " | P " + " ".join("%d:%.3f"%(n, C[n, 3] / C[n, 2]) for n in range(1, 7) if C[n, 2] > 20), flush=True)


if __name__ == "__main__":  # methods: name:key=value;key=value
    if "--rwxyz" in sys.argv: strums_ = strums; strums = lambda: tuple([k for k in S if k[5] in "rwxyz"] for S in strums_())  # every piece alike: one real amp and the four split ones
    ms = ["base"] + [a for a in sys.argv[1:] if a[:2] != "--"]; A, B = strums(); S = A + ([] if "--tune" in sys.argv else B) + D_ + ([] if "--tune" in sys.argv else R_)
    with ProcessPoolExecutor(3) as ex: R = dict(ex.map(job, [(k, ms) for k in S]))
    show(R, ms, (("tune", A), ("check", B), ("dev", D_), ("rest", R_)))
