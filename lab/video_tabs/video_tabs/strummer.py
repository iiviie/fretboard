"""Strum lessons on real strings, every string and fret known. Recorded single notes are struck together the way a hand does it: whole and partial strokes down
and up, 5 to 60 ms across the strings, a chord struck again while it rings, bass note first, muted strings, palm mutes, power chords, let ring into the next.
Rows are synth.render's: [t, off, string, midi, kind, bend, vel]. held: other guitars, shapes and rhythms, for testing only."""
import numpy as np
from functools import lru_cache
from .synth import FS, SR, HOP, OPEN, PICK, DEAD, amp
from .sampler import read
from .notes import DATA

# low E first, x = not played. Movable ones are written at the nut and slide up the neck (0 there is the barre)
OPENC = "022100 022000 020100 022130 320003 320033 320001 x32010 x32000 x32310 x02220 x02210 x02020 x02010 x02200 x02230 xx0232 xx0231 xx0212 xx0233 2x0232 133211 x24442 3x0003 x20033 032010 002220 200232 302010 022030 3x0232 x35033 022400 079900 x7980x 0x9900 577600".split()
BARRE = "022100 022000 020100 020000 022200 021100 022120 020130 xx2212 x02220 x02210 x02020 x02010 x02120 x02230 x02200 xx0231 xx0232 xx0212 032010 x32010 320001 0x110x 0x1000 0x0100 0x0211 x0101x x01212 x02100 xx0101 022xxx 02210x 0221xx".split()
POWER = "02xxxx 022xxx x02xxx x022xx xx02xx xx023x 0022xx 000xxx x20xxx 20xxxx 0220xx".split()
DRONES = "079900 x7980x 0x9900 577600 002200 0x7600 x02200 x46600".split()  # strum_what.py tests with these: never in a lesson


def parse(c): return [(5 - i, int(f)) for i, f in enumerate(c) if f != "x"]


@lru_cache(8)
def library(names=("strings", "strings_egfx")):
    """recorded single notes of several guitars, joined"""
    L = [np.load(DATA / f"{n}.npz") for n in names if (DATA / f"{n}.npz").exists()]; o = {k: np.concatenate([z[k] for z in L]) for k in ("string", "midi", "pitch", "kind", "who")}; e = [0]
    for z in L: e += list(z["edge"][1:] - z["edge"][0] + e[-1])
    return dict(o, audio=np.concatenate([z["audio"] for z in L]), edge=np.array(e))


def key(g):
    """a voicing wherever it lies on the neck: frets from the lowest fretted one, open strings marked"""
    z = [f for _, f in g if f > 0]; b = min(z) if z else 0; d = dict(g); return "".join("x" if s not in d else "o" if d[s] == 0 else "%d" % (d[s] - b) for s in range(5, -1, -1))


def kept_back(g):
    """a tenth of all voicings, and the drones of strum_what.py, are only for testing"""
    from zlib import crc32
    k = key(g); return crc32(k.encode()) % 10 == 0 or k in {key(parse(c)) for c in DRONES}


def anything(r):
    """a voicing nobody has to have heard of: some strings fretted within a hand's reach (four fingers, or a barre), some open, some silent"""
    while True:
        n = int(r.choice([2, 3, 4, 5, 6], p=[.05, .12, .24, .29, .30])); S = sorted(r.choice(6, n, replace=False, p=np.array([.17, .17, .16, .16, .16, .18])), reverse=True) if n < 6 else range(5, -1, -1); b = int(r.choice(np.arange(1, 15), p=(w := 1 / np.sqrt(np.arange(1, 15) + 2)) / w.sum())); op = r.choice([0, .2, .45], p=[.35, .3, .35]); barre = r.random() < .4; g = []
        for s in S: g.append((int(s), 0 if r.random() < op else b if barre and r.random() < .45 else b + int(r.choice([0, 1, 2, 3, 4], p=[.3, .22, .28, .15, .05]))))
        fr = [f for _, f in g if f]; up = [f for f in fr if f > min(fr)] if fr else []
        if len(fr) <= 4 or len(up) <= 3: return g  # four fingers, or a finger laid flat and three more


def shape(r, held):
    """[(string, fret)] and how it is meant: named chords as people play them, or anything a hand can hold. The listeners guess strings from the chords
    they know (heard .94 in voicings common in the old lessons, .82 in rare ones, the low E .78 and .29): what they need is variety"""
    for _ in range(400):
        u = r.random()
        if u < .60: g, k = anything(r), "open" if r.random() < .3 else "barre"
        elif u < .70: g, k = parse(str(r.choice(OPENC))), "open"
        elif u < .90:
            b = int(r.choice(np.arange(1, 13), p=(w := np.array([5, 6, 6, 5, 6, 4, 6, 4, 4, 3, 2, 2.])) / w.sum())); g, k = [(s, f + b) for s, f in parse(str(r.choice(BARRE)))], "barre"
            if r.random() < .3: q = int(r.integers(len(g))); g = g[:q] + g[q + 1:]  # one string not reached
        else: b = int(r.integers(0, 13)); g, k = [(s, f + b) for s, f in parse(str(r.choice(POWER)))], "power"
        if len(g) > 1 and kept_back(g) == held: return g, k
    raise RuntimeError("no voicing")


def bars(r, beat, kind, held):
    """one bar of a stroke pattern: [(time, what, how long it may ring)], what = down up bass top ghost"""
    e = beat / 2; s = beat / 4; k = r.random(); sw = r.uniform(0, .16) * e if r.random() < .3 else 0.
    if held: P = [[(0, "down"), (1.5, "down"), (2, "up"), (3, "down"), (3.5, "up")], [(0, "bass"), (1, "top"), (1.5, "top"), (2, "bass"), (3, "top")], [(0, "down"), (.75, "down"), (1.5, "down"), (2.5, "up"), (3, "down")], [(0, "down"), (2, "down")]][r.integers(4)]
    elif k < .16: P = [(0, "down")] if r.random() < .5 else [(0, "down"), (2, "down")]
    elif k < .30: P = [(i, "down") for i in range(4)]
    elif k < .44: P = [(i / 2, "down") for i in range(8)]
    elif k < .74: P = [(i / 2, "down" if i % 2 == 0 else "up") for i in range(8) if i in (0, 3) or r.random() < .68]
    elif k < .86: P = [(i / 4, "down" if i % 2 == 0 else "up") for i in range(16) if i == 0 or r.random() < .55]
    else: P = [(0, "bass"), (1, "top"), (2, "bass"), (3, "top")] + ([(1.5, "top"), (3.5, "top")] if r.random() < .5 else [])
    if not held: P = [(a, "ghost" if w == "up" and r.random() < .06 else w) for a, w in P]
    return [(a * beat + (sw if round(a * 2) % 2 else 0), w) for a, w in sorted(P)]


def score(r, T, held=False):
    """events [t, off, string, midi, kind, vel, pm] of a player strumming for T seconds"""
    beat = 60 / (r.uniform(65, 175) if not held else r.uniform(75, 150)); t = r.uniform(.05, .6); ev = []; spread = np.exp(r.uniform(np.log(.005), np.log(.06))); prog = [shape(r, held) for _ in range(int(r.integers(2, 6)))]; per = int(r.choice([1, 1, 1, 2])); acc = r.uniform(-1, 1); loose = r.uniform(0, .5); pmute = r.random() < .3; stops = r.random() < .3; keep = r.random() < .5; i = 0; pat = None; tight = r.uniform(.002, .012)
    while t < T - .4:
        ch, kind = prog[(i // per) % len(prog)]; i += 1; ch = sorted(ch, key=lambda x: -x[0]); pat = bars(r, beat, kind, held) if pat is None or r.random() < .3 else pat; end = t + 4 * beat; pm = pmute and (kind == "power" or r.random() < .4)
        for j, (a, w) in enumerate(pat):
            on = t + a + r.normal(0, tight)
            if on < 0 or on > T - .15: continue
            nx = t + pat[j + 1][0] if j + 1 < len(pat) else end; g = list(ch)
            if w == "up": g = g[::-1]; n = len(g); g = g[:n if r.random() > .25 + loose else int(r.integers(min(2, n), n + 1))]
            elif w == "bass": g = g[:1 if r.random() < .8 else 2]
            elif w == "top": g = g[1:] if len(g) < 5 or r.random() < .5 else g[2:]
            elif w == "down" and r.random() < .5 * loose: g = g[:int(r.integers(min(2, len(g)), len(g) + 1))] if r.random() < .6 else g[min(1, len(g) - 1):]
            d = spread * r.uniform(.6, 1.5) * len(g) / 6; d *= .8 if w == "up" else 1; x = np.sort(r.uniform(0, 1, len(g))) if r.random() < .3 else np.linspace(0, 1, len(g)) if len(g) > 1 else np.zeros(1); v0 = r.uniform(.45, 1) * (1 if a % beat < .01 else .85) * (.5 if w == "ghost" else 1); stop = stops and r.random() < .6; ring = end if not stop else min(end, on + (nx - on) * r.uniform(.35, .8)); mute = pm and r.random() < .75
            for (s, f), y in zip(g, x):
                e = dict(t=on + y * d, off=max(on + .05, ring), s=s, m=OPEN[s] + f, kind=DEAD if w == "ghost" or r.random() < .012 else PICK, vel=float(np.clip(v0 * 10 ** ((acc * 5 * (y - .5) + r.normal(0, 1.3)) / 20), .08, 1.1)))
                if mute: e["pm"] = r.uniform(.12, .5)
                ev.append(e)
        if keep and kind == "open":  # open strings may sound on into the next chord
            for e in ev:
                if e["off"] == end and e["m"] == OPEN[e["s"]]: e["off"] = end + r.uniform(.1, 1.) * beat
        t = end
    return ev


def pickone(r, B, s, m, pm, who):
    ok = (B["who"] == who) & (B["kind"] == "pm" if pm else (B["kind"] == "open") | (B["kind"] == "vib") & (r.random() < .15)); real = ok.any(); ok = ok if real else (B["who"] == who) & (B["kind"] == "open"); c = np.flatnonzero(ok); d = np.abs(B["midi"][c] - m) + 2.5 * np.abs(B["string"][c] - s) + r.uniform(0, 1.6, len(c)); i = c[d.argmin()]; return B["audio"][B["edge"][i]:B["edge"][i + 1]].astype("float32") / 32000, float(B["pitch"][i]), bool(real)


def render(r, ev, T, held=False, who=None, detune=None, tilt=None, drop=None):
    B = library(("strings_idmt",) if held else ("strings", "strings_egfx")); n = int(T * FS); whos = sorted(set(B["who"])); fam = sorted({w[:2] for w in whos}); f0 = str(r.choice(fam)); who = who or str(r.choice([w for w in whos if w[:2] == f0])); F = n * SR // FS // HOP + 1; P = np.zeros((6, F), "float32"); out = np.zeros(n + 8, "float32"); notes = []
    tune = r.uniform(-.3, .3) * r.choice([.3, 1]); drop = int(r.choice([0, 0, 0, 0, 0, 0, -1, -2])) if drop is None else drop; low = -2 if r.random() < .08 else 0; dt = r.uniform(.01, .10) if detune is None else detune; tl = r.uniform(-9, 12) if tilt is None else tilt; fade = r.uniform(.008, .05)
    for s in range(6):
        es = []
        for e in sorted((dict(e) for e in ev if e["s"] == s and 0 <= e["t"] < T - .1), key=lambda e: e["t"]):
            if es and e["t"] - es[-1]["t"] < .045: continue
            if es: es[-1]["off"] = min(es[-1]["off"], e["t"])
            es.append(e)
        off_ = tune + drop + (low if s == 5 else 0) + r.normal(0, dt); g = 10 ** ((tl * (s - 2.5) / 5 + r.normal(0, 1.5)) / 20)  # tilt over the strings: pickup height, tone, where the pick lands
        for i, e in enumerate(es):
            a = int(e["t"] * FS); z = min(n, int(e["off"] * FS)); m = z - a
            if m < 60: continue
            pm = "pm" in e or e["kind"] == DEAD; x, p0, real = pickone(r, B, s, e["m"] + drop, pm, who); rate = 2 ** ((e["m"] + off_ - p0) / 12); y = read(x, rate * np.arange(m + int(fade * FS))) * g * e["vel"]
            if e["vel"] < .8: k = np.exp(-2 * np.pi * (1800 + 9000 * e["vel"] ** 2) / FS); y = lp(y, k)  # a softer stroke is duller
            if "pm" in e and (not real or r.random() < .5): y = y * np.exp(-np.arange(len(y)) / FS * 6.9 / (e["pm"] * 3)).astype("float32"); y = y if real else lp(y, np.exp(-2 * np.pi * 1200 / FS))
            if e["kind"] == DEAD: y = y * np.exp(-np.arange(len(y)) / FS * 6.9 / r.uniform(.03, .06)).astype("float32")
            nxt = es[i + 1]["t"] if i + 1 < len(es) else 1e9; k = len(y) - m; k = min(k, int(.005 * FS)) if nxt * FS - z < k else k; w = np.ones(m + k, "float32"); w[m:] = np.linspace(1, 0, k) ** 2; b = min(n, a + m + k); out[a:b] += (y[:m + k] * w)[:b - a]
            if e["kind"] == DEAD: notes.append([e["t"], e["t"] + .04, s, 0, DEAD, 0, e["vel"]]); continue
            h = np.sqrt(np.convolve(y[:m] ** 2, np.ones(441) / 441, "same")[::147] + 1e-12); top = h[:max(4, int(.1 * FS / 147))].max(); q = np.flatnonzero(h[int(.03 * FS / 147):] < top * .04); end = min(z / FS, e["t"] + .03 + q[0] * 147 / FS) if len(q) else z / FS; mi = e["m"] + drop + (low if s == 5 else 0)
            notes.append([e["t"], end, s, mi, PICK, 0, e["vel"]]); P[s, int(e["t"] * SR / HOP):int(end * SR / HOP)] = e["m"] + off_
    y = out[:n] + 10 ** (-r.uniform(55, 80) / 20) * r.normal(size=n).astype("float32") * (np.abs(out).max() + 1e-6); return y / (np.abs(y).max() + 1e-9), sorted(notes), P, dict(who=who, tune=tune, drop=drop, detune=dt, tilt=tl)


def lp(y, k):
    from scipy.signal import lfilter
    return lfilter([1 - k], [1, -k], y).astype("float32")


def take(seed, T=30., held=False, drive=None, dry=False):
    """-> 44.1 kHz guitar through an amp (dry: before it), rows, pitch, meta: like sampler.take"""
    r = np.random.default_rng(seed); ev = score(r, T, held); y, notes, P, m = render(r, ev, T, held)
    if dry: return y, notes, P, dict(style=20, drive=-1, **m)
    if held:
        from exp_strum_data import own
        g = int(r.integers(0, 3)) if drive is None else drive; w, kind = (own(y, r, g) if g else y).astype("float32"), 20 + g
    else: w, kind = amp(r, y, int(r.choice(4, p=[.25, .2, .3, .25])) if drive is None else drive)
    return np.asarray(w, "float32"), notes, P, dict(style=20, drive=kind, **m)
