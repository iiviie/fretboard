"""Frozen settings on the held-out clips. Run once per candidate.   python final.py MODEL"""
import sys
from tune import *
S = {"ear alone": dict(on=.6, soft=.5, held=.9, again=.12), "ear + basic-pitch": dict(on=.6, held=.8, again=.07, w=.7), "basic-pitch, our decoder": dict(on=.7, held=.8, again=.07, w=1.)}
if __name__ == "__main__":
    m = sys.argv[1]
    with ProcessPoolExecutor(4) as ex:
        D = dict(ex.map(post, [(k, m) for k in TEST]))
        for n, c in S.items():
            f, _, g = sweep(D, [c], ex)[0]; print(f"{n:26s} {f:.3f}", " ".join(f"{x} {v[0]:.2f}/{v[1]:.2f}={v[2]:.3f}" for x, v in g.items()), flush=True)
    table(["bp.7", "salience"], TEST)
