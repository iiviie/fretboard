"""Which strings sounded that the labels do not have? EGDB's strum labels are not whole. For every strike of three strings and more, on the clean direct
sound: what stands out and jumps at the partials that no labelled note explains. No listener is asked. Calibrated by hiding labelled notes one at a time
(to be found) and on pitches a quarter tone off (not to be found). What is clear becomes a note, what is possible is left out of the loss.
python strum_audit.py fit                 the test itself, from pieces picked at random -> models/audit.npz, with its hit and error rates
python strum_audit.py egdb [held|all]     -> data/audit/egdb_<piece>.npy: rows [t, off, string, midi, vel, kind] kind 0 label, 1 found, 2 unsure (new note), 3 unsure (struck again?)
python strum_audit.py report"""
import os; os.environ.setdefault("OMP_NUM_THREADS", "1")
import sys, json, numpy as np
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from video_tabs.notes import DATA, OPEN
import egdb
SR = 44100; NF = 1 << 16; OUT = DATA / "audit"; hz = lambda m: 440 * 2 ** ((np.asarray(m, float) - 69) / 12); H = np.arange(1, 13)
FEAT = ["top contrast", "median contrast", "top jump", "median jump", "fundamental's contrast", "fundamental's jump", "own partials", "is fundamental own", "loudness", "below all"]


def spec(y, a, b):
    x = y[int(max(0, a) * SR):int(max(0, b) * SR)]
    if len(x) < .05 * SR: return None
    return 20 * np.log10(np.abs(np.fft.rfft(x * np.hanning(len(x)), NF)) / len(x) * 4 + 1e-6)


def at(S, f, lo=-22, hi=30):
    """loudest within a quarter tone, a little sharp for stiff strings"""
    a = np.floor(f * 2 ** (lo / 1200) * NF / SR).astype(int); b = np.ceil(f * 2 ** (hi / 1200) * NF / SR).astype(int); return np.array([S[i:j + 1].max() for i, j in zip(a, b)])


def look(S, B, m, others, top):
    """[10] what the partials of pitch m that nothing in `others` has do; None if it has none of its own"""
    f = hz(m) * H; f = f[f < 5200]; o = np.concatenate([hz(k) * np.arange(1, 90) for k in others]) if len(others) else np.zeros(1); own = np.abs(f[:, None] - o[None]).min(1) > np.maximum(13, .011 * f)
    if not own.any(): return None
    A = at(S, f); w = np.maximum(f * .038, 10.); side = np.maximum(at(S, f - w, -8, 8), at(S, f + w * 1.08, -8, 8))  # far enough to be told apart in a third of a second
    c = np.clip(A - side, -20, 40); j = np.clip(A - at(B, f), -20, 40) if B is not None else np.full(len(f), 20.); i = np.flatnonzero(own); q = i[np.argsort(-A[i])[:4]]
    return np.array([np.sort(c[q])[-2:].mean(), np.median(c[q]), np.sort(j[q])[-2:].mean(), np.median(j[q]), c[0] if own[0] else 0, j[0] if own[0] else 0, len(i), own[0], A[q].max() - top, all(m < k for k in others)], "float32")


def moments(y, q, least=3):
    """every strike: time, its notes, all that sounds, spectra after and before"""
    q = q[np.argsort(q[:, 0])]; g = np.split(np.arange(len(q)), np.flatnonzero(np.diff(q[:, 0]) > .05) + 1); T = [float(np.median(q[i, 0])) for i in g]
    for k, i in enumerate(g):
        if len(i) < least: continue
        t, z = float(q[i, 0].max()), T[k + 1] if k + 1 < len(g) else T[k] + 1; e = min(t + .34, max(t + .12, z - .012)); S = spec(y, t + .012, e)
        if S is None: continue
        yield T[k], z, i, {int(m) for a, b, s, m, v in q if a < t + .05 and b > T[k] - .03}, S, spec(y, q[i, 0].min() - .16, q[i, 0].min() - .008)


def clean(i): y = egdb.sound(i, "DI"); return y / (np.percentile(np.abs(y), 99.8) + 1e-9)


def lessons(i):
    """rows (features, 1 = labelled note hidden from the test, 0 = a pitch nobody plays), and for ringing pitches (features, struck again by the label)"""
    y, q = clean(i), egdb.label(i); r = np.random.default_rng(i); A, R = [], []
    for t, z, idx, snd, S, B in moments(y, q):
        new = {int(q[k, 3]) for k in idx}; top = S[:12000].max(); ring = {int(m) for a, b, s, m, v in q if a < t - .1 and b > t - .02}
        for m in new:
            f = look(S, B, m, sorted(snd - {m}), top)
            if f is not None: (R if m in ring else A).append((*f, 1))
        c = [m for m in range(40, 80) if m not in snd]
        for m in r.choice(c, min(len(c), 10), replace=False):  # a quarter tone off: nobody plays there, while a plain absent pitch may be one the label forgot
            f = look(S, B, m + r.choice([-.5, .5]), sorted(snd), top)
            if f is not None: A.append((*f, 0))
        for m in ring - new:
            f = look(S, B, m, sorted(snd - {m}), top)
            if f is not None: R.append((*f, 0))
    return i, np.array(A, "float32").reshape(-1, 11), np.array(R, "float32").reshape(-1, 11)


def basis(X):
    c1, c2, j1, j2, cf, jf, n, own, loud, low = X.T; return np.stack([c1, c2, j1, j2, cf, jf, own, np.minimum(n, 4), loud, low, np.minimum(c2, j2), np.minimum(cf, jf) * low, np.maximum(0, c2 - 8), np.maximum(0, -loud - 25), low * np.maximum(0, cf - 10)], 1) / 10


def logistic(X, y, w, l2=1e-3):
    from scipy.optimize import minimize
    X = np.concatenate([basis(X), np.ones((len(X), 1))], 1); w = w / w.sum()
    def f(b): z = X @ b; p = 1 / (1 + np.exp(-z)); return float((w * (np.logaddexp(0, z) - y * z)).sum() + l2 * (b[:-1] ** 2).sum()), X.T @ (w * (p - y)) + 2 * l2 * np.append(b[:-1], 0)
    return minimize(f, np.zeros(X.shape[1]), jac=True, method="L-BFGS-B").x


def chance(b, X): return 1 / (1 + np.exp(-(np.concatenate([basis(X), np.ones((len(X), 1))], 1) @ b)))


@lru_cache(1)
def test():
    z = np.load(DATA.parent / "models/audit.npz"); return z["new"], z["again"], z["bars"]


def string_for(m, snd, n):
    """a string this pitch could be on: not one the label has sounding, and within the hand's reach (or open)"""
    used = {int(s) for a, b, s, k, v in snd}; fr = [int(k) - OPEN[int(s)] for a, b, s, k, v in snd if k > OPEN[int(s)]]; o = []
    for s in range(6):
        f = m - OPEN[s]
        if s in used or not 0 <= f <= 22: continue
        span = max(fr + [f]) - min(fr + [f]) if f and fr else 0
        if span <= 4: o.append((span, abs(f - (np.median(fr) if fr else f)), s))
    return min(o)[2] if o else None


def audit(i):
    """label rows with what was found and what is unsure, and counts"""
    y, q = clean(i), egdb.label(i); bn, ba, bars = test(); C = []; U = []; R = []; n = 0
    for t, z, idx, snd, S, B in moments(y, q):
        n += 1; top = S[:12000].max(); rows = q[(q[:, 0] < t + .05) & (q[:, 1] > t - .03)]; ring = {int(m) for a, b, s, m, v in q if a < t - .1 and b > t - .02}; new = {int(q[k, 3]) for k in idx}; c = [m for m in range(40, 82) if m not in snd]; F = [(m, look(S, B, m, sorted(snd), top)) for m in c]; F = [(m, f) for m, f in F if f is not None]
        if F:
            p = chance(bn, np.stack([f for _, f in F]))
            for (m, _), x in zip(F, p):
                s = string_for(m, rows, n)
                if x > bars[1]: (C if x > .9 and s is not None else U).append((t, z, s, m, float(x)))
        G = [(m, look(S, B, m, sorted(snd - {m}), top)) for m in ring - new]
        for m, f in G:
            if f is None or chance(ba, f[None])[0] > bars[3]: R.append((t, z, next(int(s) for a, b, s, k, v in q if int(k) == m and a < t), m))  # rings on by the label; nothing of its own to go by counts as unsure
    k = {m: sum(c[3] == m for c in C) for m in {c[3] for c in C}}; sure = [c for c in C if k[c[3]] >= 2]; U += [c for c in C if k[c[3]] < 2]; o = [(*r, 0) for r in q]
    for t, z, s, m, p in sorted(sure): o.append((t, z, s, m, 90, 1))
    for t, z, s, m, p in U: o.append((t, z, -1 if s is None else s, m, 0, 2))
    for t, z, s, m in R: o.append((t, z, s, m, 0, 3))
    o = np.array(sorted(o), "float32"); np.save(OUT / f"egdb_{i}.npy", o); f = [(round(t, 3)) for t, *_ in sure]
    return i, dict(strikes=n, notes=int(sum(len(g[2]) for g in moments(y, q))), found=len(sure), at=len(set(f)), pitches={int(m): c for m, c in sorted(k.items()) if c >= 2}, unsure=len(U), again=len(R), low=int(sum(s == 5 for t, z, s, m, p in sure)), steady=float(np.bincount(q[:, 4].astype(int)).max() / len(q)))


def have(): return [i for i in range(1, 241) if (egdb.D / f"audio_DI/{i}.wav").exists() and egdb.whole(i)]


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True); H_ = set(egdb.held())
    if sys.argv[1] == "egdb":
        K = [i for i in have() if (i in H_) == ("held" in sys.argv) or "all" in sys.argv]
        with ProcessPoolExecutor(int(os.environ.get("JOBS", 3))) as ex: R = {i: d for i, d in ex.map(audit, K) if d["strikes"] >= 5}
        f = OUT / ("held.json" if "held" in sys.argv else "egdb.json"); f.write_text(json.dumps(R)); sys.argv[1:] = ["report", f.name]
    if sys.argv[1] == "report":
        R = json.loads((OUT / (sys.argv[2] if len(sys.argv) > 2 else "egdb.json")).read_text()); T = lambda k: sum(d[k] for d in R.values()); bad = {i: d for i, d in R.items() if d["at"] / d["strikes"] >= .1}
        print(len(R), "pieces with strums:", T("strikes"), "strikes of 3+,", T("notes"), "notes labelled there,", T("found"), "found unlabelled in", T("at"), "strikes (%d on the low E),"%T("low"), T("unsure"), "unsure new,", T("again"), "unsure restrikes"); print("one velocity throughout:", sum(d["steady"] > .97 for d in R.values()), "of", len(R)); print("a string missing in a tenth or more of their strikes:", len(bad))
        for i, d in sorted(bad.items(), key=lambda x: -x[1]["at"] / x[1]["strikes"]): print("  %4s %3d strikes, missing in %.2f, pitches %s"%(i, d["strikes"], d["at"] / d["strikes"], d["pitches"]))
    if sys.argv[1] == "fit":
        with ProcessPoolExecutor(3) as ex: L = [x for x in ex.map(lessons, have()) if len(x[1]) > 60]
        n = len(L); print(n, "pieces,", sum(len(a) for _, a, _ in L), "pitches,", sum(len(r) for _, _, r in L), "ringing ones"); res = []; P = {}
        for w in (1, 2):  # new notes, struck again
            D = [(x[0], x[w]) for x in L if len(x[w]) > 10]; Q = []
            for f in range(5):
                tr = [d for k, (i, d) in enumerate(D) if k % 5 != f]; b = logistic(np.concatenate([d[:, :10] for d in tr]), np.concatenate([d[:, 10] for d in tr]), np.concatenate([np.full(len(d), 1 / len(d) ** .5) for d in tr])); Q += [(i, chance(b, d[:, :10]), d) for k, (i, d) in enumerate(D) if k % 5 == f]
            p, y = np.concatenate([q for _, q, _ in Q]), np.concatenate([d[:, 10] for _, _, d in Q]); low = np.concatenate([d[:, 9] for _, _, d in Q]) > 0; ld = np.concatenate([d[:, 8] for _, _, d in Q]); b = logistic(np.concatenate([d[:, :10] for _, d in D]), np.concatenate([d[:, 10] for _, d in D]), np.concatenate([np.full(len(d), 1 / len(d) ** .5) for _, d in D])); P["new" if w == 1 else "again"] = b
            hi, lo = np.quantile(p[y == 0], .998 if w == 1 else .98), np.quantile(p[y == 0], .985 if w == 1 else .9); res += [hi, lo]
            print("new notes" if w == 1 else "struck again", "| bar for sure %.3f: finds %.2f of the hidden (%.2f of those below all others), wrong %.4f | bar for unsure %.3f: finds %.2f, wrong %.3f"%(hi, (p[y == 1] > hi).mean(), (p[(y == 1) & low] > hi).mean() if (low & (y == 1)).any() else 0, (p[y == 0] > hi).mean(), lo, (p[y == 1] > lo).mean(), (p[y == 0] > lo).mean()), end=" "); print("| by loudness of the hidden one: " + " ".join("%d dB %.2f"%(a, (p[(y == 1) & (ld > a - 6) & (ld <= a + 6)] > hi).mean()) for a in (-6, -18, -30)))
        np.savez(DATA.parent / "models/audit.npz", bars=np.array(res), feat=FEAT, **P)
