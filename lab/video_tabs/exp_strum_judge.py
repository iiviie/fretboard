"""Are the extra notes real? Asked of the clean direct sound, on the partials an extra note shares with nothing else that sounds, not of the labels (which miss
strings in some strums, exp_strum_labels.py). Calibrated on labelled strikes in strums (should pass) and on pitches nobody claims there (should not).
python exp_strum_judge.py"""
from exp_strum_fit import *
import egdb; from exp_strum import together, quick
from exp_strum_data import PIECES
from exp_strum_cv import C
hz = lambda m: 440 * 2 ** ((m - 69) / 12); SR = 44100


def lev(y, t0, t1, f):
    a, b = int(max(0, t0) * SR), int(max(0, t1) * SR); x = y[a:b]
    if len(x) < .06 * SR: return -120.
    x = x * np.hanning(len(x)); k = np.arange(len(x)) / SR; return max(20 * np.log10(abs((x * np.exp(-2j * np.pi * f * 2 ** (c / 1200) * k)).sum()) / len(x) * 4 + 1e-6) for c in (-20, -10, 0, 10, 20, 30))


def passes(y, t, m, others, nxt):
    """None: nothing of its own to go by. Else: do its own partials stand out after t, and jump at t?"""
    e = min(t + .30, max(t + .10, nxt - .01)); own = []
    for h in range(1, 13):
        f = h * hz(m)
        if f > 5000: break
        if all(abs(f - k * hz(o)) > max(14, .012 * f) for o in others for k in range(1, int(f / hz(o)) + 3)): own.append(f)
    if len(own) < 2 and not (own and own[0] == hz(m) and all(m < o for o in others)): return None
    v = []
    for f in own[:6]: A = lev(y, t + .02, e, f); side = max(lev(y, t + .02, e, f * 2 ** (c / 12)) for c in (-.55, .6)); v.append((A, A - side, A - lev(y, t - .16, t - .02, f)))
    v = sorted(v, reverse=True)[:3]; return bool(np.median([x[1] for x in v]) > 4 and np.median([x[2] for x in v]) > 5)


def one(i):
    ks = [f"ed{i:03d}{v}" for v in "rwxyz"]; q = egdb.label(i); y = egdb.sound(i, "DI"); y = y / (np.percentile(np.abs(y), 99.8) + 1e-9); ref = load(ks[0])[1]; T = np.array([n["t"] for n in ref]); size = together(T); ev = np.unique(np.round(T, 3)); o = []; r = np.random.default_rng(i)
    sound = lambda t: {n["midi"] for n in ref if n["t"] < t + .06 and n["off"] > t - .10}; nx = lambda t: min([x for x in ev if x > t + .09], default=t + 1)
    ask = lambda t, m: passes(y, t, m, sorted(sound(t) - {m}), nx(t)); rang = lambda t, m: any(n["midi"] == m and n["t"] < t - .08 and n["off"] > t - .03 for n in ref)
    for n, s in zip(ref, size):
        if s >= 3: o.append(("struck again, labelled" if rang(n["t"], n["midi"]) else "struck, labelled", ask(n["t"], n["midi"])))
    M = {k: {w: rule_notes(k, dict(C, **c)) for w, c in dict(aligned=dict(drop=0., start=99, full=100), l1=dict(drop=.1), l25=dict(drop=.25)).items()} for k in ks}
    said = {(round(n["t"], 1), n["midi"]) for k in ks for w in M[k] for n in M[k][w]}
    for t in {round(float(t), 3) for t, s in zip(T, size) if s >= 3}:
        S = sound(t); lab = {n["midi"] for n in ref if abs(n["t"] - t) < .08}; free = lambda m: not any((round(t + d, 1), m) in said for d in (-.1, 0, .1))
        for m in S - lab:
            if free(m): o.append(("rings on, nobody claims", ask(t, m)))
        c = [m for m in range(40, 77) if m not in S and m - 1 not in S and m + 1 not in S and free(m)]
        for m in r.choice(c, min(len(c), 3), replace=False): o.append(("silent, nobody claims", ask(t, int(m))))
    for k in ks:
        p, rf, sp = load(k); got = {w: [n for n in M[k][w] if sp[0] <= n["t"] <= sp[1]] for w in M[k]}; prev = got["aligned"]
        for w in ("aligned", "l1", "l25"):
            n = got[w]; m = quick(rf, n); ok = {j for _, j in m}; tt = together([x["t"] for x in n])
            for j, x in enumerate(n):
                if j in ok or tt[j] < 3 or w != "aligned" and any(abs(x["t"] - z["t"]) < .06 and x["midi"] == z["midi"] for z in prev): continue
                t = float(T[np.abs(T - x["t"]).argmin()]); t = t if abs(t - x["t"]) < .08 else x["t"]; o.append((("today+aligned" if w == "aligned" else "added by lift .1" if w == "l1" else "added by lift .25") + (", unlabelled: rings on" if rang(t, x["midi"]) else ", unlabelled: not sounding"), ask(t, x["midi"])))
            if w != "aligned": o += [(("added by lift .1" if w == "l1" else "added by lift .25") + ", labelled", True) for j, x in enumerate(n) if j in ok and tt[j] >= 3 and not any(abs(x["t"] - z["t"]) < .06 and x["midi"] == z["midi"] for z in prev)]
            prev = prev + n
    return i, o


if __name__ == "__main__":
    P = [i for i in PIECES if sum(together(egdb.label(i)[:, 0]) >= 3) > 20]
    with ProcessPoolExecutor(3) as ex: R = dict(ex.map(one, P))
    names = list(dict.fromkeys(n for i in P for n, _ in R[i])); rate = {}
    for n in sorted(names): v = [x for i in P for m, x in R[i] if m == n]; d = [x for x in v if x is not None]; rate[n] = np.mean(d) if d else np.nan; print("%-46s %5d notes, %4d can be judged, pass %.2f  | by piece"%(n, len(v), len(d), rate[n]), " ".join("%d:%d/%d"%(i, sum(x is True for m, x in R[i] if m == n), sum(x is not None for m, x in R[i] if m == n)) for i in P if any(m == n and x is not None for m, x in R[i])))
    hi, lo_, new, sil = rate["struck again, labelled"], rate["rings on, nobody claims"], rate["struck, labelled"], rate["silent, nobody claims"]
    for w in ("today+aligned", "added by lift .1", "added by lift .25"): print(w, "share of the unlabelled ones that is real: ringing %.2f, not sounding %.2f"%tuple(np.clip([(rate[w + ", unlabelled: rings on"] - lo_) / (hi - lo_), (rate[w + ", unlabelled: not sounding"] - sil) / (new - sil)], 0, 1)))
