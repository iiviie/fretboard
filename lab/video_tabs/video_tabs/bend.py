"""Bends. The ears name one pitch per note, so a string pushed up a whole step comes out as the note it arrives at, or as two notes at once, and lands on a wrong string and fret.
Here the pitch is followed finely (every 5 ms, a tenth of a semitone) around every heard note: a bend starts on the fret that is pressed and climbs smoothly by one to three semitones;
a slide takes the same way in steps, one per fret, and a hammer-on in a single leap; vibrato does not get far. And most of the climb comes after the string is struck: a note struck or hammered on
after a lower one has its pitch at once (without this rule 13 of 98 labelled licks and takes lost a note and none won one). Limits set on half of IDMT-SMT-Guitar's dataset2 (exp_bend.py)."""
import numpy as np
from scipy.signal import resample_poly

SR, HOP, N, STEP = 22050, 110, 1024, .1                     # 5 ms, 46 ms windows, tenths of a semitone
LEAD = .13                                                  # the path starts this long before the attack that was heard
LIM = dict(rise=.8, most=3.4, slow=.035, long=.7, even=.13, touch=.045, hold=.13, left=.6)


def ready(y, sr):
    """mono sound -> (magnitudes [frames, bins], frames a second)"""
    from math import gcd
    g = gcd(int(sr), SR); y = np.asarray(y, "float32"); y = y if sr == SR else resample_poly(y, SR // g, int(sr) // g); y = np.pad(y, (N // 2, N))
    i = np.arange(0, len(y) - N, HOP); w = np.hanning(N).astype("float32"); return np.concatenate([np.abs(np.fft.rfft(y[a:a + 4000 * HOP + N][np.arange(min(4000, len(i) - k))[:, None] * HOP + np.arange(N)] * w, 4 * N)).astype("float32") for k, a in ((k, i[k]) for k in range(0, len(i), 4000))])


def follow(M, t, midi, long, below=3.6, above=3.6):
    """(pitch every 5 ms from the attack on, how clearly it stands out 0..1): the smoothest strong line of harmonics near the heard note"""
    a = max(0, int(round((t - LEAD) * SR / HOP))); b = min(len(M), a + int(long * SR / HOP)); X = M[a:b]
    if len(X) < 8: return None
    p = np.arange(midi - below, midi + above + 1e-6, STEP); f = 440 * 2 ** ((p - 69) / 12) * 4 * N / SR; S = np.zeros((len(X), len(p)), "float32"); X = np.sqrt(X); X = X / (np.percentile(X, 99.5) + 1e-9)
    for h, w in enumerate((1., 1., .8, .6, .45, .35), 1):
        q = f * h; ok = q < X.shape[1] - 2; i = q[ok].astype(int); r = (q[ok] - i).astype("float32"); S[:, ok] += w * (X[:, i] * (1 - r) + X[:, i + 1] * r)
    S -= .25 * S.mean(1, keepdims=True); k = 4; D = S[0].copy(); back = np.zeros((len(S), len(p)), int); J = np.arange(-k, k + 1); pay = .06 * np.abs(J)   # at most .4 semitones in 5 ms, and every tenth costs a little
    for n in range(1, len(S)):
        Q = np.full((len(J), len(p)), -np.inf, "float32")
        for z, j in enumerate(J): lo, hi = max(0, -j), min(len(p), len(p) - j); Q[z, lo:hi] = D[lo + j:hi + j] - pay[z]
        z = Q.argmax(0); back[n] = np.arange(len(p)) + J[z]; D = Q[z, np.arange(len(p))] + S[n]
    i = int(D.argmax()); path = np.zeros(len(S), int)
    for n in range(len(S) - 1, -1, -1): path[n] = i; i = back[n, i] if n else i
    top = S[np.arange(len(S)), path]; return p[path], np.clip(top / (S.max(1) + 1e-6), 0, 1)


def shape(x, tune=0., stay=.07):
    """what a pitch path does: dict(start: the last steady pitch before the climb, top: the highest pitch held for `stay` seconds (vibrato does not hold it), rise, took (s from a fifth to four fifths of the way),
    even (0 on the frets .. .25 a steady climb), at (s, when it is up))"""
    dt = HOP / SR; x = np.convolve(np.pad(x, 2, mode="edge"), np.ones(5) / 5, "valid") - tune; n, q = int(stay / dt), int(.04 / dt)
    if len(x) < n + q + 2: return None
    run = np.array([x[i:i + n].min() for i in range(len(x) - n)]); top = float(run[int(LEAD / dt * .6):].max()) if len(run) > LEAD / dt * .6 else float(run.max()); j = int(np.flatnonzero(run >= top - .15)[0]); start = i0 = None
    for i in range(max(0, j - q), -1, -1):
        w = x[i:i + q]
        if np.ptp(w) < .16 and w.mean() < top - .5: start, i0 = float(np.median(w)), i; break
    if start is None: return dict(start=float(np.median(x[:q])), top=top, rise=0., took=0., even=0., at=0.)
    rise = top - start; up = x[i0:j + n]; lo = np.flatnonzero(up <= start + .2 * rise); lo = lo[-1] if len(lo) else 0; hi = np.flatnonzero(up[lo:] >= start + .8 * rise); hi = lo + (hi[0] if len(hi) else len(up) - lo - 1); way = up[lo:hi + 1] - start
    z = min(len(x) - 1, int((LEAD + .03) / dt)); return dict(start=start, top=top, rise=rise, left=top - float(x[z]), took=(hi - lo) * dt, even=float(np.abs(way - np.round(way)).mean()) if len(way) else 0., at=(i0 + hi) * dt - LEAD)


def tuning(M, ns):
    """how far the guitar is from concert pitch, in semitones, by its steady notes"""
    v = []
    for n in ns[:80]:
        r = follow(M, n["t"], n["midi"], LEAD + min(.35, max(.12, n["off"] - n["t"])), .8, .8)
        if r is not None and np.ptp(r[0][30:]) < .35: v.append(np.median(r[0][30:]) - n["midi"])
    return float(np.median(v)) if len(v) >= 5 else 0.


def judge(x, tune=0., lim=LIM):
    """the shape of a bend, or None. A whole step up need only be held for a moment; half a step must stay, or it is vibrato"""
    for stay, a, b in ((lim["touch"], 1.4, lim["most"]), (lim["hold"], lim["rise"], 1.4)):
        s = shape(x, tune, stay)
        if s is not None and a <= s["rise"] < b and lim["slow"] <= s["took"] <= lim["long"] and s["left"] >= lim["left"] and (s["rise"] < 1.3 or s["even"] >= lim["even"]): return s
    return None


def find(ns, y, sr, lim=LIM):
    """notes with their bends written as such: midi = the fret pressed, peak = the pitch reached, how = "bend"; notes that were only the way up or back are gone. Chords are left alone."""
    M = ready(y, sr); ns = sorted((dict(n) for n in ns), key=lambda n: n["t"]); tune = tuning(M, ns); gone = set()
    for i, n in enumerate(ns):
        if i in gone: continue
        mates = [j for j, m in enumerate(ns) if j != i and j not in gone and abs(m["t"] - n["t"]) < .06]
        if any(abs(ns[j]["midi"] - n["midi"]) > 3 for j in mates) or len(mates) > 2: continue                                 # a chord: other strings sound along, their harmonics would lead the line astray
        later = [m["t"] for j, m in enumerate(ns) if j > i and j not in gone and m["t"] - n["t"] >= .06 and abs(m["midi"] - n["midi"]) > 3]; end = min([n["t"] + .8, max(n["off"], n["t"] + .25) + .1, *later])
        r = follow(M, n["t"], n["midi"], end - n["t"] + LEAD); s = None if r is None else judge(r[0], tune, lim)
        if s is None: continue
        base, top = int(round(s["start"])), int(round(s["top"]))
        if top <= base or base > n["midi"] or top < n["midi"]: continue                                                       # another string's line
        # the ears learned bends as the note arrived at, struck at the attack; the end of a slide or a hammer-on they hear when it comes
        early = max([n["midi"], *(ns[j]["midi"] for j in mates)]); after = [m for j, m in enumerate(ns) if j not in gone and .06 <= m["t"] - n["t"] <= s["at"] + .15 and base < m["midi"] <= top + 1]
        if n.get("how") in ("slide", "hammer", "pull") or early <= base and n.get("how") != "bend" or after and early < top or top - base == 1 and early <= base: continue
        n.update(midi=base, peak=top, how="bend"); n.pop("string", None); n.pop("fret", None)
        for j, m in enumerate(ns):                                                                                            # the same string on its way: heard again a fret or two higher, or on the way back
            if j != i and n["t"] - .06 < m["t"] < n["t"] + s["at"] + .12 and base <= m["midi"] <= top and (j in mates or m["midi"] > base): gone.add(j); n["off"] = max(n["off"], m["off"]); n["conf"] = max(n.get("conf", 0), m.get("conf", 0))
    return [n for i, n in enumerate(ns) if i not in gone]
