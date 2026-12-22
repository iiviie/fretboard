"""Labelled recordings of real playing -> data/real/<id>.flac (44.1 kHz mono, direct or pickup) and .npy [t, off, string, midi, vel].

GuitarSet (six players, hexaphonic pickup mixed) and Guitar-TECHS players 1 and 2 (direct input). Player 3 and EGSet12 are for testing only."""
import zipfile, io, json, sys, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import resample_poly
from video_tabs.notes import DATA, OPEN
from make_strings import labels
FS = 44100; D = Path.home() / "datasets"; OUT = DATA / "real"


def flux(y):
    h = 441; n = len(y) // h; S = np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(np.pad(y, (0, 1024)), 1024)[::h][:n] * np.hanning(1024))); S = np.log1p(30 * S); f = np.maximum(0, S[1:] - S[:-1]).sum(1); return np.concatenate([[0], f / (f.max() + 1e-9)])


def lag(y, L, reach=.16):
    """seconds to add to the labels so that they sit on the attacks"""
    f = flux(y); t = np.array([q[0] for q in L]); c = np.arange(-reach, reach + .001, .01); v = [np.interp(t + d, np.arange(len(f)) * .01, f).mean() for d in c]; k = int(np.argmax(v)); return float(c[k]), v[k] / (np.median(v) + 1e-9)


def put(name, y, L):
    sf.write(OUT / f"{name}.flac", y / (np.abs(y).max() + 1e-9) * .95, FS, subtype="PCM_16"); np.save(OUT / f"{name}.npy", np.array(L, "float32")); return name, len(L), round(len(y) / FS)


def gset(n):
    z = zipfile.ZipFile(D / "guitarset/audio_mono-pickup_mix.zip"); a = zipfile.ZipFile(D / "guitarset/annotation.zip"); k = Path(n).stem.replace("_mix", ""); j = json.loads(a.read(next(x for x in a.namelist() if Path(x).stem == k))); L = []; s = 5
    for an in j["annotations"]:
        if an["namespace"] != "note_midi": continue
        for o in an["data"]:
            m = int(round(o["value"])); L.append((o["time"], o["time"] + o["duration"], s, m, 80))
        s -= 1                                                         # low E comes first
    y, sr = sf.read(io.BytesIO(z.read(n)), dtype="float32"); y = y.mean(1) if y.ndim > 1 else y; y = resample_poly(y, FS, sr) if sr != FS else y
    d, q = lag(y, L); return (*put("gs_" + k, y, sorted(L)), round(d, 2), round(q, 1))


def tech(a):
    zf, n = a; q = zipfile.ZipFile(zf); key = Path(n).stem.split("_", 1)[1]; w = [x for x in q.namelist() if x.endswith(".wav") and "directinput" in x and "MACOSX" not in x and Path(x).stem.split("_", 1)[1] == key]
    if not w: return n, 0, 0, 0, 0
    y, sr = sf.read(io.BytesIO(q.read(w[0])), dtype="float32", always_2d=True); y = y.mean(1); y = resample_poly(y, FS, sr) if sr != FS else y
    L = labels(q.open(n)); v0 = .3 * np.median([x[4] for x in L]) if L else 0; short = .15 if "_chords" in zf.name else .04  # player 2's pickup writes low velocities; muted strings leave short ghosts
    L = [x for x in L if x[4] >= v0 and x[1] - x[0] >= short and 0 <= x[3] - OPEN[x[2]] <= 24]
    if len(L) < 5: return n, 0, 0, 0, 0
    d, v = lag(y, L); return (*put(f"{zf.name[:2]}_{key}", y, [(t + d, o + d, s, m, x) for t, o, s, m, x in L]), round(d, 2), round(v, 1))


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True); J = []
    with ProcessPoolExecutor(5) as ex:
        if "gset" in sys.argv:
            N = [n for n in zipfile.ZipFile(D / "guitarset/audio_mono-pickup_mix.zip").namelist() if n.endswith(".wav") and "MACOSX" not in n]; R = list(ex.map(gset, N))
            print("GuitarSet", len(R), "takes", sum(r[1] for r in R), "notes", sum(r[2] for r in R), "s; lag median %.3f, 5-95 %% %.2f %.2f; peak %.1f" % (np.median([r[3] for r in R]), *np.percentile([r[3] for r in R], [5, 95]), np.median([r[4] for r in R])))
        if "tech" in sys.argv or "chords" in sys.argv:
            for z in sorted((D / "guitar-techs").glob("P[12]_chords.zip" if "chords" in sys.argv else "P[12]_*.zip")): J += [(z, n) for n in zipfile.ZipFile(z).namelist() if n.endswith(".mid") and "MACOSX" not in n and not any(w in n for w in ("Bend", "Harmonics"))]
            for r in ex.map(tech, J): print(*r)
