"""Decoder settings on dev only, from cached posteriors.   python tune.py MODEL"""
import sys, pickle, itertools, numpy as np
from evaluate import *
from video_tabs import ear, bp as B

def post(a):
    k, m = a; c = DATA / f"cache/post_{m.replace('/', '_')}_{k}.pkl"
    if c.exists(): return k, pickle.loads(c.read_bytes())
    y, sr, r, sp = clip(k); p = {n: v.astype("float16") for n, v in ear.posteriors(y, sr, DATA / f"models/{m}.onnx").items()}
    q = B.posteriors(np.clip(y * .8, -1, 1), sr); p["bp"] = {n: q[n].astype("float16") for n in ("note", "onset")}
    c.write_bytes(pickle.dumps((p, r, sp))); return k, (p, r, sp)
def trial(a):
    k, d, cfgs = a; return [score(d[1], ear.decode(d[0], **c), span=d[2])["note"] for c in cfgs]
def sweep(D, cfgs, ex):
    S = list(ex.map(trial, [(k, d, cfgs) for k, d in D.items()])); G = [group(k) for k in D]; out = []
    for i, c in enumerate(cfgs):
        g = {}
        for x, s in zip(G, S): g.setdefault(x, []).append([s[i][z] for z in "prf"])
        g = {x: np.mean(v, 0) for x, v in g.items()}; out.append((np.mean([v[2] for v in g.values()]), c, g))
    return sorted(out, key=lambda x: -x[0])
if __name__ == "__main__":
    with ProcessPoolExecutor(4) as ex:
        for m in sys.argv[1:]:
            D = dict(ex.map(post, [(k, m) for k in DEV]))
            A = [dict(on=o, soft=s, held=h, fr=f) for o in (.4, .5, .6, .7) for s in (.4, .5, .7) for h in (.8, .9) for f in (.25, .35)]
            Bp = [dict(on=o, held=h, again=.07, w=w) for w in (.3, .5, .7) for o in (.4, .5, .55, .6, .65) for h in (.7, .8)]
            for name, C in (("alone", A), ("with basic-pitch", Bp)):
                for f, c, g in sweep(D, C, ex)[:2]: print(f"{m} {name:18s} {f:.3f}", c, " ".join(f"{x} {v[0]:.2f}/{v[1]:.2f}={v[2]:.3f}" for x, v in g.items()), flush=True)
