"""Write a training set: data/synth/<name>/audio.i16 (takes x samples), labels.npz.   python make_data.py NAME N [SEED0] [held]

Leakage comes from the Cambridge-MT multitracks in r4/cmtx (vocals, drums, bass). Not from MUSDB's test songs: all
twelve are the backing of the evaluation mixes.
"""
import sys, subprocess, numpy as np, soundfile as sf, glob, time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from functools import partial
from video_tabs import synth
from video_tabs.notes import DATA

T, N, F = 30.0, int(30 * synth.SR), int(30 * synth.SR) // synth.HOP + 1
SONGS = sorted(glob.glob(str(Path.home() / "datasets/r4/cmtx/*")))


def aac(y, kbps):
    c = ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(synth.SR), "-ac", "1", "-i", "-", "-c:a", "aac", "-b:a", f"{kbps}k", "-f", "adts", "-"]
    a = subprocess.run(c, input=y.astype("float32").tobytes(), capture_output=True, check=True).stdout
    b = subprocess.run(["ffmpeg", "-v", "error", "-f", "aac", "-i", "-", "-f", "f32le", "-ar", str(synth.SR), "-ac", "1", "-"], input=a, capture_output=True, check=True).stdout
    z = np.frombuffer(b, "float32")[1024:]  # encoder priming
    return np.pad(z, (0, max(0, len(y) - len(z))))[:len(y)]


def one(seed, held=False):
    y, notes, pitch, m = synth.take(seed, T, held=held); r = np.random.default_rng(seed + 10 ** 7)
    if r.random() < .55 and SONGS:
        d = SONGS[r.integers(len(SONGS))]; st = [s for s in ("vocals", "drums", "bass") if r.random() < .7]; xs = []
        for s in st:
            f = Path(d) / f"{s}.wav"
            if not f.exists(): continue
            i = sf.info(f); a = int(r.integers(0, max(1, i.frames - int(31 * i.samplerate)))); x, sr = sf.read(f, start=a, frames=int(31 * i.samplerate), dtype="float32")
            x = synth.resample_poly(x.mean(1) if x.ndim > 1 else x, 1, 2) if sr == 44100 else None
            if x is not None and len(x) >= N: xs.append(x)
        if xs: y = synth.leak(r, y, xs)
    if held and r.random() < .5: y = synth.flutter(r, y)
    if r.random() < .35: y = synth.ripple(r, y)
    if r.random() < .3: y = aac(np.clip(y / (abs(y).max() + 1e-9) * .9, -1, 1), int(r.choice([32, 48, 64])))
    y = y[:N] / (np.abs(y).max() + 1e-9)
    return (y * 32000).astype("int16"), np.array(notes, "float32").reshape(-1, 7), np.pad(pitch, ((0, 0), (0, max(0, F - pitch.shape[1]))))[:, :F].astype("float16"), (m["style"], m["drive"])


if __name__ == "__main__":
    name, n = sys.argv[1], int(sys.argv[2]); s0 = int(sys.argv[3]) if len(sys.argv) > 3 else 1000000
    d = DATA / "synth" / name; d.mkdir(parents=True, exist_ok=True); t = time.time()
    A = np.lib.format.open_memmap(d / "audio.npy", "w+", "int16", (n, N)); P = np.zeros((n, 6, F), "float16"); notes, idx, M = [], [], []
    with ProcessPoolExecutor(4) as ex:
        for i, (y, e, p, m) in enumerate(ex.map(partial(one, held="held" in sys.argv), range(s0, s0 + n), chunksize=4)):
            A[i] = y; P[i] = p; notes.append(e); idx += [i] * len(e); M.append(m)
            if i % 200 == 199: print(i + 1, round(time.time() - t), "s", flush=True)
    np.savez(d / "labels.npz", pitch=P, notes=np.concatenate(notes), take=np.array(idx), meta=np.array(M)); print("done", round(time.time() - t), "s")
