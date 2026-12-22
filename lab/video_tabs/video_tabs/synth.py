"""Guitar takes made from nothing, with perfect labels.

Each string is a digital waveguide (a delay line with a lossy loop) whose length can change at any moment, so a bend,
slide, hammer-on or vibrato is the same string changing length, not a new sample. Strings are summed before the
amplifier, so a distorted chord intermodulates like a real one. The player (`play`) is a hand that moves along the neck.

take(seed) -> audio at 22050 Hz, notes [t, off, string, midi, kind, bend, vel], pitch [6, frames] (sounding pitch, 0 = silent)
"""
import numpy as np
from numba import njit
from scipy.signal import butter, sosfilt, sosfiltfilt, resample_poly, lfilter, fftconvolve

FS, SR, HOP, CTL = 44100, 22050, 256, 32
OPEN = np.array([64, 59, 55, 50, 45, 40])
PICK, HAMMER, PULL, SLIDE, DEAD = range(5)


@njit(cache=True, fastmath=True)
def _string(exc, per, gain, lp):
    """per / gain / lp are given every CTL samples. Cubic read of the delay line, one-pole loss filter."""
    n = len(exc); N = 4096; M = N - 1
    buf = np.zeros(N, np.float32); out = np.empty(n, np.float32); s = 0.0
    for i in range(n):
        c = i // CTL; f = (i - c * CTL) / CTL
        c1 = min(c + 1, len(per) - 1)
        d = per[c] + (per[c1] - per[c]) * f; b = lp[c]
        x = i - d; k = int(np.floor(x)); u = x - k
        a0 = buf[(k - 1) & M]; a1 = buf[k & M]; a2 = buf[(k + 1) & M]; a3 = buf[(k + 2) & M]
        v = a1 + .5 * u * (a2 - a0 + u * (2 * a0 - 5 * a1 + 4 * a2 - a3 + u * (3 * (a1 - a2) + a3 - a0)))
        s = (1 - b) * v + b * s
        y = gain[c] * s + exc[i]
        buf[i & M] = y; out[i] = y
    return out


def lp_delay(b, w):
    return np.arctan2(b * np.sin(w), 1 - b * np.cos(w)) / w


# ---------------------------------------------------------------- the player

SCALES = [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 3, 5, 7, 8, 10], [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 9, 10],
          [0, 1, 4, 5, 7, 8, 10], [0, 3, 5, 6, 7, 10], [0, 2, 3, 5, 7, 8, 11], [0, 1, 3, 5, 7, 8, 10], [0, 2, 4, 5, 7, 9, 10]]
OPENCH = ["022100", "x32010", "x02210", "xx0232", "320003", "x02220", "022000", "xx0231", "x21202", "x02020", "320033", "x32000",
          "xx0211", "022030", "x02010", "xx0212", "200232", "x24432"]
SHAPES = ["022100", "022000", "x02220", "x02210", "x02020", "x02010", "xx0232", "xx0231", "020100", "x02120", "xx2212", "x21202"]


class Hand:
    def __init__(s, r):
        s.r = r; s.root = int(r.integers(12)); s.scale = SCALES[r.integers(len(SCALES))]
        s.pos = int(r.choice([0, 2, 3, 5, 7, 9, 10, 12, 14, 15])); s.drop = 0
        s.pcs = {(s.root + d) % 12 for d in s.scale}

    def grid(s):
        """scale notes under the hand, low to high: (midi, string, fret)"""
        g = {}
        for st in range(6):
            for f in range(max(0, s.pos - 1), min(22, s.pos + 4) + 1):
                m = OPEN[st] + f
                if m % 12 in s.pcs and m not in g: g[m] = (int(m), st, f)
        return [g[m] for m in sorted(g)]


def rhythm(r, beat, bars=1):
    """onset times and lengths inside `bars` 4/4 bars"""
    out = []; t = 0.0; end = 4 * beat * bars
    cell = r.choice(6, p=[.22, .26, .16, .1, .16, .1])
    while t < end - 1e-6:
        if r.random() < .3: cell = r.integers(6)
        c = [[1], [.5, .5], [.25] * 4, [1 / 3] * 3, [.5, .25, .25], [.75, .25]][cell]
        for x in c:
            if t < end - 1e-6: out.append((t, x * beat))
            t += x * beat
    if r.random() < .5:  # tie some
        k = [out[0]]
        for a in out[1:]:
            if r.random() < .15: k[-1] = (k[-1][0], k[-1][1] + a[1])
            else: k.append(a)
        out = k
    return out


def lead(r, T, H, ev, legato, wild):
    beat = 60 / r.uniform(60, 175); t = r.uniform(.1, .8); i = None; motif = None
    ring = r.choice([.0, .03, .15, .5], p=[.45, .3, .15, .1])  # how sloppily the last string is left ringing
    while t < T - 1:
        if r.random() < .3: H.pos = int(np.clip(H.pos + r.choice([-5, -3, -2, 2, 3, 5]), 0, 17)); i = None
        g = H.grid()
        if len(g) < 3: H.pos = 5; g = H.grid()
        if i is None: i = int(r.integers(len(g)))
        cells = rhythm(r, beat) if motif is None or r.random() < .6 else motif
        motif = cells
        for dt, ln in cells:
            if r.random() < .1: continue
            if t + dt > T - 1: break
            step = int(r.choice([-3, -2, -1, 0, 1, 2, 3, 5, -5], p=[.05, .13, .26, .12, .26, .1, .04, .02, .02]))
            i = int(np.clip(i + step, 0, len(g) - 1)); m, st, f = g[i]
            prev = ev[-1] if ev else None
            if prev and prev["kind"] != DEAD and r.random() < legato * .7:  # stay on the string, as a legato line does
                c = [q for q in range(max(0, H.pos - 3), min(22, H.pos + 6) + 1) if (OPEN[prev["s"]] + q) % 12 in H.pcs and 0 < abs(OPEN[prev["s"]] + q - prev["m"]) <= 5]
                if c: st = prev["s"]; f = int(r.choice(c)); m = int(OPEN[st] + f)
            on = t + dt + r.normal(0, .006); kind = PICK
            if prev and prev["s"] == st and prev["kind"] != DEAD and on - prev["t"] < 1.5 and prev["m"] != m and prev["off"] > on - .12 and r.random() < legato:
                d = f - (prev["m"] - OPEN[st])
                kind = SLIDE if r.random() < .35 and f > 0 and prev["m"] > OPEN[st] else (HAMMER if d > 0 else PULL)
            if ln > .16 and r.random() < .06 * wild and f > 1:  # grace: hammer or slide into the note from below
                d = int(r.choice([1, 2])); gl = r.uniform(.045, .09)
                ev.append(dict(t=on - gl, off=on, s=st, m=m - d, kind=PICK, vel=r.uniform(.5, 1), legato=True))
                kind = int(r.choice([HAMMER, SLIDE])) if f - d > 0 else HAMMER
            if prev and prev["kind"] != DEAD and "bend" not in prev and prev["m"] - OPEN[prev["s"]] >= 3 and prev["s"] <= 3 and ln > .2 and r.random() < .05 * wild:
                st, m, f, kind = prev["s"], prev["m"], prev["m"] - OPEN[prev["s"]], PICK  # the same fret again, now bent
                e = dict(t=on, off=on + ln, s=st, m=m, kind=PICK, vel=r.uniform(.5, 1.1)); bend(r, e, ln); prev["off"] = max(prev["off"], on - r.choice([0, .03])); ev.append(e); continue
            hold = ln * r.choice([1.0, .9, .55], p=[.65, .25, .1])
            e = dict(t=on, off=on + max(hold, .06), s=st, m=m, kind=kind, vel=float(np.clip(r.normal(.8, .2), .25, 1.2)))
            if hold > .16 and f >= 3 and st <= 3 and r.random() < .2 * wild: bend(r, e, hold)
            elif hold > .3 and r.random() < .4: e["vib"] = (r.uniform(.12, .3), r.uniform(4, 7), r.uniform(.08, .45))
            elif kind == PICK and f > 3 and hold > .15 and r.random() < .07 * wild: e["scoop"] = (-r.uniform(1.5, 5), r.uniform(.04, .1))
            if hold > .3 and f > 5 and r.random() < .05 * wild: e["fall"] = (r.uniform(2, 6), r.uniform(.08, .2))
            if r.random() < .03 * wild: e["kind"] = DEAD; e["off"] = on + .08
            ev.append(e)
            if prev and prev["s"] != st and ring: prev["off"] = max(prev["off"], min(on + r.exponential(ring), prev["t"] + 3))
        t += 4 * beat
        if r.random() < .15: t += beat * r.integers(1, 3)


def bend(r, e, hold):
    amt = float(r.choice([1, 2, 2, 2, 3, .5])); a = 0. if r.random() < .65 else r.uniform(0, .4 * hold); up = r.uniform(.035, min(.3, .5 * hold))
    pts = [(0, 0), (a, 0), (a + up, amt)]; rel = a + up + r.uniform(.02, .5) * hold
    if rel < hold * .8 and r.random() < .5: pts += [(rel, amt), (rel + r.uniform(.05, .2), 0)]
    e["bend"] = pts
    if hold > .5 and len(pts) == 3: e["vib"] = (a + up + .05, r.uniform(4, 7), r.uniform(.1, .5))


def chord(r, H):
    k = r.random()
    if k < .3: shape, b = OPENCH[r.integers(len(OPENCH))], 0
    else: shape, b = SHAPES[r.integers(len(SHAPES))], int(r.integers(1, 11))
    return [(st, int(c) + b) for st, c in zip(range(5, -1, -1), shape) if c != "x"]


def power(r, f, root=None):
    st = int(r.choice([5, 4, 3], p=[.55, .35, .1])) if root is None else root
    up = 2; o = [(st, f), (st - 1, f + up)]
    if r.random() < .5: o.append((st - 2, f + up + (1 if st - 2 == 1 else 0)))
    return o


def riff(r, T, H, ev):
    """low-string chug: palm-muted pedal with power chords or single notes on top"""
    beat = 60 / r.uniform(70, 170); t = r.uniform(.1, .6); st = int(r.choice([5, 5, 4])); ped = int(r.choice([0, 0, 0, 3, 5]))
    base = [f for f in range(0, 13) if (OPEN[st] + f) % 12 in H.pcs] or [0, 3, 5]
    pat = None; mute = r.uniform(.1, .45); pmp = r.uniform(.3, 1); chug = r.random() < .6; dyads = r.random() < .7
    while t < T - 1:
        if pat is None or r.random() < .3:
            cells = rhythm(r, beat); pat = []
            if chug:
                c = [[.25] * 4, [.5, .25, .25], [.25, .25, .5], [.5, .5]][r.integers(4)]; cells = []; q = 0
                while q < 4 - 1e-6:
                    for x in c: cells.append((q * beat, x * beat)); q += x
            for dt, ln in cells:
                if r.random() < .08: continue
                acc = r.random() < .35
                pat.append((dt, ln, acc, int(r.choice(base)) if acc or r.random() < .25 else ped, r.random() < .06))
        for dt, ln, acc, f, dead in pat:
            on = t + dt + r.normal(0, .005)
            if on > T - 1: break
            pm = (not acc and r.random() < pmp) or r.random() < .1
            pv = ev[-1] if ev else None
            if pv and not pm and pv["s"] == st and pv["kind"] != DEAD and pv["m"] != OPEN[st] + f and abs(pv["m"] - OPEN[st] - f) <= 5 and r.random() < .35:
                d = OPEN[st] + f - pv["m"]; k = SLIDE if r.random() < .4 and f > 0 and pv["m"] > OPEN[st] else HAMMER if d > 0 else PULL
                pv["off"] = max(pv["off"], on); pv.pop("pm", None)
                ev.append(dict(t=on, off=on + ln, s=st, m=int(OPEN[st] + f), kind=k, vel=r.uniform(.6, 1))); continue
            ns = power(r, f, st) if (acc and dyads) or r.random() < .25 else [(st, f)]
            for j, (s2, f2) in enumerate(ns):
                e = dict(t=on + j * r.uniform(.001, .006), off=on + ln * r.uniform(.7, 1), s=s2, m=int(OPEN[s2] + f2), kind=DEAD if dead else PICK, vel=r.uniform(.6, 1.1))
                if pm: e["pm"] = mute * r.uniform(.8, 1.3)
                if acc and not pm and ln > .3 and r.random() < .3: e["vib"] = (.1, r.uniform(4, 6), r.uniform(.05, .25))
                ev.append(e)
        t += 4 * beat


def comp(r, T, H, ev, pick):
    """chords: strummed, or picked one string at a time and left ringing"""
    beat = 60 / r.uniform(60, 150); t = r.uniform(.1, .6); spread = r.uniform(.002, .02)
    while t < T - 1.5:
        ch = chord(r, H) if r.random() < .75 else power(r, int(r.integers(0, 12)))
        if r.random() < .25: ch = ch[r.integers(0, max(1, len(ch) - 2)):]
        end = t + 4 * beat * r.choice([.5, 1]); cells = [(a, l) for a, l in rhythm(r, beat) if t + a < end - .05]
        if pick:
            for a, l in cells:
                for st, f in [ch[k] for k in r.choice(len(ch), size=int(r.choice([1, 1, 1, 2])), replace=False)]:
                    ev.append(dict(t=t + a + r.normal(0, .006), off=end, s=st, m=int(OPEN[st] + f), kind=PICK, vel=r.uniform(.4, 1)))
        else:
            for a, l in cells:
                down = r.random() < .6; o = ch if down else ch[::-1]
                if not down: o = o[:int(r.integers(2, len(o) + 1))]
                pm = r.random() < .1; dead = r.random() < .08; stop = r.random() < .25
                for j, (st, f) in enumerate(o):
                    e = dict(t=t + a + j * spread * r.uniform(.7, 1.3), off=t + a + l * .6 if stop else end, s=st, m=int(OPEN[st] + f), kind=DEAD if dead else PICK, vel=r.uniform(.25, 1))
                    if pm: e["pm"] = r.uniform(.12, .4)
                    ev.append(e)
        t = end


def doubles(r, T, H, ev):
    """thirds, fourths, sixths on neighbouring strings, some slid together"""
    beat = 60 / r.uniform(60, 140); t = r.uniform(.1, .6)
    while t < T - 1:
        for dt, ln in rhythm(r, beat):
            if t + dt > T - 1: break
            st = int(r.integers(0, 4)); gap = int(r.choice([1, 1, 2])); f = int(np.clip(H.pos + r.integers(0, 4), 0, 18))
            on = t + dt; sl = r.random() < .2 and f > 3; b = r.random() < .08
            for s2, f2 in ((st, f), (min(5, st + gap), int(np.clip(f + r.integers(-1, 2), 0, 20)))):
                e = dict(t=on + r.uniform(0, .008), off=on + ln * .95, s=s2, m=int(OPEN[s2] + f2), kind=PICK, vel=r.uniform(.5, 1))
                if sl: e["scoop"] = (-2, r.uniform(.05, .1))
                if b and ln > .2 and s2 != st: bend(r, e, ln)
                ev.append(e)
        t += 4 * beat; H.pos = int(np.clip(H.pos + r.integers(-4, 5), 0, 16))


def holds(r, T, H, ev):
    """Notes held long, with and without being struck again: what is one ringing note and what is two?"""
    beat = 60 / r.uniform(60, 160); t = r.uniform(.1, .8); again = r.choice([.15, .5, .85]); low = r.random() < .35
    while t < T - 1.5:
        if r.random() < .3: H.pos = int(np.clip(H.pos + r.choice([-5, -3, 2, 4]), 0, 17))
        g = [q for q in H.grid() if (q[1] >= 4) == low] or H.grid(); m, st, f = g[r.integers(len(g))]
        ln = beat * float(r.choice([1, 2, 3, 4])); step = beat * float(r.choice([.25, .5, 1], p=[.3, .4, .3])); x = 0.; pm = r.uniform(.12, .4) if low and r.random() < .4 else None
        over = r.random() < .4                                             # other strings are picked while it rings
        while x < ln - .05 and t + x < T - 1:
            n = step * (1 if r.random() < again else int(r.integers(2, 7))); n = min(n, ln - x)
            e = dict(t=t + x + r.normal(0, .005), off=t + x + n * r.choice([1, 1, 1, .8]), s=st, m=m, kind=PICK, vel=float(np.clip(r.normal(.7, .25), .2, 1.2)))
            if pm: e["pm"] = pm
            elif n > .3:
                q = r.random()
                if q < .45: e["vib"] = (r.uniform(.05, .3), r.uniform(4, 7), r.uniform(.08, .5))
                elif q < .55 and f >= 3 and st <= 3: bend(r, e, n)
            ev.append(e); x += n
        if over:
            for y in np.arange(step, ln, step):
                q = [z for z in H.grid() if z[1] != st]
                if r.random() < .6 and q and t + y < T - 1:
                    m2, s2, _ = q[r.integers(len(q))]; ev.append(dict(t=t + y + r.normal(0, .008), off=t + y + step * r.choice([1, 2]), s=s2, m=m2, kind=PICK, vel=r.uniform(.4, 1)))
        t += ln + (beat * r.uniform(.2, 1) if r.random() < .3 else 0)


def flutter(r, y):
    """A held note as a separator returns it: it sinks, in some bands or in all, and comes back at once, without a pick."""
    n = len(y); f = np.exp(r.uniform(np.log(250), np.log(2500))); lo = sosfiltfilt(butter(2, f, fs=SR, output="sos"), y); g = np.ones((2, n // 64 + 2))
    for t in np.cumsum(r.exponential(1 / r.uniform(.5, 3), 120)):
        a = int(t * SR / 64); d = int(r.uniform(.01, .12) * SR / 64); u = max(1, int(r.uniform(.002, .03) * SR / 64)); h = 10 ** (-r.uniform(3, 22) / 20)
        if a + d + u >= g.shape[1]: break
        w = np.concatenate([np.linspace(1, h, d), np.linspace(h, 1, u)])
        for b in ((0, 1) if r.random() < .5 else (int(r.integers(2)),)): g[b, a:a + d + u] = np.minimum(g[b, a:a + d + u], w)
    i = np.arange(n) / 64; return (lo * np.interp(i, np.arange(g.shape[1]), g[0]) + (y - lo) * np.interp(i, np.arange(g.shape[1]), g[1])).astype("float32")


def play(r, T, held=False):
    H = Hand(r); ev = []; k = r.choice(6, p=[.2, .22, .06, .12, .05, .35]) if held else r.choice(5, p=[.42, .28, .08, .13, .09])
    if k == 5: holds(r, T, H, ev); return ev, 5
    if k == 0: lead(r, T, H, ev, r.choice([.2, .55, .9]), r.choice([.5, 1, 2]))
    elif k == 1: riff(r, T, H, ev)
    elif k == 2: comp(r, T, H, ev, False)
    elif k == 3:
        comp(r, T, H, ev, True)
        if r.random() < .5:  # a melody over it
            m = []; lead(r, T, H, m, .3, .5); ev += [e for e in m if e["s"] <= 1]
    else: doubles(r, T, H, ev)
    return ev, int(k)


# ---------------------------------------------------------------- strings

def render(r, ev, T, k):
    n = int(T * FS); nc = n // CTL + 2; ct = np.arange(nc) * CTL / FS
    tune = r.uniform(-.3, .3) * r.choice([.3, 1]); drop = int(r.choice([0, 0, 0, 0, 0, -1, -2])); low = -2 if r.random() < .12 else 0
    if k == 0 and r.random() < .5: drop = 0
    stiff = r.uniform(.6, 1.5); hard = r.uniform(.15, 1) ; beta = r.uniform(.05, .3); pu = r.uniform(.04, .28)
    thump = r.uniform(0, .5) * r.choice([0, 1]); t60a = r.uniform(3, 9); twin = r.random() < .6; touch = r.uniform(.03, .12)
    mixd = np.zeros(n, "float32"); notes = []; F = n * SR // FS // HOP + 1; pitch = np.zeros((6, F), "float32")
    for st in range(6):
        es = sorted((dict(e) for e in ev if e["s"] == st and 0 <= e["t"] < T - .1), key=lambda e: e["t"])
        k2 = []
        for e in es:
            if k2 and e["t"] - k2[-1]["t"] < .04: continue
            if k2: k2[-1]["off"] = min(k2[-1]["off"], e["t"])
            k2.append(e)
        es = k2
        if not es: continue
        off_ = tune + drop + (low if st == 5 else 0) + r.normal(0, .03)
        p = np.full(nc, float(es[0]["m"])); t60 = np.full(nc, touch); lp = np.full(nc, .5); exc = np.zeros(n, "float32")
        b0 = np.interp(st, [0, 5], [.06, .22]) * stiff; prev = None
        for i, e in enumerate(es):
            nx = es[i + 1] if i + 1 < len(es) else None
            a = int(e["t"] * FS / CTL); z = int(e["off"] * FS / CTL); zz = int(nx["t"] * FS / CTL) if nx else nc
            u = ct[a:zz] - e["t"]; q = np.full(zz - a, float(e["m"]))
            if e["kind"] == SLIDE and prev is not None:
                fr = prev["m"]; d = min(r.uniform(.03, .13), .6 * (e["t"] - prev["t"])); w = max(int(d * FS / CTL), 3); s0 = max(a - w, 0)
                x = np.linspace(0, 1, a - s0, endpoint=False); y = fr + (e["m"] - fr) * x ** r.uniform(.7, 1.4)
                y = np.round(y - .3 * np.sign(e["m"] - fr)) * .75 + y * .25  # frets on the way
                p[s0:a] = np.convolve(np.pad(y, 6, mode="edge"), np.hanning(13) / np.hanning(13).sum(), "valid")
                ns = r.uniform(0, .02); exc[s0 * CTL:a * CTL] += (ns * r.normal(size=(a - s0) * CTL)).astype("float32")
            elif e["kind"] in (HAMMER, PULL) and prev is not None:
                q = e["m"] + (prev["m"] - e["m"]) * np.exp(-u / r.uniform(.0008, .003))
            if "scoop" in e:
                dp, ln = e["scoop"]; q = q + dp * np.clip(1 - u / ln, 0, 1)
            if "bend" in e:
                x, y = zip(*e["bend"]); c = np.interp(u, x, y); w = 41; c = np.convolve(np.pad(c, w // 2, mode="edge"), np.ones(w) / w, "valid"); q = q + c
            if "vib" in e:
                d0, hz, dep = e["vib"]; dep = min(dep, .5); q = q + dep * np.clip((u - d0) * 5, 0, 1) * (.5 - .5 * np.cos(2 * np.pi * hz * (u - d0))) * (u > d0)
            if "fall" in e:
                d, ln = e["fall"]; q = q - d * np.clip((u - (e["off"] - e["t"] - ln)) / ln, 0, 1)
            if e["kind"] == PICK: q = q + r.uniform(0, .12) * e["vel"] * np.exp(-u / .03)
            p[a:zz] = q
            f0 = 440 * 2 ** ((e["m"] + off_ - 69) / 12)
            L = e.get("pm") or t60a * (110 / f0) ** .4 * r.uniform(.7, 1.2); bb = b0
            if e.get("pm"): bb = r.uniform(.35, .7) * (f0 / 110) ** -.3
            if e["kind"] == DEAD: L, bb = r.uniform(.02, .05), .5
            t60[a:zz] = L; lp[a:zz] = min(bb, .75)
            if z < zz: t60[z:zz] = touch; lp[z:zz] = .5
            v = e["vel"]; per = FS / f0; s = a * CTL
            if e["kind"] in (PICK, DEAD):
                c0 = max(a - int(r.uniform(.002, .012) * FS / CTL), 0); t60[c0:a] = .03  # the pick lands and stops the string
                ln = int(per) + int(.004 * FS); x = np.zeros(ln); w = max(2, int(per * r.uniform(.02, .12))); x[:w] = np.hanning(w + 2)[1:-1] * 2 / np.sqrt(w)
                x[:int(.003 * FS)] += r.normal(size=int(.003 * FS)) * r.uniform(.02, .25)
                d = max(1, int(per * beta)); x[d:] -= .95 * x[:-d].copy()
                x = lfilter([hard], [1, hard - 1], x) * v
            else:
                ln = int(.004 * FS); x = lfilter([.2], [1, -.8], r.normal(size=ln)) * v * r.uniform(.02, .35 if e["kind"] != SLIDE else .1)
                if e["kind"] == PULL: x[:6] += v * r.uniform(.05, .5)
            m2 = min(ln, n - s)
            if m2 > 0: exc[s:s + m2] += x[:m2].astype("float32")
            if thump and e["kind"] in (PICK, DEAD):
                m3 = min(int(.05 * FS), n - s); tt = np.arange(max(m3, 0)) / FS
                mixd[s:s + m3] += (thump * v * np.exp(-tt / r.uniform(.006, .02)) * np.sin(2 * np.pi * r.uniform(50, 130) * tt)).astype("float32")
            e["zz"] = zz; prev = e
        y = 0
        for det, w in (((0, 1.0),) if not twin else ((0, .65), (r.uniform(.003, .05), r.uniform(.15, .5)))):
            f = 440 * 2 ** ((p + off_ + det - 69) / 12); per = FS / f; wv = 2 * np.pi / per
            g = 10 ** (-3 * per / (FS * t60)); d = per - lp_delay(lp, wv)
            y = y + w * _string(exc, d.astype("float32"), g.astype("float32"), lp.astype("float32"))
        env = np.sqrt(np.maximum(lfilter([.002], [1, -.998], y.astype("float64") ** 2)[::CTL], 0)); top = env.max() + 1e-9
        d = int(FS / (440 * 2 ** ((OPEN[st] - 69) / 12)) * pu); pk = y.copy(); pk[d:] -= .9 * y[:-d]
        mixd += pk * r.uniform(.8, 1.2)
        fi = np.minimum((np.arange(F) * HOP * 2 / CTL).astype(int), nc - 1)
        for e in es:
            a = int(e["t"] * FS / CTL); zz = min(e["zz"], len(env)); q = env[a:zz]
            if e["kind"] == DEAD or len(q) < 4: 
                notes.append([e["t"], e["t"] + .04, st, 0, DEAD, 0, e["vel"]]); continue
            pk_ = q[:max(4, int(.1 * FS / CTL))].max(); low_ = np.flatnonzero(q[int(.02 * FS / CTL):] < max(pk_ * .06, top * .012))
            end = a + int(.02 * FS / CTL) + low_[0] if len(low_) else zz
            off = end * CTL / FS; m = e["m"] + drop + (low if st == 5 else 0)
            notes.append([e["t"], off, st, m, e["kind"], max([y for _, y in e.get("bend", [(0, 0)])]), e["vel"]])
            sel = (fi >= a) & (fi < end); pitch[st, sel] = (p + off_)[fi[sel]]
        # the glide before a slide's arrival belongs to the note it left, which its own span above already covers
    return mixd / (np.abs(mixd).max() + 1e-9), sorted(notes), pitch


# ---------------------------------------------------------------- amplifier, room, codec

def peak(f, q, db, fs):
    A = 10 ** (db / 40); w = 2 * np.pi * f / fs; al = np.sin(w) / (2 * q); c = np.cos(w)
    a = np.array([1 + al / A, -2 * c, 1 - al / A]); b = np.array([1 + al * A, -2 * c, 1 - al * A])
    return b / a[0], a / a[0]


def bq(y, *a): b, a_ = peak(*a); return lfilter(b, a_, y)


def follow(y, fs, att, rel):
    return _follow(np.abs(y).astype("float64"), np.exp(-1 / (fs * att)), np.exp(-1 / (fs * rel)))


@njit(cache=True)
def _follow(x, a, r):
    o = np.empty(len(x)); e = 0.0
    for i in range(len(x)):
        c = a if x[i] > e else r; e = c * e + (1 - c) * x[i]; o[i] = e
    return o


def amp(r, y, drive=None):
    fs = FS; y = y.astype("float64") + r.normal(size=len(y)) * 10 ** (r.uniform(-90, -62) / 20)
    y = bq(y, r.uniform(2000, 5000), r.uniform(.7, 2.5), r.uniform(0, 8), fs)  # pickup resonance
    y = sosfilt(butter(2, r.uniform(4000, 9000), fs=fs, output="sos"), y)
    y = sosfilt(butter(1, r.uniform(30, 90), "high", fs=fs, output="sos"), y)
    y /= np.sqrt(np.mean(np.sort(np.abs(y))[-len(y) // 5:] ** 2)) + 1e-9
    kind = r.choice(4, p=[.2, .2, .3, .3]) if drive is None else drive  # clean, edge, crunch, high gain
    if r.random() < .4:
        e = follow(y, fs, .005, r.uniform(.05, .3)); y = y / np.maximum(1, e / r.uniform(.2, .8)) ** r.uniform(.4, .9)
    if kind:
        if kind >= 2 and r.random() < .7:
            y = sosfilt(butter(1, r.uniform(100, 700), "high", fs=fs, output="sos"), y); y = bq(y, r.uniform(600, 1100), .7, r.uniform(2, 10), fs)
        g = [0, r.uniform(.5, 2), r.uniform(2, 10), r.uniform(8, 60)][kind]
        x = resample_poly(y, 4, 1)
        for j in range(1 if kind == 1 else int(r.integers(1, 4))):
            bias = r.uniform(0, .35); x = x * (g if j == 0 else r.uniform(1.2, 4))
            x = np.tanh(x + bias) if r.random() < .7 else np.clip(x + bias, -1, 1) * .7 + .3 * np.tanh(x)
            x = lfilter([1, -1], [1, -(1 - 2 * np.pi * r.uniform(15, 120) / (4 * fs))], x)
            x = sosfilt(butter(1, r.uniform(5000, 12000), fs=4 * fs, output="sos"), x)
        y = resample_poly(x, 1, 4)[:len(y)]
        if r.random() < .5:  # some of the dry signal, as in a pushed clean amp
            pass
    if kind or r.random() < .7:  # speaker
        y = sosfilt(butter(int(r.integers(2, 5)), r.uniform(3200, 6500), fs=fs, output="sos"), y)
        y = sosfilt(butter(2, r.uniform(60, 140), "high", fs=fs, output="sos"), y)
        for _ in range(4): y = bq(y, np.exp(r.uniform(np.log(90), np.log(5000))), r.uniform(.6, 4), r.uniform(-9, 7), fs)
    for _ in range(2): y = bq(y, np.exp(r.uniform(np.log(80), np.log(7000))), .7, r.uniform(-7, 7), fs)
    y /= np.percentile(np.abs(y), 99.5) + 1e-9
    n = len(y); t = np.arange(n)
    if r.random() < .25:  # chorus or slow phaser: moving comb
        d = (r.uniform(.003, .012) + r.uniform(.0005, .003) * np.sin(2 * np.pi * r.uniform(.2, 1.5) * t / fs)) * fs
        y = y + r.uniform(.3, .8) * np.interp(t - d, t, y)
    if r.random() < .15: y = y * (1 - r.uniform(.1, .5) * (.5 + .5 * np.sin(2 * np.pi * r.uniform(2, 7) * t / fs)))
    if r.random() < .4:
        d = int(r.uniform(.08, .5) * fs); fb = r.uniform(.1, .5); w = sosfilt(butter(1, r.uniform(1500, 6000), fs=fs, output="sos"), y); g = r.uniform(.08, .35)
        for j in range(1, 5):
            if j * d < n: y[j * d:] += g * fb ** (j - 1) * w[:n - j * d]
    if r.random() < .7:
        rt = r.uniform(.15, 2.2); m = int(rt * fs); ir = r.normal(size=m) * 10 ** (-3 * np.arange(m) / m); ir = sosfilt(butter(1, r.uniform(1500, 7000), fs=fs, output="sos"), ir)
        ir = np.concatenate([np.zeros(int(r.uniform(0, .03) * fs)), ir]); ir /= np.sqrt((ir ** 2).sum()); y = y + r.uniform(.03, .35) * fftconvolve(y, ir)[:n]
    if r.random() < .4:
        e = follow(y, fs, .01, r.uniform(.08, .4)); y = y / np.maximum(1, e / r.uniform(.15, .5)) ** r.uniform(.3, .8)
    return (y / (np.percentile(np.abs(y), 99.8) + 1e-9)).astype("float32"), int(kind)


def leak(r, y, stems):
    """What a separator leaves behind of the band: other stems, quiet, coming and going per band."""
    n = len(y); out = np.zeros(n, "float32")
    for x in stems:
        x = x[:n] / (np.sqrt(np.mean(x[:n] ** 2)) + 1e-4); k = 6; ed = np.geomspace(60, 9000, k + 1)
        for a, b in zip(ed, ed[1:]):
            g = np.interp(np.arange(n), np.linspace(0, n, 40), np.clip(r.normal(.3, .5, 40), 0, 1.2))
            out += (g * sosfilt(butter(1, [a, b], "band", fs=SR, output="sos"), x)).astype("float32")
    return y + out * np.sqrt(np.mean(y ** 2)) / (np.sqrt(np.mean(out ** 2)) + 1e-6) * 10 ** (r.uniform(-36, -9) / 20)


def ripple(r, y):
    n = len(y); k = max(4, int(n / SR * r.uniform(3, 18))); d = r.uniform(1, 7)
    return y * 10 ** (np.interp(np.arange(n), np.linspace(0, n, k), np.clip(r.normal(0, d / 2, k), -2 * d, d)) / 20).astype("float32")


def take(seed, T=30.0, dry=False, drive=None, held=False):
    r = np.random.default_rng(seed); ev, k = play(r, T, held); y, notes, pitch = render(r, ev, T, k)
    w, kind = amp(r, y, drive)
    out = resample_poly(w, SR, FS).astype("float32")
    meta = dict(style=k, drive=kind)
    return (out, notes, pitch, meta, y) if dry else (out, notes, pitch, meta)
