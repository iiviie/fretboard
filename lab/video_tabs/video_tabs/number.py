"""Which fret is which, from everything known: the dots, the ends of the board, the hands, and how well the heard notes can be played there."""
import numpy as np
from . import count, frets, eye, watch
W = dict(marks=1.59, any=1.12, ladder=24.14, ends=.28, cost=1.14, known=1.44, wood=0., eye=1.12); SCALE = 2.5     # learned from 96 reel necks (52 of them read blind first) and 30 lesson clips with known numbers (fit_trust.py); left out, over three draws: 88-89 of 96 and 29-30 of 30 right
NECK = .72; SURE = .9; STEEP = 2.5                                         # below NECK the ladder is no neck; from SURE on 34 of 35 necks were right that nobody had seen before; seen from beside the head (perspective above STEEP) 2 of the 4 it called sure were wrong: numbered, but never sure


def eye_off(law, votes, cap=1.):
    """how far our own eye's frames (find.votes) are from this numbering, 0..2: a frame three frets off is no stronger evidence than one that is one fret off, both misread the neck"""
    e = []; n = np.arange(-14, 40); X = count.law(law, n); g = np.isfinite(X); o = np.argsort(X[g])
    for _, _, x, q in votes or []: e.append(min(cap, abs(float(np.median(q - np.interp(x, X[g][o], n[g][o]))))))
    return 2 * float(np.mean(e)) if e else cap


TWICE = .5                                                               # in octaves: halfway between the right spacing and half or double of it


def astray(law, votes):
    """Does our own eye see the wires of this neck much closer together, or further apart, than this ladder has them? It may misread the number of a fret, but not how many lie between two places: on 180 necks with known numbers
    the two spacings agree within a seventh on nine of ten. A blurred wire shows two edges, and a ladder that takes both for wires is off by a whole octave. Three of four frames must say so, and three must speak"""
    n = np.arange(-14, 40); X = count.law(law, n); g = np.isfinite(X); o = np.argsort(X[g]); e = []
    for _, _, x, q in votes or []:
        r = np.interp(x, X[g][o], n[g][o]); k = abs(np.polyfit(q, r, 1)[0]) if np.ptp(q) > 1 and np.ptp(r) > 0 else 0.
        if k > 0: e.append(np.log2(k))
    return len(e) >= 3 and bool(np.percentile(np.sign(np.median(e)) * np.array(e), 25) > TWICE)


def features(d, ns, pic, most=16):
    """[dict]: one per way to number the neck"""
    if abs(d["strip"].shape[1] - 1000) > 2: raise ValueError("an old study: its strip is %d pixels wide, not 1000" % d["strip"].shape[1])
    side = eye.bridge_side(d); v = eye.pairs(d); C = count.read(pic); up = lambda p: np.sign(p[1] - p[0]); votes = d.get("eye"); off = {p: astray(p, votes) for p in {c[2][:3] for c in C}}; C = [c for c in C if not off[c[2][:3]]] or C
    if abs(side) > .3: C = [c for c in C if up(c[2]) == np.sign(side)] or C
    if v is not None and abs(side) > .3:
        a, b = v if side > 0 else v[::-1]
        def sits(p): x = lambda n: float(frets.law(p, n)) * up(p); return x(1) <= a * up(p) + 5 and a * up(p) < x(20) and b * up(p) > x(13)   # hand on the neck, picking past the 13th
        C = [c for c in C if sits(c[2])] or C
    early = lambda c: -W["marks"] * c[0] - W["ladder"] * c[1] - W["ends"] * c[3]["ends"] + W["eye"] * eye_off(c[2], votes); C = sorted(C, key=early)[:most]     # only the best of what is known without the hands are looked at further
    lean = frets.profile(d["strip"], True)[1]; ed = frets.edges(d["strip"], lean); near = None if v is None or abs(side) <= .3 else (v[0] if side > 0 else v[1],) * 2; o = []
    for z, lad, p, i in C:
        h = eye.hand_at(d, p); known = np.mean([not np.isnan(h[min(len(h) - 1, int(n["t"] * watch.FPS))][0]) for n in ns]) if ns else 0.; cost = eye.bill(ns, eye.seer(h))[0] if ns else 0.
        o.append(dict(law=p, hand=h, marks=z, ladder=lad, ends=i["ends"], any=i["any"], cost=cost, known=known, wood=frets.not_board(d["strip"], p, lean, ed, near) if near else 0., run=i["run"], cells=i["cells"], eye=eye_off(p, votes)))
    return o


def total(f, w=W): return w["cost"] * f["cost"] + w["known"] * (1 - f["known"]) + w["wood"] * f["wood"] - w["marks"] * f["marks"] - w["ladder"] * f["ladder"] - w["ends"] * f["ends"] - w["any"] * f["any"] + w.get("eye", 0.) * f.get("eye", 1.5)


def chances(totals):
    """how likely each numbering is, given that one of them is right"""
    z = -SCALE * np.asarray(totals, float); p = np.exp(z - z.max()); return p / p.sum()
