"""Fit the blend on EGDB's held-out pieces: raw, through our own high gain, and over a band through the splitter. Runs where EGDB is (Colab).
python fit_blend.py evidence EAR.onnx BIG.pth...   then   python fit_blend.py fit OUT.npz"""
import os; os.environ.setdefault("OMP_NUM_THREADS", "2")
import sys, pickle, time, numpy as np
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from video_tabs import judge, blend
from video_tabs.notes import DATA, score
O = DATA / "blend"; q88 = slice(judge.LOW - 21, judge.LOW - 21 + judge.NOTES)


def sounds():
    """[(name, piece, mono 44.1 kHz)]"""
    import egdb; from video_tabs.synth import amp; o = []
    for i in egdb.held():
        for a in ("DI", *egdb.AMPS): o.append((f"{i}_{a}", i, egdb.sound(i, a)))
        for d in (2, 3): r = np.random.default_rng(i * 10 + d); o.append((f"{i}_our{d}", i, amp(r, egdb.sound(i, "DI"), d)[0].astype("float32")))
    return o


def split(S):
    """some of them over a band, coded, and through the splitter"""
    import split_gpu as g; from make_split import mix; B = sorted(map(str, (g.D / "backing").glob("*.flac"))); net = g.splitter(); o = []
    for n, (k, i, y) in enumerate(S):
        if n % 8 not in (1, 2, 4, 7): continue
        r = np.random.default_rng(n); L = int(30 * 44100); z = np.pad(y, (0, max(0, L - len(y))))[:L] if len(y) < L else y[:L]; x = mix(r, z.astype("float32"), B).astype("float32"); o.append((k + "_split", i, g.separate(net, x).mean(1)[:len(y)]))
    return o


def small(a):
    k, y, ear = a; p = judge.listen(y / (np.percentile(np.abs(y), 99.8) + 1e-9), 44100, ear); return k, {q: v.astype("float16") for q, v in p.items() if q in ("onset", "soft", "note", "bo", "bn")}


def evidence(ear, bigs):
    import torch, egdb; from video_tabs import big; O.mkdir(exist_ok=True); t = time.time(); f = O / "sounds.pkl"
    if f.exists(): S = pickle.load(open(f, "rb"))
    else: S = sounds(); S += split(S); pickle.dump([(k, i, y.astype("float32")) for k, i, y in S], open(f, "wb"))
    print(len(S), "clips %.0f s" % (time.time() - t), flush=True); f = O / f"small_{Path(ear).stem}.pkl"
    if f.exists(): P = pickle.load(open(f, "rb"))
    else:
        with ProcessPoolExecutor(5) as ex: P = dict(ex.map(small, [(k, y, ear) for k, i, y in S], chunksize=2))
        pickle.dump(P, open(f, "wb"))
    print("small ears %.0f s" % (time.time() - t), flush=True)
    for w in bigs:
        f = O / f"big_{Path(w).stem}.pkl"
        if f.exists(): continue
        net = big.load(w, "cuda"); R = {}
        for k, i, y in S:
            G = big.posteriors(net, y / (np.abs(y).max() + 1e-9), 44100); T = len(P[k]["note"]); j = np.minimum((np.arange(T) / judge.FPS * 100).round().astype(int), len(G["onset"]) - 1); o = G["onset"]; o = np.maximum(o, np.maximum(np.pad(o, ((1, 0), (0, 0)))[:-1], np.pad(o, ((0, 1), (0, 0)))[1:])); R[k] = (o[j][:, q88].astype("float16"), G["note"][j][:, q88].astype("float16"))
        pickle.dump(R, open(f, "wb")); print(w, "%.0f s" % (time.time() - t), flush=True)


def table(a):
    k, i, p, ref, sp = a; C = blend.candidates(p); C = [c for c in C if sp[0] <= c[0] / judge.FPS <= sp[1]]; return k, i, C, blend.features(p, C), judge.label(C, ref), ref, sp, p


def fit(out, ear, bigs):
    import torch, egdb; from ladder_lite import hand
    S = [(k, i) for k, i, _ in pickle.load(open(O / "sounds.pkl", "rb"))]; P = pickle.load(open(O / f"small_{Path(ear).stem}.pkl", "rb")); B = [pickle.load(open(O / f"big_{Path(w).stem}.pkl", "rb")) for w in bigs]; J = []
    for k, i in S: q = egdb.label(i); q = q[q[:, 0] < 30.]; ref = [dict(t=float(t), off=float(z), midi=int(m), string=int(s)) for t, z, s, m, v in q]; J.append((k, i, dict(P[k], GO=[b[k][0] for b in B], GN=[b[k][1] for b in B]), ref, (ref[0]["t"] - .1, min(ref[-1]["off"], len(P[k]["note"]) / judge.FPS - .1))))
    with ProcessPoolExecutor(10) as ex: R = list(ex.map(table, J, chunksize=4))
    pieces = sorted({r[1] for r in R}); kind = lambda k: "split" if "split" in k else "our" if "our" in k else "DI" if "DI" in k else "amps"; print(len(R), "clips,", sum(len(r[2]) for r in R), "candidates, right", int(sum(r[4].sum() for r in R)), "best possible F %.3f" % np.mean([score(r[5], [dict(t=c[0] / judge.FPS, midi=c[1] + judge.LOW) for c, y in zip(r[2], r[4]) if y], span=r[6])["note"]["f"] for r in R]))
    def train(T, seed=0):
        X = np.concatenate([r[3] for r in T]); y = np.concatenate([r[4] for r in T]).astype("float32"); w = np.concatenate([np.full(len(r[4]), 1 / max(1, r[4].sum())) for r in T]).astype("float32"); w /= w.mean(); mu, sd = X.mean(0), X.std(0) + 1e-3; X = torch.tensor((X - mu) / sd, device="cuda"); y, w = torch.tensor(y, device="cuda"), torch.tensor(w, device="cuda"); torch.manual_seed(seed)
        n = torch.nn.Sequential(torch.nn.Linear(X.shape[1], 48), torch.nn.ReLU(), torch.nn.Dropout(.2), torch.nn.Linear(48, 24), torch.nn.ReLU(), torch.nn.Dropout(.1), torch.nn.Linear(24, 1)).cuda(); o = torch.optim.AdamW(n.parameters(), 2e-3, weight_decay=.05); E = 12; bs = 2048; s = torch.optim.lr_scheduler.OneCycleLR(o, 4e-3, E * (len(X) // bs + 1))
        for e in range(E):
            for i in torch.randperm(len(X), device="cuda").split(bs): l = (torch.nn.functional.binary_cross_entropy_with_logits(n(X[i] + torch.randn_like(X[i]) * .1)[:, 0], y[i], reduction="none") * w[i]).mean(); o.zero_grad(); l.backward(); o.step(); s.step()
        L = [m for m in n.cpu() if isinstance(m, torch.nn.Linear)]; return dict(mu=mu, sd=sd, **{f"w{i}": l.weight.detach().numpy().T for i, l in enumerate(L)}, **{f"b{i}": l.bias.detach().numpy() for i, l in enumerate(L)})
    def judge_(z, T, bars):
        np.savez(O / "tmp.npz", bar=.5, **z); blend.net.cache_clear(); o = {}
        for r in T: q = blend.chance(r[3], str(O / "tmp.npz")); o[r[0]] = [score(r[5], [dict(t=r[2][i][0] / judge.FPS, midi=r[2][i][1] + judge.LOW) for i in judge.select(r[2], q, b, .06)], span=r[6])["note"]["f"] for b in bars]
        return o
    bars = (.35, .4, .45, .5, .55); D = {}
    for f in range(5): te = set(pieces[f::5]); D.update(judge_(train([r for r in R if r[1] not in te], f), [r for r in R if r[1] in te], bars))
    H = {r[0]: [score(r[5], hand(r[7], c), span=r[6])["note"]["f"] for c in ((.25, .25, .5, 1.6, .5, .7, .15), (.3, .1, .6, 1.6, .4, .6, .15), (0, 0, 1, 1.6, .5, 0, .15))] for r in R}; ks = ("DI", "amps", "our", "split"); av = lambda Z, j: [float(np.mean([Z[k][j] for k in Z if kind(k) == g])) for g in ks]
    for j, n in enumerate(("hand mix", "hand mix, more big", "big ears alone")): v = av(H, j); print("%-22s mean %.3f " % (n, np.mean(v)), dict(zip(ks, np.round(v, 3))))
    for j, b in enumerate(bars): v = av(D, j); print("learned, bar %.2f      mean %.3f " % (b, np.mean(v)), dict(zip(ks, np.round(v, 3))))
    best = bars[int(np.argmax([np.mean(av(D, j)) for j in range(len(bars))]))]; np.savez(out, bar=best, **train(R)); print("saved", out, "bar", best)


if __name__ == "__main__":
    a = sys.argv; evidence(a[2], a[3:]) if a[1] == "evidence" else fit(a[2], a[3], a[4:])
