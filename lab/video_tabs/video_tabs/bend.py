"""Bends. The ears name one pitch per note, so a string pushed up a whole step comes out as the note it arrives at, or as two notes at once, and lands on a wrong string and fret.
Here the pitch is followed finely (every 5 ms, a tenth of a semitone) around every heard note: a bend starts on the fret that is pressed and climbs smoothly by one to three semitones;
a slide takes the same way in steps, one per fret, and a hammer-on in a single leap; vibrato does not get far. And most of the climb comes after the string is struck: a note struck or hammered on
after a lower one has its pitch at once. What this has been shown to do: it finds the four marked bends of one filmed clip (killshot), on which it was built, and puts three on the right fret, and harms nothing it was tried on: 78 labelled licks and 20 takes of player 3
(there the ears name the pressed fret already), 4,500 notes of GuitarSet solos (no slide written as a bend). Limits set on half of IDMT-SMT-Guitar's dataset2 (exp_bend.py)."""
import numpy as np
from bisect import bisect_left, bisect_right
from functools import lru_cache

SR, HOP, N, STEP = 22050, 110, 1024, .1                     # 5 ms, 46 ms windows, tenths of a semitone
LEAD = .13                                                  # the path starts this long before the attack that was heard
LIM = dict(rise=.8, most=3.4, slow=.035, long=.7, even=.13, touch=.045, hold=.13, left=.6, stairs=1.05)


def slower(y, sr):
    """sound at 22.05 kHz. From 44.1, which is all the pipeline has, by scipy's resample_poly written out: importing scipy.signal takes longer than finding all bends"""
    if sr == SR: return y
    if sr != 2 * SR: from math import gcd; from scipy.signal import resample_poly; g = gcd(int(sr), SR); return resample_poly(y, SR // g, int(sr) // g)
    h = np.sinc(np.arange(-20, 21) / 2) * np.kaiser(41, 5.); return np.convolve(y, (h / h.sum()).astype(y.dtype))[20:20 + len(y):2]


def ready(y, sr):
    """mono sound -> (magnitudes [frames, bins], frames a second)"""
    y = slower(np.asarray(y, "float32"), sr); y = np.pad(y, (N // 2, N))
    X = np.lib.stride_tricks.sliding_window_view(y[:-1], N)[::HOP]; w = np.hanning(N).astype("float32"); M = np.empty((len(X), 2 * N + 1), "float32")
    for k in range(0, len(X), 256): np.abs(np.fft.rfft(X[k:k + 256] * w, 4 * N), out=M[k:k + 256])
    return M


def smoothest(S, k, pay):
    """the column in every frame of S [frames, columns] on the best way through it, which moves at most k columns a frame and pays `pay` for each"""
    n, m = S.shape; I = np.arange(m) + np.arange(2 * k + 1)[:, None]; pay = (pay * np.abs(np.arange(-k, k + 1)))[:, None].astype(S.dtype); D = np.full(m + 2 * k, -np.inf, S.dtype); D[k:k + m] = S[0]; back = np.zeros((n, m), int); J = np.arange(m)
    for t in range(1, n): Q = D[I]; Q -= pay; z = Q.argmax(0); back[t] = J + z - k; D[k:k + m] = Q[z, J] + S[t]
    i = int(D[k:k + m].argmax()); path = np.zeros(n, int)
    for t in range(n - 1, -1, -1): path[t] = i; i = back[t, i]
    return path


def follow(M, t, midi, long, below=3.6, above=3.6):
    """(pitch every 5 ms from the attack on, how clearly it stands out 0..1): the smoothest strong line of harmonics near the heard note"""
    a = max(0, int(round((t - LEAD) * SR / HOP))); b = min(len(M), a + int(long * SR / HOP)); X = M[a:b]
    if len(X) < 8: return None
    p = np.arange(midi - below, midi + above + 1e-6, STEP); f = 440 * 2 ** ((p - 69) / 12) * 4 * N / SR; S = np.zeros((len(X), len(p)), "float32"); X = np.sqrt(X); X = X / (np.percentile(X, 99.5) + 1e-9)
    for h, w in enumerate((1., 1., .8, .6, .45, .35), 1):
        q = f * h; ok = q < X.shape[1] - 2; i = q[ok].astype(int); r = (q[ok] - i).astype("float32"); S[:, ok] += w * (X[:, i] * (1 - r) + X[:, i + 1] * r)
    S -= .25 * S.mean(1, keepdims=True); path = smoothest(S, 4, .06)                                                    # at most .4 semitones in 5 ms, and every tenth costs a little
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


def fine(y, sr, t, base, top, at, tune, N=512, hop=55):
    """the way up once more, every 2.5 ms in 23 ms windows, by the second to sixth harmonic: short enough to see a finger rest on a fret"""
    i, j = max(0, int((t - .12) * sr) - N), int((t + at + .08) * sr) + N; x = slower(np.asarray(y[i:j], float), sr); k = np.arange(0, len(x) - N, hop)
    if len(k) < 8: return np.zeros(0)
    X = np.sqrt(np.abs(np.fft.rfft(np.stack([x[a:a + N] for a in k]) * np.hanning(N), 8 * N))); X = X / (X.max(1, keepdims=True) + 1e-9); p = np.arange(base - .6, top + .61, .05); f = 440 * 2 ** ((p + tune - 69) / 12) * 8 * N / SR; S = np.zeros((len(X), len(p)))
    for h, v in ((1, .5), (2, 1), (3, 1), (4, 1), (5, .8), (6, .6)):
        q = f * h; ok = q < X.shape[1] - 2; a = q[ok].astype(int); r = q[ok] - a; S[:, ok] += v * (X[:, a] * (1 - r) + X[:, a + 1] * r)
    return p[smoothest(S, 6, .03)]


def stairs(x, base, top):
    """how much of the way up is spent resting on the frets in between, against a steady climb (1): a slide 1.3-2.3, a bend .5-.9. 0 where there is no fret in between"""
    way = x[(x > base + .35) & (x < top - .35)]; mid = np.arange(base + 1, top)
    if not len(mid) or len(way) < 3: return 0.
    return float((np.min(np.abs(way[:, None] - mid[None]), 1) < .2).mean() / (.4 * len(mid) / (top - base - .7)))


@lru_cache
def upper(sr, n):
    """what scipy's butter(4, [2000, 8000], "band") does to each frequency of a piece of n samples: poles of the low-pass, moved to the band, then to the unit circle"""
    lo, hi = (2 * np.tan(np.pi * f / sr) for f in (2000, min(8000, sr * .45))); p = np.exp(1j * np.pi * (2 * np.arange(4) + 5) / 8) * (hi - lo) / 2; d = np.sqrt(p * p - lo * hi); p = np.concatenate([p + d, p - d]); z = np.exp(2j * np.pi * np.arange(n // 2 + 1) / n)
    return ((hi - lo) ** 4 * 2 ** 4 / np.prod(2 - p)).real * (z * z - 1) ** 4 / np.prod(z[:, None] - (2 + p) / (2 - p), 1)


def struck(y, sr, t):
    """was a string struck here? The upper part of the sound (2-8 kHz) jumps, whatever the pitches do"""
    a, b = max(0, int((t - .08) * sr)), int((t + .07) * sr); x = np.asarray(y[a:b], float); n = 4 * int(.15 * sr); x = np.fft.irfft(np.fft.rfft(x, n) * upper(sr, n), n)[:len(x)]; c = int(t * sr) - a; w = int(.025 * sr); e = lambda i: float(np.mean(x[max(0, i):i + w] ** 2)) + 1e-12
    return 10 * np.log10(max(e(c - w // 2), e(c), e(c + w // 2)) / e(c - 2 * w)) > 5.


def find(ns, y, sr, lim=LIM):
    """notes with their bends written as such: midi = the fret pressed, peak = the pitch reached, how = "bend"; notes that were only the way up or back are gone. Chords are left alone."""
    pad = int(LEAD * sr) + 1; y = np.concatenate([np.zeros(pad, "float32"), np.asarray(y, "float32")]); ns = [dict(n, t=n["t"] + pad / sr, off=n["off"] + pad / sr) for n in ns]          # so that a bend at the very start has a before
    M = ready(y, sr); ns = sorted(ns, key=lambda n: n["t"]); tune = tuning(M, ns); gone = set(); at = [n["t"] for n in ns]; around = lambda t, a, b: ((j, ns[j]) for j in range(bisect_left(at, t - a - .01), bisect_right(at, t + b + .01)))
    for i, n in enumerate(ns):
        if i in gone: continue
        mates = [j for j, m in around(n["t"], .06, .06) if j != i and j not in gone and abs(m["t"] - n["t"]) < .06]
        if any(abs(ns[j]["midi"] - n["midi"]) > 3 for j in mates) or len(mates) > 2: continue                                 # a chord: other strings sound along, their harmonics would lead the line astray
        later = [m["t"] for j, m in around(n["t"], 0, .8) if j > i and j not in gone and m["t"] - n["t"] >= .06 and abs(m["midi"] - n["midi"]) > 3]; end = min([n["t"] + .8, max(n["off"], n["t"] + .25) + .1, *later])
        r = follow(M, n["t"], n["midi"], end - n["t"] + LEAD); s = None if r is None else judge(r[0], tune, lim)
        if s is None: continue
        base, top = int(round(s["start"])), int(round(s["top"]))
        if top <= base or base > n["midi"] or top < n["midi"] or base < 40: continue                                                       # another string's line
        # the ears learned bends as the note arrived at, struck at the attack; the end of a slide or a hammer-on they hear when it comes
        early = max([n["midi"], *(ns[j]["midi"] for j in mates)]); after = [m for j, m in around(n["t"], 0, s["at"] + .15) if j not in gone and .06 <= m["t"] - n["t"] <= s["at"] + .15 and base < m["midi"] <= top + 1]
        if n.get("how") in ("slide", "hammer", "pull") or early <= base and n.get("how") != "bend" or after and early < top or top - base == 1 and early <= base: continue
        if top - base > 1 and stairs(fine(y, sr, n["t"], base, top, s["at"], tune), base, top) > lim["stairs"]: continue            # it rests on the frets in between: a slide
        n.update(midi=base, peak=top, how="bend"); n.pop("string", None); n.pop("fret", None)
        for j, m in around(n["t"], .06, max(0, s["at"]) + .12):                                                                                            # the same string on its way: heard again a fret or two higher, or on the way back
            if j != i and n["t"] - .06 < m["t"] < n["t"] + s["at"] + .12 and base <= m["midi"] <= top and (j in mates or m["midi"] > base) and (j in mates or not struck(y, sr, m["t"])): gone.add(j); n["off"] = max(n["off"], m["off"]); n["conf"] = max(n.get("conf", 0), m.get("conf", 0))
    return [dict(n, t=n["t"] - pad / sr, off=n["off"] - pad / sr) for i, n in enumerate(ns) if i not in gone]
