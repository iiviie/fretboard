"""From pitch path to guitar notes: what is a new note, and how was it reached?"""
import numpy as np
from .lead import DT


def segments(q, minlen):
    c = np.flatnonzero(np.diff(q)) + 1; s = [0, *c, len(q)]
    return [dict(a=a, b=b, m=int(q[a])) for a, b in zip(s, s[1:]) if q[a] >= 0 and (b - a) * DT >= minlen]


def jumpy(p, k, w=5):
    """Largest one-frame pitch step near frame k: a glide moves in small steps, a fretted change leaps."""
    x = p[max(0, k - w):k + w + 1]
    if (x < 0).any() or len(x) < 2: return 9.0
    return float(np.abs(np.diff(x)).max())


def notes(tr, minlen=.035, strong=.55, repick=.6, passing=.11, gap=.03, rel=.12):
    p, q, f, E = tr["p"], tr["q"], tr["f"], tr["E"]
    att = lambda k, w=7: float(f[max(0, k - w):k + w + 1].max()) if len(f) else 0.0
    S = segments(q, minlen)
    # 1. semitones that a glide only passes through
    i = 1
    while i < len(S) - 1:
        x, s, y = S[i - 1], S[i], S[i + 1]
        near = s["a"] - x["b"] <= gap / DT and y["a"] - s["b"] <= gap / DT
        mono = x["m"] < s["m"] < y["m"] or x["m"] > s["m"] > y["m"]
        if near and mono and (s["b"] - s["a"]) * DT < passing and jumpy(p, s["a"]) < .45:
            x["b"] = s["b"]; S.pop(i); x["glide"] = True; continue
        i += 1
    # 2. bends: starts at or slides up from the base, sits 1-3 semitones above it, comes back without a new attack
    out = []; i = 0
    while i < len(S):
        s = S[i]; n = dict(t=s["a"] * DT, off=s["b"] * DT, midi=s["m"], attack=att(s["a"]), a=s["a"], b=s["b"], how="pick")
        j = i
        # rise from the base (the base itself may be too short to be its own segment)
        if j + 1 < len(S) and 1 <= S[j + 1]["m"] - s["m"] <= 3 and S[j + 1]["a"] - s["b"] <= gap / DT and jumpy(p, S[j + 1]["a"]) < .35 \
                and att(S[j + 1]["a"], 4) < strong:
            j += 1
        peak = S[j]["m"]; k = j
        while k + 1 < len(S) and S[k + 1]["m"] < S[k]["m"] and S[k + 1]["a"] - S[k]["b"] <= gap / DT and jumpy(p, S[k + 1]["a"]) < .35 \
                and att(S[k + 1]["a"], 3) < strong and peak - S[k + 1]["m"] <= 3: k += 1
        base = S[k]["m"]; start = p[s["a"]:s["a"] + 10]; start = start[start > 0]
        rose = j > i or (len(start) and start.min() < peak - .55)
        if k > j and rose and 1 <= peak - base <= 3 and (j == i or abs(base - s["m"]) <= 1):
            n.update(off=S[k]["b"] * DT, b=S[k]["b"], midi=base, peak=peak, how="bend"); i = k + 1
        else: i += 1
        out.append(n)
    # 3. the same pitch picked again
    res = []
    for n in out:
        cut = [n["a"]]
        if n["how"] != "bend":
            for k in range(n["a"] + int(.08 / DT), n["b"] - int(.05 / DT)):
                w = f[k - 8:k + 9]
                if f[k] == w.max() and f[k] > repick and f[k] > 2.2 * np.median(f[max(0, k - 60):k + 60]) + .1 and k - cut[-1] > .08 / DT: cut.append(k)
        for z, (a, b) in enumerate(zip(cut, cut[1:] + [n["b"]])):
            res.append(dict(n, t=a * DT, off=b * DT, a=a, b=b, how="pick" if z else n["how"], repick=z > 0, attack=att(a),
                            conf=float(E[a:max(b, a + 1)].max(1).mean())))
    for x, y in zip(res, res[1:]):
        if y["how"] == "pick" and not y["repick"] and y["a"] - x["b"] <= gap / DT and y["attack"] < strong:
            d = y["midi"] - x["midi"]; y["how"] = ("slide" if jumpy(p, y["a"]) < .45 else "hammer" if d > 0 else "pull")
    return res
