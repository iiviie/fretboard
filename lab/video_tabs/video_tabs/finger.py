"""Pitches to strings and frets: the cheapest way a hand could play them, given what the camera saw.

State = (position of the index finger, string). A note costs reaching outside the hand's four-fret span; moving the
hand costs distance, less when there's time for it; slurs want one string. `see(t)` may add a cost per fret from video; a note's
`voice` says which string it sounded like.
"""
import numpy as np
from .notes import OPEN

TUNE = [0] * 6                                       # semitones each string is tuned away from standard, high e first (tuning.py; tab.join sets and resets it)
W = dict(shift=.32, hop=.18, reach=.9, slur=2.5, slide_stay=0.0, open=.55, high=.02, low=.0, time=.35, voice=1.2)


def assign(ns, see=None, nfret=22, w=None, full=False):
    w = {**W, **(w or {})}
    P = np.arange(1, nfret - 2)                       # index-finger fret
    groups = []                                       # notes starting together are a chord
    for i, n in enumerate(ns):
        if groups and n["t"] - ns[groups[-1][0]]["t"] < .05: groups[-1].append(i)
        else: groups.append([i])
    D, back, choice = None, [], []
    prev_t = None
    for g in groups:
        opts = []
        for i in g:
            o = [(s, ns[i]["midi"] - OPEN[s] - TUNE[s]) for s in range(6) if 0 <= ns[i]["midi"] - OPEN[s] - TUNE[s] <= nfret]
            opts.append(o)
        combos = [[]]
        for o in opts: combos = [c + [x] for c in combos for x in o if x[0] not in [y[0] for y in c if y]] or [c + [None] for c in combos]
        combos = combos[:400]
        C = np.zeros((len(P), len(combos)))
        vis = see(ns[g[0]]["t"]) if see else None
        for j, c in enumerate(combos):
            for i, x in zip(g, c):
                if x is None: C[:, j] += 5; continue
                s, f = x
                if ns[i].get("voice") is not None: C[:, j] -= w["voice"] * ns[i]["voice"][s]  # what the string sounds like (tabnet.strings, log chances)
                if f == 0: C[:, j] += w["open"]
                else:
                    d = np.maximum(P - f, 0) + np.maximum(f - (P + 3), 0)
                    C[:, j] += w["reach"] * d + w["high"] * f + .05 * (f - P == 3)
                if vis is not None: C[:, j] += vis[s, f]
            fr = [x[0] for x in c if x]
            if len(fr) > 1: C[:, j] += .3 * (max(fr) - min(fr) + 1 - len(fr))
        if D is None: N = C; back.append(None)
        else:
            dt = max(.02, ns[g[0]]["t"] - prev_t)
            mv = w["shift"] * np.abs(P[:, None] - P[None]) * min(2.0, (w["time"] / dt) ** .5) + .25 * (P[:, None] != P[None])
            H = np.zeros((D.shape[1], len(combos))); how = ns[g[0]].get("how", "pick")
            for a, ca in enumerate(choice[-1]):
                for b, cb in enumerate(combos):
                    xa, xb = [x[0] for x in ca if x], [x[0] for x in cb if x]
                    if not xa or not xb: continue
                    h = min(abs(x - y) for x in xa for y in xb)
                    H[a, b] = w["hop"] * h + (w["slur"] if how in ("slide", "hammer", "pull") and h else 0)
            Q = D[:, :, None] + H[None]                      # (P, a, b)
            qa = Q.argmin(1); q = Q.min(1)                   # best previous combo per (P, b)
            T = q[:, None, :] + mv[:, :, None]               # (P0, P1, b)
            pa = T.argmin(0); N = T.min(0) + C
            back.append((pa, qa))
        D = N; choice.append(combos); prev_t = ns[g[0]]["t"]
    if D is None: return ns
    total = float(D.min()); p, b = np.unravel_index(D.argmin(), D.shape); out = [dict(n) for n in ns]
    for k in range(len(groups) - 1, -1, -1):
        for i, x in zip(groups[k], choice[k][b]):
            if x: out[i].update(string=x[0], fret=x[1], pos=int(P[p]))
            else: out[i].update(string=None, fret=None)
        if back[k]: pa, qa = back[k]; p0 = pa[p, b]; p, b = p0, qa[p0, b]
    return (out, total) if full else out


def tidy(ns):
    """slurs as they can be played: only from a note just before on the same string, named by its direction; no slide from or to an open string"""
    last = {}; out = []
    for n in sorted(ns, key=lambda n: n["t"]):
        n = dict(n); s = n.get("string"); q = last.get(s)
        if s is not None and n.get("how") in ("hammer", "pull", "slide"):
            if q is None or q["fret"] is None or n["t"] - max(q["t"], min(q.get("off", q["t"]), n["t"])) > .12 or n["t"] - q["t"] > 2. or q["fret"] == n["fret"]: n["how"] = "pick"
            elif n["how"] != "slide" or 0 in (q["fret"], n["fret"]): n["how"] = "hammer" if n["fret"] > q["fret"] else "pull"
        if s is not None: last[s] = n
        out.append(n)
    return out
