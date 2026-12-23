"""EGDB (Chen et al. 2022): 240 pieces of electric guitar, exact labels with strings, each direct and through five real amps.
Every tenth piece is held out (held()), RealData is for testing only.   python egdb.py SET FIRST SHARDS [PER]"""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, time, mido, numpy as np, soundfile as sf
from pathlib import Path
from functools import lru_cache
from scipy.signal import resample, resample_poly
from video_tabs.synth import FS, SR, HOP, amp, bq
from video_tabs.notes import DATA, OPEN
D = Path.home() / "datasets/egdb"; AMPS = ("Marshall", "Mesa", "Plexi", "Ftwin", "JCjazz"); T = 30.0; F = int(T * SR) // HOP + 1; SHIFT = 0.


BROKEN = {1, 6, 10, 11, 12, 23, 40, 47, 50, 89, 90, 91}  # labels off the neck or missing; whole() finds the rest


TWINS = {20, 70, 80, 110, 140, 170, 200}         # held out, but their music is also in a training piece (runs of ten equal notes: .16 to all of it): not for claims
def held(): return [i for i in range(10, 241, 10) if whole(i)]


@lru_cache(400)
def whole(i):
    """nearly every written note is playable where it is written"""
    n = sum(x.type == "note_on" and x.velocity > 0 for x in mido.MidiFile(D / f"audio_label/{i}.midi")); return i not in BROKEN and n >= 20 and len(label(i)) >= .97 * n


@lru_cache(400)
def label(i):
    """[t, off, string, midi, vel]: channel 0 is the high e"""
    now = 0; on = {}; o = []
    for x in mido.MidiFile(D / f"audio_label/{i}.midi"):
        now += x.time
        if x.type not in ("note_on", "note_off"): continue
        k = (x.channel, x.note)
        if k in on: t, v = on.pop(k); o.append((t + SHIFT, now + SHIFT, x.channel, x.note, v))
        if x.type == "note_on" and x.velocity > 0: on[k] = (now, x.velocity)
    return np.array([q for q in sorted(o) if q[1] - q[0] > .02 and q[2] < 6 and 0 <= q[3] - OPEN[int(q[2])] <= 24], "float32").reshape(-1, 5)


def sound(i, a):
    y, sr = sf.read(D / f"audio_{a}/{i}.wav", dtype="float32", always_2d=True); y = y.mean(1); return resample_poly(y, 147, 160).astype("float32") if sr == 48000 else y


def take(seed):
    r = np.random.default_rng(seed); H = set(held()); up = float(r.choice([0, 0, 0, -3, -2, -1, 1, 2, 3])) + r.uniform(-.3, .3); k = 2 ** (up / 12); a = "DI" if r.random() < .4 else AMPS[r.integers(5)]; y = np.zeros(int(T * FS * k) + 2000, "float32"); L = []; p = 0
    while p < len(y) - FS:
        i = int(r.integers(1, 241))
        if i in H or not whole(i): continue
        q = label(i)
        if not len(q): continue
        x = sound(i, a); s = max(0, int((q[0, 0] - r.uniform(.1, .5)) * FS)) if p or r.random() < .6 else int(r.integers(0, max(1, len(x) - 8 * FS))); x = x[s:]; e = min(len(x), len(y) - p); y[p:p + e] += x[:e] / (np.abs(x).max() + 1e-6)
        L += [(t - s / FS + p / FS, o - s / FS + p / FS, st, m, v) for t, o, st, m, v in q if t * FS >= s and (t * FS - s) < e - 2000]; p += e
    y = resample(y, int(len(y) / k)).astype("float32")[:int(T * FS)]; m0 = int(round(up)); o = []; P = np.zeros((6, F), "float16")
    for t, z, s, m, v in L:
        t, z = t / k, min(z / k, T)
        if t < 0 or t > T - .1: continue
        o.append([t, z, int(s), m + m0, 0, 0, v / 100]); P[int(s), int(t * SR / HOP):int(z * SR / HOP)] = m + up
    if a == "DI": y, kind = amp(r, y, int(r.choice(4, p=[.15, .2, .3, .35])))
    else:
        kind = 10 + AMPS.index(a); y = y + r.normal(size=len(y)) * 10 ** (r.uniform(-80, -50) / 20)
        for _ in range(3): y = bq(y, np.exp(r.uniform(np.log(90), np.log(6000))), r.uniform(.6, 3), r.uniform(-7, 6), FS)
    return np.asarray(y, "float32"), sorted(o), P, dict(style=6, drive=kind)


def one(seed):
    g, n, p, m = take(seed); y = resample_poly(g, 1, 2)[:int(T * SR)]; y = np.pad(y, (0, int(T * SR) - len(y))); return (y / (np.abs(y).max() + 1e-6) * 30000).astype("int16"), np.array(n, "float32").reshape(-1, 7), p, (str(m["style"]), str(m["drive"]))


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    s, a, k = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); PER = int(sys.argv[4]) if len(sys.argv) > 4 else 120
    with ProcessPoolExecutor(int(os.environ.get("JOBS", 3))) as ex:
        for i in range(a, a + k):
            t = time.time(); R = list(ex.map(one, [130_000_000 + i * 1000 + j for j in range(PER)], chunksize=2)); d = DATA / f"synth/{s}/{i:03d}"; d.mkdir(parents=True, exist_ok=True); np.save(d / "audio.npy", np.stack([q[0] for q in R]))
            np.savez_compressed(d / "labels.npz", notes=np.concatenate([q[1] for q in R]), take=np.concatenate([np.full(len(q[1]), j) for j, q in enumerate(R)]), pitch=np.stack([q[2] for q in R]), meta=np.array([q[3] for q in R])); print(s, i, sum(len(q[1]) for q in R), "notes %.0f s" % (time.time() - t), flush=True)
