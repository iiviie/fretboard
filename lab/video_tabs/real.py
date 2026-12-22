"""A 30 s take of real playing, re-amped at random: (guitar 44.1 kHz, notes, pitch, meta), like sampler.take."""
import numpy as np, soundfile as sf
from functools import lru_cache
from scipy.signal import resample
from video_tabs.synth import FS, SR, HOP, OPEN, amp
from video_tabs.notes import DATA
T = 30.0; F = int(T * SR) // HOP + 1  # label shift: GuitarSet's sit 15 ms late (data/bias.py)


@lru_cache(1)
def names():
    g = sorted((DATA / "real").glob("gs_*.flac")); t = sorted((DATA / "real").glob("P*.flac")); return g, t


def take(seed):
    r = np.random.default_rng(seed); g, t = names(); f = (g if r.random() < .72 else t)[0:]; f = f[r.integers(len(f))]; L = np.load(f.with_suffix(".npy")); L[:, :2] += -.015 if f.name[0] == "g" else .005; n = sf.info(f).frames; up = float(r.choice([0, 0, 0, -3, -2, -1, 1, 2, 3])) + r.uniform(-.3, .3)
    k = 2 ** (up / 12); need = int(T * FS * k) + 2000; a = int(r.integers(0, max(1, n - need))); y, _ = sf.read(f, start=a, frames=need, dtype="float32"); y = resample(y, int(len(y) / k)).astype("float32")[:int(T * FS)]  # faster and higher, or slower and lower
    m0 = int(round(up)); o = []; P = np.zeros((6, F), "float16"); drive = None
    for q in L:
        x, z = (q[0] - a / FS) / k, (q[1] - a / FS) / k
        if x < 0 or x > len(y) / FS - .1: continue
        s = int(q[2]); o.append([x, min(z, T), s, q[3] + m0, 0, 0, q[4] / 100]); i, j = int(x * SR / HOP), int(min(z, T) * SR / HOP); P[s, i:j] = q[3] + up
    if "Mute" in f.name and r.random() < .7: drive = int(r.choice([2, 3]))
    w, kind = amp(r, y / (np.abs(y).max() + 1e-9), drive); return w, sorted(o), P, dict(style=9 if f.name[0] == "g" else 8, drive=kind)
