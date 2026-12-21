"""Baseline: basic-pitch posteriors, simple peak picking, no string model."""
import sys, numpy as np, soundfile as sf
from video_tabs.bp import posteriors
from video_tabs.notes import *
def decode(p, on=.5, fr=.3, lo=40, hi=88, minlen=.05):
    N, O, f = p["note"], p["onset"], p["fps"]; out = []
    for m in range(lo - 21, hi - 20):
        o = O[:, m]; pk = [t for t in range(1, len(o) - 1) if o[t] >= on and o[t] >= o[t-1] and o[t] > o[t+1]]
        for i, t in enumerate(pk):
            e = t + 1; stop = pk[i+1] if i + 1 < len(pk) else len(o)
            while e < stop and N[e, m] > fr: e += 1
            if (e - t) / f >= minlen: out.append(dict(t=t / f, off=e / f, midi=m + 21, conf=float(o[t])))
    return sorted(out, key=lambda n: n["t"])
if __name__ == "__main__":
    for n in range(1, 13):
        r = load(DATA / f"ref/gt{n:02d}.json")["notes"]; row = []
        for kind in ("di", "amp"):
            y, sr = sf.read(DATA / f"audio/gt{n:02d}_{kind}.wav"); y = y.mean(1) if y.ndim > 1 else y
            p = posteriors(y / (abs(y).max() + 1e-9), sr)
            best = max((score(r, decode(p, a, b))["note"]["f"], a, b) for a in (.3, .4, .5, .6) for b in (.2, .3))
            s = score(r, decode(p)); row.append(f"{kind}: note {s['note']} best {best}")
        print(n, len(r), *row, flush=True)
