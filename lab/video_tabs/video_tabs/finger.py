"""Pitches to strings and frets: the cheapest way a hand could play them, given what the camera saw.

State = (position of the index finger, string). A note costs reaching outside the hand's four-fret span; moving the
hand costs distance, less when there's time for it; slurs want one string. `see(t)` may add a cost per fret from video; a note's
`voice` says which string it sounded like.
"""
from functools import lru_cache
import numpy as np
from . import quick
from .notes import OPEN

TUNE = [0] * 6                                       # semitones each string is tuned away from standard, high e first (tuning.py; tab.join sets and resets it)
W = dict(shift=.32, hop=.18, reach=.9, slur=2.5, slide_stay=0.0, open=.55, high=.02, low=.0, time=.35, voice=1.2)


@lru_cache(4096)
def ways(notes, tune, nfret):
    """every way to play a chord, [(string, fret) or None per note], and as arrays [ways, notes] of strings and of frets, -1 for a note left out. notes: (pitch, its type), so that a fret is the kind of number it came from"""
    combos = [[]]
    for m, _ in notes: o = [(s, m - OPEN[s] - tune[s]) for s in range(6) if 0 <= m - OPEN[s] - tune[s] <= nfret]; combos = [c + [x] for c in combos for x in o if x[0] not in [y[0] for y in c if y]] or [c + [None] for c in combos]
    combos = combos[:400]; return combos, *(np.array([[x[k] if x else -1 for x in c] for c in combos], np.int64) for k in (0, 1))


def assign(ns, see=None, nfret=22, w=None, full=False):
    w = {**W, **(w or {})}
    P = np.arange(1, nfret - 2)                       # index-finger fret
    groups = []                                       # notes starting together are a chord
    for i, n in enumerate(ns):
        if groups and n["t"] - ns[groups[-1][0]]["t"] < .05: groups[-1].append(i)
        else: groups.append([i])
    D, back, choice, far, S0 = None, [], [], np.abs(P[:, None] - P[None]), None
    prev_t = None
    for g in groups:
        combos, S, F = ways(tuple((ns[i]["midi"], type(ns[i]["midi"])) for i in g), tuple(TUNE), nfret)
        vis = see(ns[g[0]]["t"]) if see else None
        heard = np.array([np.zeros(6) if ns[i].get("voice") is None else [w["voice"] * v for v in ns[i]["voice"][:6]] for i in g], float)      # what the string sounds like (tabnet.strings, log chances)
        C = quick.reaches(P, S, F, heard, np.zeros((0, 0)) if vis is None else np.ascontiguousarray(vis, float), w["open"], w["reach"], w["high"])
        if D is None: N = C; back.append(None)
        else:
            dt = max(.02, ns[g[0]]["t"] - prev_t)
            mv = w["shift"] * far * min(2.0, (w["time"] / dt) ** .5) + .25 * (far > 0)
            N, pa, qa = quick.moved(D, S0, S, mv, float(w["hop"]), float(w["slur"]) if ns[g[0]].get("how", "pick") in ("slide", "hammer", "pull") else 0., C)      # the best way before per (hand, way now), and the best hand before
            back.append((pa, qa))
        D = N; S0 = S; choice.append(combos); prev_t = ns[g[0]]["t"]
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
