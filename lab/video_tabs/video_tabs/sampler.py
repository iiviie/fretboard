"""The generated player on real strings: recorded single notes (make_strings.py) played back at a moving speed.

A bend, slide, scoop or vibrato is the same recorded note read faster or slower; a hammer-on or pull-off either carries on with
the ringing note at the new pitch or fades into another recording without its pick. Same events in, same labels out as
synth.render. Why: a separator does not take the waveguide strings for a guitar at all (-70 dB left), these it does.
"""
import numpy as np
from functools import lru_cache
from .synth import FS, SR, HOP, CTL, OPEN, PICK, HAMMER, PULL, SLIDE, DEAD, amp, play
from .notes import DATA


@lru_cache(1)
def library():
    z = np.load(DATA / "strings.npz"); return {k: z[k] for k in z.files}


def pickone(r, B, s, m, kinds, who):
    """a recording from this string (else a neighbour), as near in pitch as there is"""
    ok = np.isin(B["kind"], kinds) & (B["who"] == who) if who else np.isin(B["kind"], kinds)
    c = np.flatnonzero(ok); d = np.abs(B["midi"][c] - m) + 2.5 * np.abs(B["string"][c] - s) + r.uniform(0, 1.6, len(c)); i = c[d.argmin()]
    return B["audio"][B["edge"][i]:B["edge"][i + 1]].astype("float32") / 32000, float(B["pitch"][i])


def read(x, pos):
    """cubic interpolation, silence past the end"""
    k = np.floor(pos).astype(int); u = (pos - k).astype("float32"); k = np.clip(k, 1, len(x) - 3); a, b, c, d = x[k - 1], x[k], x[k + 1], x[k + 2]
    v = b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a))); return np.where(pos < len(x) - 3, v, 0)


def render(r, ev, T, k):
    B = library(); n = int(T * FS); nc = n // CTL + 2; ct = np.arange(nc) * CTL / FS
    whos = sorted(set(B["who"])); who = str(r.choice(whos)); tune = r.uniform(-.3, .3) * r.choice([.3, 1]); drop = int(r.choice([0, 0, 0, 0, 0, -1, -2])); low = -2 if r.random() < .12 else 0
    if k == 0 and r.random() < .5: drop = 0
    sus = [q for q in ("open", "vib") if (B["kind"] == q).any()]; sus = ["open"] if "open" in sus and r.random() < .8 else sus
    mixd = np.zeros(n + 8, "float32"); notes = []; F = n * SR // FS // HOP + 1; pitch = np.zeros((6, F), "float32"); noise = 10 ** (-r.uniform(55, 80) / 20)
    fi = np.minimum((np.arange(F) * HOP * 2 / CTL).astype(int), nc - 1); fade0 = r.uniform(.01, .05); bright = r.uniform(-4, 4)
    for st in range(6):
        es = []
        for e in sorted((dict(e) for e in ev if e["s"] == st and 0 <= e["t"] < T - .1), key=lambda e: e["t"]):
            if es and e["t"] - es[-1]["t"] < .04: continue
            if es: es[-1]["off"] = min(es[-1]["off"], e["t"])
            es.append(e)
        if not es: continue
        off_ = tune + drop + (low if st == 5 else 0) + r.normal(0, .03); prev = None; voice = np.zeros(n + 8, "float32"); level = r.uniform(.8, 1.2)
        for i, e in enumerate(es):
            nx = es[i + 1] if i + 1 < len(es) else None; carry = nx is not None and nx["kind"] in (HAMMER, PULL, SLIDE) and nx["t"] - e["off"] < .03
            a = int(e["t"] * FS); zz = int(nx["t"] * FS) if nx else n; z = zz if carry else min(zz, int(e["off"] * FS)); u = np.arange(max(1, (zz - a) // CTL + 2)) * CTL / FS; q = np.full(len(u), float(e["m"]))
            if "scoop" in e: dp, ln = e["scoop"]; q += dp * np.clip(1 - u / ln, 0, 1)
            if "bend" in e: x, y = zip(*e["bend"]); c = np.interp(u, x, y); w = 41; q += np.convolve(np.pad(c, w // 2, mode="edge"), np.ones(w) / w, "valid")
            if "vib" in e: d0, hz, dep = e["vib"]; q += min(dep, .5) * np.clip((u - d0) * 5, 0, 1) * (.5 - .5 * np.cos(2 * np.pi * hz * (u - d0))) * (u > d0)
            if "fall" in e: d, ln = e["fall"]; q -= d * np.clip((u - (e["off"] - e["t"] - ln)) / ln, 0, 1)
            if nx is not None and nx["kind"] == SLIDE and carry:  # on the way to the next note, over the frets
                d = min(r.uniform(.03, .13), .6 * (nx["t"] - e["t"])); w = u > nx["t"] - e["t"] - d; x = np.clip((u[w] - (nx["t"] - e["t"] - d)) / d, 0, 1); y = (nx["m"] - e["m"]) * x ** r.uniform(.7, 1.4)
                q[w] += np.convolve(np.pad(np.round(y - .3 * np.sign(y)) * .75 + y * .25, 6, mode="edge"), np.hanning(13) / np.hanning(13).sum(), "valid") if w.any() else 0
            m = z - a
            if m < 40: continue
            legato = e["kind"] in (HAMMER, PULL, SLIDE) and prev is not None and prev["end"] >= a - 40
            if legato and (e["kind"] == SLIDE or r.random() < .5):      # the same ringing note goes on
                x, p0, pos0, g0 = prev["x"], prev["p0"], prev["pos"], prev["g"]
                bump = 1 + (r.uniform(.05, .6) if e["kind"] != SLIDE else 0) * np.exp(-np.arange(m) / (FS * .08))
            else:
                kinds = ["pm"] if e.get("pm") else sus
                x, p0 = pickone(r, B, st, e["m"] + drop, kinds, who); bump = 1.; pos0 = 0.; g0 = e["vel"] * level
                if legato:                                               # another recording, its pick left out
                    pos0 = r.uniform(.02, .06) * FS; g0 = prev["g"] * r.uniform(.6, 1.1)
                    amp0 = np.abs(x[int(pos0):int(pos0) + 1500]).max() + 1e-6; g0 *= min(1.5, prev["last"] / amp0) if prev["last"] > .02 else 1.
            rate = 2 ** ((np.interp(np.arange(m) / CTL, np.arange(len(q)), q) + off_ - p0) / 12); pos = pos0 + np.concatenate([[0], np.cumsum(rate)[:-1]])
            y = read(x, pos) * g0 * bump; env = np.ones(m, "float32")
            if e.get("pm") and r.random() < .5: env *= np.exp(-np.arange(m) / FS * 6.9 / (e["pm"] * 3))
            if e["kind"] == DEAD: env *= np.exp(-np.arange(m) / FS * 6.9 / r.uniform(.03, .07)); y = y + r.normal(size=m) * .05 * env
            if legato: k0 = min(m, int(.003 * FS)); env[:k0] *= np.linspace(0, 1, k0)
            y = (y * env).astype("float32"); voice[a:z] += y
            tail = min(int(fade0 * FS), n - z) if not carry else min(int(.003 * FS), n - z)
            if tail > 8:                                                 # finger lifts or the next pick lands
                pt = pos[-1] + rate[-1] * np.arange(1, tail + 1); ln = tail if zz - z > tail or carry else min(tail, int(.006 * FS)); voice[z:z + ln] += (read(x, pt[:ln]) * g0 * env[-1] * np.linspace(1, 0, ln) ** 2).astype("float32")
            prev = dict(x=x, p0=p0, pos=pos[-1] + rate[-1], g=g0, end=z, last=float(np.abs(y[-1500:]).max()) / max(g0, 1e-6))
            if e["kind"] == DEAD: notes.append([e["t"], e["t"] + .04, st, 0, DEAD, 0, e["vel"]]); continue
            h = np.sqrt(np.maximum(np.convolve(y ** 2, np.ones(441) / 441, "same")[::CTL], 0)); pk = h[:max(4, int(.1 * FS / CTL))].max() if len(h) > 4 else 0; lo = np.flatnonzero(h[int(.02 * FS / CTL):] < pk * .05)
            end = min(e["t"] + .02 + lo[0] * CTL / FS, z / FS) if len(lo) else z / FS
            notes.append([e["t"], end, st, e["m"] + drop + (low if st == 5 else 0), e["kind"], max([v for _, v in e.get("bend", [(0, 0)])]), e["vel"]])
            a_, b_ = a // CTL, int(end * FS / CTL); sel = (fi >= a_) & (fi < b_); pitch[st, sel] = q[np.clip(fi[sel] - a_, 0, len(q) - 1)] + off_
        mixd += voice
    y = mixd[:n] + noise * r.normal(size=n).astype("float32") * np.abs(mixd).max()
    return y / (np.abs(y).max() + 1e-9), sorted(notes), pitch


def take(seed, T=30.0, held=False, drive=None):
    """-> 44.1 kHz amped guitar, notes, pitch, meta"""
    r = np.random.default_rng(seed); ev, k = play(r, T, held); y, notes, pitch = render(r, ev, T, k); w, kind = amp(r, y, drive); return w, notes, pitch, dict(style=k, drive=kind)
