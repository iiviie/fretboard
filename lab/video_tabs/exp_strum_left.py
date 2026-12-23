"""After the one reading: what the final choice still misses in the exam's strums. Diagnosis only, no other setting is scored.   python exp_strum_left.py"""
import json; from exp_strum_exam import *; from exp_strum import together, quick; from collections import Counter
R = json.loads(F.read_text())["R"]; P = sorted({k[:4] for k in R}); d = np.array([np.mean([R[k][1][0]["f"] - R[k][0][0]["f"] for k in R if k[:4] == p]) for p in P]); r = np.random.default_rng(0); b = [d[r.integers(0, 12, 12)].mean() for _ in range(9999)]
print("paired by piece %+.4f (95%% %+.4f .. %+.4f), better on %d, worse on %d:"%(d.mean(), *np.percentile(b, [2.5, 97.5]), (d > .001).sum(), (d < -.001).sum()), " ".join("%s %+.3f"%x for x in zip(P, d)))
A = []; per = {}
for k in X_:
    y, sr, ref, sp = clip(k); p = {q: v.astype("float32") for q, v in pickle.load(open(DATA / f"judge/allTF_{k}.pkl", "rb"))["p"].items()}; c, N, z, K, _ = strum.rule(p); n, _ = finish(y, sr, c, N, z, K); rf = [x for x in ref if sp[0] <= x["t"] <= sp[1]]; hit = {i for i, _ in quick(rf, n)}; T = np.array([x["t"] for x in rf]); g = together(T); O = strum.candidates(p, r=2)[3]
    for i, x in enumerate(rf):
        if g[i] < 4: continue
        t = int(round(x["t"] * judge.FPS)); m = x["midi"] - judge.LOW; e = O[max(0, t - 5):t + 6, m].max(initial=0) if 0 <= m < judge.NOTES else 0; co = [z_ for z_ in rf if abs(z_["t"] - x["t"]) < .05]; rang = any(z_["midi"] == x["midi"] and z_["t"] < x["t"] - .06 and z_["off"] > x["t"] - .06 for z_ in rf); dt = x["t"] - max((s for s in T if s < x["t"] - .06), default=-9)
        A.append(dict(k=k, piece=k[:4], n=min(g[i], 6), hit=i in hit, e=float(e), twin=sum(z_["midi"] == x["midi"] for z_ in co) > 1, rang=rang, string=x["string"], gap=dt, short=x["off"] - x["t"] < .1, rank=sorted(q["midi"] for q in co).index(x["midi"])))
M = [a for a in A if not a["hit"]]; print("notes in strums of 4+:", len(A), "missed", len(M), "%.2f"%(len(M) / len(A)))
print("by piece:", " | ".join("%s %d notes, missed %.2f"%(p, len(q), np.mean([not a["hit"] for a in q])) for p in P if (q := [a for a in A if a["piece"] == p])))
sh = lambda f, L=M: np.mean([f(a) for a in L])
print("the evidence of the missed: >.4 %.2f, .25-.4 %.2f, .1-.25 %.2f, <.1 %.2f"%tuple(sh(lambda a, l=l, h=h: l <= a["e"] < h) for l, h in ((.4, 9), (.25, .4), (.1, .25), (-1, .1))))
for nm, f in (("same pitch on two strings at once (we can write only one)", lambda a: a["twin"]), ("still ringing by the label", lambda a: a["rang"]), ("under .15 s after the strike before", lambda a: a["gap"] < .15), ("shorter than .1 s", lambda a: a["short"])): S = [a for a in A if f(a)]; print("  %-58s %.2f of the missed, %.2f of all; missed %.2f of these"%(nm, sh(f), sh(f, A), np.mean([not a["hit"] for a in S]) if S else 0))
print("  by string, high e first:", " ".join("%d: %.2f of %d"%(s, np.mean([not a["hit"] for a in A if a["string"] == s]), sum(a["string"] == s for a in A)) for s in range(6)))
