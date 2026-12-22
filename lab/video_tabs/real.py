"""A 30 s take of real playing, re-amped at random: (guitar 44.1 kHz, notes, pitch, meta), like sampler.take.
GuitarSet's six players; Guitar-TECHS players 1 and 2: scales and techniques as they are, chords cut apart and strummed in new orders."""
import numpy as np, soundfile as sf
from functools import lru_cache
from scipy.signal import resample
from video_tabs.synth import FS, SR, HOP, OPEN, amp
from video_tabs.notes import DATA
T = 30.0; F = int(T * SR) // HOP + 1  # label shift: GuitarSet's sit 15 ms late (data/bias.py)


@lru_cache(1)
def names():
    a = sorted((DATA / "real").glob("*.flac")); g = [f for f in a if f.name[:2] == "gs"]; c = [f for f in a if any(w in f.name for w in ("Set", "Drop"))]; return g, [f for f in a if f not in g and f not in c], c


@lru_cache(3)
def load(f):
    L = np.load(f.with_suffix(".npy")); L[:, :2] += -.015 if f.name[0] == "g" else .005; return sf.read(f, dtype="float32")[0] if f.name[0] == "P" else None, L


def chords(r, C):
    """[(sound, notes)] strummed: real chords of one player, new order, new rhythm"""
    who = r.choice(["P1", "P2"]); fs = [f for f in C if f.name[:2] == who]; pool = []
    for f in r.choice(len(fs), 2, replace=False):
        y, L = load(fs[f]); L = L[np.argsort(L[:, 0])]; cut = np.flatnonzero(np.diff(L[:, 0]) > .6) + 1
        for g in np.split(L, cut):
            if len(g) >= 2: pool.append((y, g, float(g[:, 0].min()), float(g[:, 1].max())))
    pool = [pool[i] for i in r.choice(len(pool), min(len(pool), int(r.integers(2, 7))), replace=False)]; st = r.uniform(.11, .42); y = np.zeros(int((T + 8) * FS), "float32"); o = []; t = r.uniform(.05, .5)
    pat = [(int(r.integers(len(pool))), int(r.choice([1, 1, 2, 2, 3, 4, 6, 8])), r.random() < .3) for _ in range(int(r.integers(3, 9)))]; i = 0
    while t < T + 6:
        k, n, short = pat[i % len(pat)]; i += 1; d = n * st; Y, g, a, z = pool[k]; roll = g[:, 0].max() - a
        if d < roll + .06: d = np.ceil((roll + .06) / st) * st
        ring = min(d * (r.uniform(.45, .8) if short else 1.), z - a + .3); s0 = int((a - .012) * FS); x = Y[max(0, s0):s0 + int((ring + .02) * FS)].copy()
        if len(x) < 2000: t += d; continue
        f = int(.006 * FS); x[:f] *= np.linspace(0, 1, f); x[-3 * f:] *= np.linspace(1, 0, 3 * f); p = int((t - .012) * FS); x = x * r.uniform(.6, 1) / (np.abs(x).max() + 1e-6); e = min(len(x), len(y) - p); y[p:p + e] += x[:e]
        o += [(t + q[0] - a, t + min(q[1] - a, ring), q[2], q[3], q[4]) for q in g if q[0] - a < ring - .03]; t += d  # strings struck after the cut are not in the sound
    return y, np.array(o, "float32")


def take(seed):
    r = np.random.default_rng(seed); g, t, c = names(); u = r.random(); up = float(r.choice([0, 0, 0, -3, -2, -1, 1, 2, 3])) + r.uniform(-.3, .3); k = 2 ** (up / 12); need = int(T * FS * k) + 2000; drive = None; style = 9
    if u < .28 and c: y, L = chords(r, c); a = 0; y = y[:need]; style = 7; drive = int(r.choice(4, p=[.12, .18, .3, .4]))
    else:
        f = (g if u < .82 else t); f = f[r.integers(len(f))]; _, L = load(f); n = sf.info(f).frames; a = int(r.integers(0, max(1, n - need))); y, _ = sf.read(f, start=a, frames=need, dtype="float32"); style = 9 if f.name[0] == "g" else 8
        if "Mute" in f.name and r.random() < .7: drive = int(r.choice([2, 3]))
        if "comp" in f.name: drive = int(r.choice(4, p=[.12, .18, .3, .4]))
    y = resample(y, int(len(y) / k)).astype("float32")[:int(T * FS)]; m0 = int(round(up)); o = []; P = np.zeros((6, F), "float16")  # faster and higher, or slower and lower
    for q in L:
        x, z = (q[0] - a / FS) / k, (q[1] - a / FS) / k
        if x < 0 or x > len(y) / FS - .1: continue
        s = int(q[2]); o.append([x, min(z, T), s, q[3] + m0, 0, 0, q[4] / 100]); i, j = int(x * SR / HOP), int(min(z, T) * SR / HOP); P[s, i:j] = q[3] + up
    w, kind = amp(r, y / (np.abs(y).max() + 1e-9), drive); return w, sorted(o), P, dict(style=style, drive=kind)
