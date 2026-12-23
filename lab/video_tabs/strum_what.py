"""What makes a strum hard to hear? The same 40 s of whole strums (guitars nobody trained on), one thing changed at a time.   used by strum_dev.py make what"""
import numpy as np
from scipy.signal import butter, sosfilt, lfilter, fftconvolve
from video_tabs import strummer
from video_tabs.notes import OPEN
from exp_strum_data import own
SR = 44100; SH = "133211 x02210 022100 x32010 320003 022000 x02220 x02010 020100 x24442".split(); DRONE = "079900 x7980x 0x9900 577600 002200 0x7600 x02200 x46600".split()


def score(r, gap=.5, spread=.015, up=False, per=4, chords=SH, pm=False, slide=True, T=40.):
    ev = []; t = .3; k = 0; ch = None
    while t < T - 1:
        if k % per == 0:
            c = chords[(k // per) % len(chords)]; b = int(r.integers(0, 8)) if "0" not in c[1:] or slide and r.random() < .5 and chords is SH else 0
            ch = [(s, f + b) for s, f in strummer.parse(c)]
        g = sorted(ch, key=lambda x: -x[0]); g = g[::-1] if up else g
        for j, (s, f) in enumerate(g):
            e = dict(t=t + spread * j / max(1, len(g) - 1), off=t + gap * (per - k % per), s=s, m=OPEN[s] + f, kind=0, vel=.8)
            if pm: e["pm"] = .25
            ev.append(e)
        t += gap; k += 1
    return ev


def filt(y, f, kind, n=2): return sosfilt(butter(n, f, kind, fs=SR, output="sos"), y).astype("float32")


def squash(y, ratio=.85):
    e = np.sqrt(np.maximum(lfilter([.0006], [1, -.9994], y.astype("float64") ** 2), 1e-9)); return (y / np.maximum(e, .004) ** ratio).astype("float32")


def hall(y, r): n = int(1.6 * SR); i = r.normal(size=n) * 10 ** (-3 * np.arange(n) / n); i /= np.sqrt((i ** 2).sum()); return (y + .4 * fftconvolve(y, i)[:len(y)]).astype("float32")


def bassline(ev, T, r, n):
    """a bass guitar on the root an octave down, with every chord"""
    B = strummer.library(("strings_idmt",)); y = np.zeros(n, "float32"); t = np.array(sorted({round(e["t"], 3) for e in ev if e["s"] >= 4})); last = -1
    for e in sorted(ev, key=lambda e: (e["t"], -e["s"])):
        if e["t"] < last + .24: continue
        last = e["t"]; m = e["m"] - 12; m += 12 * (m < 28); x, p0, _ = strummer.pickone(r, B, 5, max(40, m), False, "F1"); k = int(.24 * SR * 2); a = int(e["t"] * SR); z = strummer.read(x, 2 ** ((m - p0) / 12) * np.arange(k)); z = filt(z, 700, "low") * np.linspace(1, 0, k) ** .3; y[a:a + k] += z[:max(0, n - a)]
    return y / (np.abs(y).max() + 1e-9)


CASES = {  # name: (score, sound, amp 0 clean 1 crunch 2 gain, what is done to the amped sound)
    "base": ({}, {}, 1, None), "clean": ({}, {}, 0, None), "gain": ({}, {}, 2, None), "fast .25 s": (dict(gap=.25), {}, 1, None), "faster .15 s": (dict(gap=.15, per=8), {}, 1, None), "slow 1 s": (dict(gap=1., per=2), {}, 1, None),
    "spread 3 ms": (dict(spread=.003), {}, 1, None), "spread 40 ms": (dict(spread=.04), {}, 1, None), "spread 60 ms": (dict(spread=.06), {}, 1, None), "up strokes": (dict(up=True), {}, 1, None), "new chord each time": (dict(per=1), {}, 1, None), "one chord 16 times": (dict(per=16), {}, 1, None),
    "strings 10 ct off": ({}, dict(detune=.10), 1, None), "strings 20 ct off": ({}, dict(detune=.20), 1, None), "half a tone down, off pitch": ({}, dict(shift=-.5), 1, None), "whole tone down": ({}, dict(drop=-2), 1, None),
    "low strings -10 dB": ({}, dict(tilt=-10.), 1, None), "high strings -10 dB": ({}, dict(tilt=10.), 1, None), "palm muted": (dict(pm=True), {}, 1, None), "open strings droning": (dict(chords=DRONE), {}, 1, None), "droning, clean": (dict(chords=DRONE), {}, 0, None), "droning, gain": (dict(chords=DRONE), {}, 2, None),
    "thin: no lows under 200": ({}, {}, 1, lambda y, r: filt(y, 200, "high", 4)), "dark: no highs over 1.5k": ({}, {}, 1, lambda y, r: filt(y, 1500, "low", 4)), "squashed": ({}, {}, 1, lambda y, r: squash(y)), "hall": ({}, {}, 1, hall), "squashed clean": ({}, {}, 0, lambda y, r: squash(y)), "bass guitar under it": ({}, {}, 1, "bass")}


def make():
    from strum_dev import put
    for k, (sc, so, g, post) in CASES.items():
        r = np.random.default_rng(5); ev = score(r, **sc); s = dict(so); sh = s.pop("shift", 0.); y, rows, P, m = strummer.render(np.random.default_rng(6), ev, 40., held=True, who="I1", **{**dict(detune=.03, tilt=0., drop=0), **s})
        if sh: from scipy.signal import resample; n = len(y); y = resample(y, int(n / 2 ** (sh / 12))).astype("float32"); q = 2 ** (sh / 12); rows = [[a / q, b / q, *x] for a, b, *x in rows]
        y = own(y, np.random.default_rng(8), g).astype("float32") if g else y; y = y / np.abs(y).max()
        y = y + bassline(ev, 40., r, len(y)) * np.sqrt((y ** 2).mean()) / .12 * .8 if post == "bass" else post(y, r) if post else y; put("what_" + k, y, rows, case=k)
    print(len(CASES), "cases")
