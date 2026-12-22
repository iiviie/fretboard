"""Training takes that went through the real separator.   python make_split.py SET FIRST_SHARD SHARDS [synth|held|real]

A guitar take (generated, or a labelled recording re-amped), laid over the backing of a real reel or a multitrack, coded like
Instagram codes it, split by megaguitar, and what comes out is the training audio. One shard = 20 takes of 30 s.
Reels of songs in the evaluation set never lend their backing.
"""
import sys, json, glob, subprocess, time, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from scipy.signal import resample_poly
from video_tabs import synth, sampler
from video_tabs.notes import DATA
from make_data import SONGS, T, N, F

RS = Path.home() / "htdemucs-rs"; SR = 44100; L = int(T * SR); PER = 20
EVAL = ("reflection", "zeher", "killshot", "avivi", "neighbo")


def backings(exam=False):
    """every eighth reel is kept back for the exam"""
    o = []
    for f in sorted(glob.glob(str(DATA / "rsep/*/no_guitar.flac"))):
        i = DATA / f"reels/{Path(f).parent.name}.info.json"; t = json.loads(i.read_text()).get("description", "") or ""
        if not any(w in t.lower() for w in EVAL): o.append(f)
    return [f for i, f in enumerate(o) if (i % 8 == 3) == exam]


def backing(r, B):
    """30 s of stereo band without guitar"""
    if B and (r.random() < .75 or not SONGS):
        for _ in range(9):
            f = B[r.integers(len(B))]; n = sf.info(f).frames
            if n < 8 * SR: continue
            a = int(r.integers(0, max(1, n - L))); x, sr = sf.read(f, start=a, frames=L, dtype="float32", always_2d=True)
            if sr != SR or np.sqrt((x ** 2).mean()) < .01: continue
            return np.pad(x, ((0, L - len(x)), (0, 0)), mode="wrap") if len(x) < L else x
    d = Path(SONGS[r.integers(len(SONGS))]); y = np.zeros((L, 2), "float32")
    for s in ("vocals", "drums", "bass"):
        f = d / f"{s}.wav"
        if f.exists() and r.random() < .8:
            i = sf.info(f); a = int(r.integers(0, max(1, i.frames - L))); x, sr = sf.read(f, start=a, frames=L, dtype="float32", always_2d=True)
            x = x if x.shape[1] == 2 else np.repeat(x, 2, 1); y[:len(x)] += x
    return y


def mix(r, g, B):
    """g: mono 44.1 kHz guitar"""
    g = g[:L] / (np.sqrt((g ** 2).mean()) + 1e-9); p = r.uniform(-.25, .25) if r.random() < .35 else 0.; G = np.stack([g * (1 - max(0, p)), g * (1 + min(0, p))], 1)
    if r.random() < .3:  # a short room or a wide double of the same take
        d = int(r.uniform(.004, .03) * SR); G[d:, r.integers(2)] += r.uniform(.15, .5) * g[:-d]
    y = G
    if r.random() > .1:
        b = backing(r, B); e = np.sqrt((b ** 2).mean())
        if e > 1e-4: y = G + b / e * 10 ** (-r.uniform(-4, 10) / 20)
    y = y / np.abs(y).max() * r.uniform(.6, 1.6)  # over 1: a limiter works, as on most reels
    return np.tanh(y) if np.abs(y).max() > .95 else y


def generated(seed, held):
    y, notes, pitch, m = sampler.take(seed, T, held=held)
    return y[:L].astype("float32"), np.array(notes, "float32").reshape(-1, 7), np.pad(pitch, ((0, 0), (0, max(0, F - pitch.shape[1]))))[:, :F].astype("float16"), (str(m["style"]), str(m["drive"]))


def one(seed, src, B):
    r = np.random.default_rng(seed + 7 * 10 ** 8)
    if src == "real":
        import real
        g, n, p, m = real.take(seed); n = np.array(n, 'float32').reshape(-1, 7); m = (str(m['style']), str(m['drive']))
    else: g, n, p, m = generated(seed, src == "held")
    g = np.pad(g, (0, max(0, L - len(g))))[:L]
    return mix(r, g, B).astype("float32"), n, p, m, (resample_poly(g, 1, 2) / np.abs(g).max() * 32000).astype("int16")


def kept(a, g, W=11025):
    """how much of the guitar g is left in the stem a, dB per half second (99 = no guitar there to keep)"""
    k = min(len(a), len(g)) // W; a, g = (z[:k * W].astype("float64").reshape(k, W) for z in (a, g)); G = (g * g).sum(1); s = np.abs((a * g).sum(1)); top = np.percentile(G, 90) + 1e-9
    r = 20 * np.log10(32000 * s / (G + 1e-9) + 1e-9); r[G < top * 1e-4] = 99; return r.astype("float32")


def split(y, d):
    d.mkdir(parents=True, exist_ok=True); w = d / "in.wav"; sf.write(w, y, SR, subtype="PCM_16"); k = int(np.random.default_rng(len(y)).choice([96, 128]))
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(w), "-c:a", "aac", "-b:a", f"{k}k", str(d / "in.m4a")], check=True)
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(d / "in.m4a"), "-ar", "44100", str(w)], check=True)
    q = subprocess.run([str(RS / "target/release/htdemucs-rs"), "separate", "-n", "megaguitar", "--weights", str(RS / "weights"), "-o", str(d / "o"), "--mega-chunk-size", "441000", str(w)], capture_output=True, text=True)
    g = list((d / "o").rglob("guitar.wav"))
    if not g: raise RuntimeError(q.stderr[-400:])
    x, _ = sf.read(g[0], dtype="float32", always_2d=True)
    for f in [w, d / "in.m4a", *(d / "o").rglob("*.wav")]: f.unlink()
    return x


if __name__ == "__main__":
    name, a, k = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); src = sys.argv[4] if len(sys.argv) > 4 else "synth"; B = backings(); print(len(B), "backings", flush=True)
    base = dict(synth=70_000_000, held=80_000_000, real=90_000_000)[src]
    with ProcessPoolExecutor(3) as ex:
        nxt = None
        for s in range(a, a + k):
            d = DATA / f"synth/{name}/{s:03d}"
            if (d / "labels.npz").exists(): continue
            t = time.time(); R = list(ex.map(partial(one, src=src, B=B), range(base + s * PER, base + s * PER + PER))); t1 = time.time()
            x = split(np.concatenate([q[0] for q in R]), d); A = np.zeros((PER, N), "int16")
            K = []
            for i in range(PER):
                z = resample_poly(x[i * L:(i + 1) * L].mean(1), 1, 2)[:N]; K.append(kept(z, R[i][4]))
                A[i, :len(z)] = (z / (np.abs(z).max() + 1e-9) * 32000).astype("int16")
            np.save(d / "audio.npy", A); nt = [q[1] for q in R]
            np.savez(d / "labels.npz", pitch=np.stack([q[2] for q in R]), notes=np.concatenate(nt), take=np.repeat(np.arange(PER), [len(z) for z in nt]), meta=np.array([q[3] for q in R]), kept=np.stack(K))
            print(s, src, "made %.0f s, split %.0f s" % (t1 - t, time.time() - t1), sum(map(len, nt)), "notes, kept median %.0f dB, lost %.0f %%" % (np.median(np.stack(K)[np.stack(K) < 90]), 100 * np.mean(np.stack(K)[np.stack(K) < 90] < -15)), flush=True)
