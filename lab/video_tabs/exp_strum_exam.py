"""The one look at the exam (EGSet12) for the strum work: the pipeline as it is, and the single final choice. Refuses to run twice.   python exp_strum_exam.py --yes"""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, json, time, pickle, warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from ladder import X_, D_, R_, grp, clip; from video_tabs import hear, judge, strike, strum; from video_tabs.notes import DATA, score; from exp_strum import count
F = DATA / "strum/exam_once.json"


def finish(y, sr, c, N, z, K):
    """the strike test, as hear.transcribe does it"""
    K = sorted(K, key=lambda i: c[i]["f"]); L = strike.really(y, sr, [dict(t=c[i]["t"], midi=c[i]["midi"], conf=float(z[i]), ring=float(N[max(0, c[i]["f"] - 6):max(1, c[i]["f"] - 1), c[i]["midi"] - judge.LOW].min(initial=1)), i=i) for i in K]); return [c[n["i"]] for n in L], float(2 * z[K].sum() / (len(K) + z.sum() + 1e-9)) if len(K) else 0.


def one(k):
    y, sr, r, sp = clip(k); p = {q: v.astype("float32") for q, v in pickle.load(open(DATA / f"judge/allTF_{k}.pkl", "rb"))["p"].items()}; c, N = hear.weigh(p); z, K, _ = hear.settle(c, N, hear.MIX5); a, ea = finish(y, sr, c, N, z, K); c, N, z, K, _ = strum.decide(p); b, eb = finish(y, sr, c, N, z, K)
    return k, [(score(r, n, span=sp)["note"], count(r, n, sp).tolist(), e) for n, e in ((a, ea), (b, eb))]


def show(R, S):
    for j, n in enumerate(("as it is", "strum judge")):
        G = {g: [R[k][j] for k in S if grp(k) == g] for g in dict.fromkeys(map(grp, S))}; C = sum(np.array(R[k][j][1]) for k in S); print("%-12s F %.3f | "%(n, np.mean([np.mean([x[0]["f"] for x in v]) for v in G.values()])) + " ".join("%s %.2f/%.2f=%.3f"%(g, *[np.mean([x[0][q] for x in v]) for q in "prf"]) for g, v in G.items()) + " | R " + " ".join("%d:%.3f"%(i, C[i, 1] / C[i, 0]) for i in range(1, 7) if C[i, 0] > 20) + " | P " + " ".join("%d:%.3f"%(i, C[i, 3] / C[i, 2]) for i in range(1, 7) if C[i, 2] > 20) + " | expects %.3f"%np.mean([R[k][j][2] for k in S]))


if __name__ == "__main__":
    if "--dev" in sys.argv:  # the same path on dev and rest, as often as wanted
        with ProcessPoolExecutor(3) as ex: R = dict(ex.map(one, D_ + R_))
        show(R, D_); show(R, R_); sys.exit()
    if F.exists() or "--yes" not in sys.argv: raise SystemExit(f"already read, or not asked for: {F}")
    F.write_text(json.dumps(dict(started=time.ctime())))
    with ProcessPoolExecutor(3) as ex: R = dict(ex.map(one, X_))
    F.write_text(json.dumps(dict(at=time.ctime(), R=R))); show(R, X_)
