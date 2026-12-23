"""A learned judge for candidate notes that sees what is struck with them.   python exp_strum_fit.py cv [--sets ...] | fit OUT.npz
Trained on the tune half of the strum dev set and gt01-06 only; the check half and gt07-12 are looked at, never learned from."""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, pickle, hashlib, inspect, warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from exp_strum import f1, load, strums, count, base, KIND, grp, D_, R_, O; import exp_strum_features as strum; from video_tabs import judge; from video_tabs.notes import DATA, score
R2 = 2; VER = hashlib.md5((inspect.getsource(strum.describe) + inspect.getsource(strum.candidates) + inspect.getsource(strum.again) + inspect.getsource(strum.fits) + inspect.getsource(strum.events) + str(R2)).encode()).hexdigest()[:8]
kind = lambda k: KIND(k) if k[:2] == "ed" else grp(k)
piece = lambda k: k[:5] if k[:2] == "ed" else k[:4]


def table(k):
    f = O / f"tab{VER}_{k}.pkl"; src = O / f"ev_{k}.pkl" if k[:2] == "ed" else DATA / f"judge/allTF_{k}.pkl"
    if f.exists() and f.stat().st_mtime > src.stat().st_mtime: return pickle.load(open(f, "rb"))
    p, r, sp = load(k); c = strum.candidates(p, r=R2); X = strum.describe(p, *c); T, K = c[:2]; q = (T / judge.FPS >= sp[0]) & (T / judge.FPS <= sp[1]); y = judge.label(list(zip(T, K)), r, tol=.06)
    d = dict(k=k, T=T[q], K=K[q], s=c[2][q], X=X[q], y=y[q], ref=r, sp=sp, base=[dict(t=n["t"], midi=n["midi"], conf=n["conf"]) for n in base(p)]); g = f.with_suffix(f".{os.getpid()}"); pickle.dump(d, open(g, "wb")); g.rename(f); return d


def tables(K):
    with ProcessPoolExecutor(3) as ex: return list(ex.map(table, K))


def mlp(Ts, cols, seed=0, hid=(32, 16), wd=.05, epochs=14, noise=.15, drop=.15):
    """clips weigh alike; -> function X -> chance, and its weights"""
    import torch; torch.set_num_threads(2); torch.manual_seed(seed); X = np.concatenate([d["X"][:, cols] for d in Ts]); y = np.concatenate([d["y"] for d in Ts]).astype("float32"); w = np.concatenate([np.full(len(d["y"]), 1 / max(20, len(d["ref"]))) for d in Ts]).astype("float32"); w /= w.mean(); mu, sd = X.mean(0), X.std(0) + 1e-3; X, y, w = (torch.tensor(z) for z in ((X - mu) / sd, y, w))
    L = []; a = X.shape[1]
    for h in hid: L += [torch.nn.Linear(a, h), torch.nn.ReLU(), torch.nn.Dropout(drop)]; a = h
    n = torch.nn.Sequential(*L, torch.nn.Linear(a, 1)); o = torch.optim.AdamW(n.parameters(), 3e-3, weight_decay=wd); bs = 512; sch = torch.optim.lr_scheduler.OneCycleLR(o, 6e-3, epochs * (len(X) // bs + 1))
    for e in range(epochs):
        for i in torch.randperm(len(X)).split(bs): l = (torch.nn.functional.binary_cross_entropy_with_logits(n(X[i] + noise * torch.randn_like(X[i]))[:, 0], y[i], reduction="none") * w[i]).mean(); o.zero_grad(); l.backward(); o.step(); sch.step()
    n.eval(); W = [(m.weight.detach().numpy().T, m.bias.detach().numpy()) for m in n if isinstance(m, torch.nn.Linear)]; return dict(mu=mu, sd=sd, W=W, cols=cols)


def logit(m, X):
    X = (X[:, m["cols"]] - m["mu"]) / m["sd"]
    for i, (w, b) in enumerate(m["W"]): X = X @ w + b; X = np.maximum(X, 0) if i < len(m["W"]) - 1 else X
    return X[:, 0]


def notes(d, q, bar=.5): return [dict(t=d["T"][i] / judge.FPS, midi=int(d["K"][i]) + judge.LOW, conf=float(q[i])) for i in judge.select(list(zip(d["T"], d["K"])), q, bar, .06)]


def line(nm, S, f, only=None):
    """S: tables; f(table) -> notes"""
    G = {}; C = np.zeros((7, 4), int)
    for d in S: n = f(d); G.setdefault(kind(d["k"]), []).append(f1(d["ref"], n, d["sp"])["f"]); C += count(d["ref"], n, d["sp"])
    print("%-26s F %.3f | "%(nm, np.mean([np.mean(v) for v in G.values()])) + " ".join("%s %.3f"%(g, np.mean(v)) for g, v in G.items()) + " | R " + " ".join("%d:%.3f"%(n, C[n, 1] / C[n, 0]) for n in range(1, 7) if C[n, 0] > 20) + " | P " + " ".join("%d:%.3f"%(n, C[n, 3] / C[n, 2]) for n in range(1, 7) if C[n, 2] > 20), flush=True)


def rule_notes(k, R):
    p, r, sp = load(k); c, N, z, K, _ = strum.rule(p, **R); return [dict(c[i], conf=float(z[i])) for i in K]


SETS = dict(all=strum.NAMES, plain=["on0", "on1", "on2", "on3", "on4", "s", "min2", "ac0", "ac1", "ac2", "ac3", "ac4", "bef", "jump", "level", "pitch", "gap", "len"]); SETS["notab"] = [n for n in strum.NAMES if n not in ("str", "pick", "picks")]; SETS["nopool"] = [n for n in strum.NAMES if n not in ("pool", "poolw")]; SETS["simple"] = ["s", "min2", "bef", "jump", "sure", "soft", "rank", "top", "d-12", "d-19", "d-24", "d12", "level", "len"]
cols = lambda s: [strum.NAMES.index(n) for n in SETS[s]]


def few(X, which="full"):
    """a handful of ideas, for a judge that is a weighed sum"""
    c = {n: X[:, i] for i, n in enumerate(strum.NAMES)}; u = np.clip((c["sure"] - 1) / 2, 0, 1); h = (c["bef"] > .5).astype("float32"); over = np.maximum.reduce([c["d-12"], c["d-19"], c["d-24"], c["d-28"]])
    F = dict(s=c["s"], lo=strum.lo(c["s"]), held=h, heldfree=h * u, crowd=u, min2=c["min2"], over=np.clip(over, -.3, .6), overlone=np.clip(over, -.3, .6) * (1 - u), near=np.clip(np.maximum(c["d1"], c["d-1"]), -.3, .5), pool=np.clip(c["pool"], -.4, .4) * np.minimum(c["poolw"], 1), fits=c["fits"], level=c["level"], len=c["len"], ac=c["ac3"] / 4, jump=c["jump"], many=(c["sure"] > 5).astype("float32"))
    S = dict(rule=["s", "held", "heldfree", "crowd"], full=list(F), mid=["s", "lo", "held", "heldfree", "crowd", "min2", "over", "near", "len", "ac", "jump"], midpool=["s", "lo", "held", "heldfree", "crowd", "min2", "over", "near", "len", "ac", "jump", "pool", "fits"]); return np.stack([F[n] for n in S[which]], 1).astype("float32")


def cv_few(Tr, which, **k):
    n = few(Tr[0]["X"], which).shape[1]; return cv([dict(d, X=few(d["X"], which)) for d in Tr], None, seeds=1, hid=(), wd=.01, noise=.0, drop=0., use=list(range(n)), **k)


def cv(Tr, names, folds=5, seeds=2, use=None, **k):
    """every clip judged by models that never saw its piece"""
    P = sorted({piece(d["k"]) for d in Tr}); Q = {}
    for f in range(folds):
        te = set(P[f::folds]); A = [d for d in Tr if piece(d["k"]) not in te]; M = [mlp(A, use or cols(names), s, **k) for s in range(seeds)]
        for d in Tr:
            if piece(d["k"]) in te: Q[d["k"]] = strum_sig(np.mean([logit(m, d["X"]) for m in M], 0))
    return Q


def second(Tr, Q, folds=5, use=range(6), hid=(8,), seeds=2, **k):
    """the same clips again, now with what the first look believed of the neighbours"""
    use = list(use); S = [dict(d, X=strum.company(d["T"], d["K"], Q[d["k"]])[:, use]) for d in Tr]; P = sorted({piece(d["k"]) for d in Tr}); o = {}
    for f in range(folds):
        te = set(P[f::folds]); A = [d for d in S if piece(d["k"]) not in te]; M = [mlp(A, list(range(len(use))), s, hid=hid, wd=.01, noise=.05, drop=0., **k) for s in range(seeds)]
        for d in S:
            if piece(d["k"]) in te: o[d["k"]] = strum_sig(np.mean([logit(m, d["X"]) for m in M], 0))
    return o


strum_sig = lambda z: 1 / (1 + np.exp(-z))

if __name__ == "__main__":
    A, B = strums(); gt = [k for k in D_ if k[:2] == "gt"]; Tr = tables(A + gt); ed = [d for d in Tr if d["k"][:2] == "ed"]; g = [d for d in Tr if d["k"][:2] == "gt"]
    print(len(A), "tune clips", len(gt), "gt;", sum(len(d["y"]) for d in Tr), "candidates, right", int(sum(d["y"].sum() for d in Tr))); line("now, tune", ed, lambda d: d["base"]); line("now, gt dev", g, lambda d: d["base"])
    RULE = dict(a=.3, b=.2, start=2, full=4, drop=.25, bar=.5, free=1); H = {d["k"]: rule_notes(d["k"], RULE) for d in Tr}; line("rule, tune", ed, lambda d: H[d["k"]]); line("rule, gt dev", g, lambda d: H[d["k"]])
    for w in [a[4:] for a in sys.argv[1:] if a[:4] == "few:"]:
        Q = cv_few(Tr, w)
        for b in (.4, .5): line(f"few {w} {b} tune", ed, lambda d: notes(d, Q[d["k"]], b)); line(f"few {w} {b} gt dev", g, lambda d: notes(d, Q[d["k"]], b))
    for n in [a for a in sys.argv[1:] if a in SETS]:
        Q = cv(Tr, n)
        V = {n: Q}
        if "--second" in sys.argv: V.update({n + " +2": second(Tr, Q), n + " +own": second(Tr, Q, use=[0]), n + " +shape": second(Tr, Q, use=[0, 1, 2, 3]), n + " +again": second(Tr, Q, use=[0, 2, 3, 4, 5])})
        for m, q in V.items():
            for b in (.4, .5): line(f"{m} {b} tune", ed, lambda d: notes(d, q[d["k"]], b)); line(f"{m} {b} gt dev", g, lambda d: notes(d, q[d["k"]], b))
