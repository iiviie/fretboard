"""Lessons for the strum round (strum_train.py reads them; train_gpu.py and train_tab.py must not: rows of kind 8 and 9 are not notes).
python strum_data.py amped SET FIRST SHARDS [PER]     the strummer through random amps, half of them with a trace of band
python strum_data.py egdb  SET FIRST SHARDS [PER]     EGDB's strummed training pieces, labels audited (run strum_audit.py egdb first), direct and through its amps
python strum_data.py split SET FIRST SHARDS [PER]     both of these laid over a band, coded and split (CUDA, after split_gpu.py fetch)
Rows: [t, off, string, midi, kind, bend, vel]; kind 9 = a note may start and sound here that no label has, 8 = this ringing note may have been struck again.
JOBS sets the number of processes."""
import os; os.environ.setdefault("OMP_NUM_THREADS", "1")
import sys, time, glob, numpy as np, soundfile as sf
from pathlib import Path
from functools import partial, lru_cache
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import resample, resample_poly
from video_tabs import strummer
from video_tabs.notes import DATA, OPEN
from video_tabs.synth import FS, SR, HOP, amp, bq
T = 30.; L = int(T * FS); N = int(T * SR); F = N // HOP + 1; UNSURE = 9; AGAIN = 8


@lru_cache(1)
def bands():
    """backings without guitar: MUSDB18's on Colab, reels' (not the exam's) on the Mac"""
    B = sorted(map(str, (Path.home() / "datasets/backing").glob("*.flac")))
    if not B: from make_split import backings; B = backings(exam=False)
    return B


@lru_cache(1)
def pieces():
    """EGDB's training pieces with strums, and how often to use each: by how many strings go at once, the low E counting double, evened out"""
    import egdb; H = set(egdb.held()); o = {}
    for f in sorted((DATA / "audit").glob("egdb_*.npy")):
        i = int(f.stem.split("_")[1])
        if i in H: continue
        q = np.load(f); q = q[q[:, 5] < 2]; t = q[:, 0]; g = np.array([(np.abs(t - x) < .05).sum() for x in t]); w = (g >= 4).sum() + ((g >= 4) & (q[:, 2] == 5)).sum()
        if w > 8: o[i] = float(w) ** .5
    return o


@lru_cache(300)
def rows(i): return np.load(DATA / f"audit/egdb_{i}.npy")


def egdb_take(seed):
    """like egdb.take, only strummed pieces, audited labels, and what is unsure marked as such"""
    import egdb; r = np.random.default_rng(seed); W = pieces(); K = list(W); p_ = np.array(list(W.values())); p_ /= p_.sum(); up = float(r.choice([0, 0, 0, -3, -2, -1, 1, 2, 3])) + r.uniform(-.3, .3); k = 2 ** (up / 12); a = "DI" if r.random() < .45 else egdb.AMPS[r.integers(5)]; a = a if (egdb.D / f"audio_{a}/{K[0]}.wav").exists() else "DI"; y = np.zeros(int(T * FS * k) + 2000, "float32"); R = []; p = 0
    while p < len(y) - FS:
        i = int(r.choice(K, p=p_)); q = rows(i); x = egdb.sound(i, a); s = max(0, int((q[0, 0] - r.uniform(.1, .5)) * FS)) if r.random() < .3 else int(r.integers(0, max(1, len(x) - 8 * FS))); x = x[s:]; e = min(len(x), len(y) - p, int(r.uniform(8, 30) * FS)); y[p:p + e] += x[:e] / (np.abs(x).max() + 1e-6); d = p / FS - s / FS
        for t, z, st, m, v, c in q:
            if t * FS - s < 0 <= z * FS - s and c < 2: R.append((p / FS, min(z + d, (p + e) / FS), st, m, v, 2)); continue  # already ringing where the cut is: no onset there, but it sounds
            if 0 <= t * FS - s < e - 2000: R.append((t + d, min(z + d, (p + e) / FS), st, m, v, c))
        p += e
    y = resample(y, int(len(y) / k)).astype("float32")[:L]; m0 = int(round(up)); o = []; P = np.zeros((6, F), "float16")
    for t, z, s, m, v, c in R:
        t, z = t / k, min(z / k, T)
        if t > T - .1: continue
        o.append([t, z, int(s), m + m0, {0: 0, 1: 0, 2: UNSURE, 3: AGAIN}[int(c)], 0, v / 100])
        if c < 2: P[int(s), int(t * SR / HOP):int(z * SR / HOP)] = m + up
    if a == "DI": y, kind = amp(r, y, int(r.choice(4, p=[.2, .2, .3, .3])))
    else:
        kind = 10 + egdb.AMPS.index(a); y = y + r.normal(size=len(y)) * 10 ** (r.uniform(-80, -50) / 20)
        for _ in range(3): y = bq(y, np.exp(r.uniform(np.log(90), np.log(6000))), r.uniform(.6, 3), r.uniform(-7, 6), FS)
    return np.asarray(y, "float32"), sorted(o), P, dict(style=21, drive=kind)


def guitar(seed, what):
    g, n, p, m = strummer.take(seed) if what == "amped" else egdb_take(seed); g = np.pad(g, (0, max(0, L - len(g))))[:L]; return g / (np.sqrt((g ** 2).mean()) + 1e-9), np.array(n, "float32").reshape(-1, 7), np.pad(p, ((0, 0), (0, max(0, F - p.shape[1]))))[:, :F].astype("float16"), (str(m["style"]), str(m["drive"]))


def one(seed, what):
    g, n, p, m = guitar(seed, what); r = np.random.default_rng(seed + 9 * 10 ** 8); B = bands()
    if B and r.random() < .5:
        from make_split import backing
        b = backing(r, B).mean(1)[:L]; e = np.sqrt((b ** 2).mean()); g = g + b / (e + 1e-6) * 10 ** (-r.uniform(12, 34) / 20) * (e > 1e-4)
    if r.random() < .3: d = int(r.uniform(.004, .03) * FS); g[d:] += r.uniform(.15, .4) * g[:-d].copy()
    y = resample_poly(g, 1, 2)[:N]; return (y / (np.abs(y).max() + 1e-9) * 30000).astype("int16"), n, p, m


def over(seed):
    """a lesson over a band, coded as a phone app does it; split later, many at once"""
    import subprocess, tempfile; from make_split import mix
    r = np.random.default_rng(seed + 11 * 10 ** 8); g, n, p, m = guitar(seed, "amped" if r.random() < .6 else "egdb"); y = mix(r, g, bands()).astype("float32"); k = int(r.choice([96, 128]))
    with tempfile.TemporaryDirectory() as t: sf.write(f"{t}/a.wav", y, FS, subtype="PCM_16"); q = lambda *a: subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *a], check=True); q("-i", f"{t}/a.wav", "-c:a", "aac", "-b:a", f"{k}k", f"{t}/a.m4a"); q("-i", f"{t}/a.m4a", "-ar", "44100", f"{t}/b.wav"); y, _ = sf.read(f"{t}/b.wav", dtype="float32", always_2d=True)
    return np.pad(y, ((0, max(0, L - len(y))), (0, 0)))[:L], n, p, m, (resample_poly(g, 1, 2) / (np.abs(g).max() + 1e-9) * 32000).astype("int16")


def save(d, A, R, **k):
    d.mkdir(parents=True, exist_ok=True); np.save(d / "audio.npy", A); nt = [q[1] for q in R]; np.savez_compressed(d / "part.npz", pitch=np.stack([q[2] for q in R]), notes=np.concatenate(nt), take=np.repeat(np.arange(len(R)), [len(z) for z in nt]), meta=np.array([q[3] for q in R]), **k); os.replace(d / "part.npz", d / "labels.npz"); return sum(map(len, nt))


if __name__ == "__main__":
    what, name, a, k = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]); PER = int(sys.argv[5]) if len(sys.argv) > 5 else dict(amped=120, egdb=120, split=20)[what]; base = dict(amped=200_000_000, egdb=210_000_000, split=220_000_000)[what]; print(len(bands()), "backings", len(pieces()) if what != "amped" else "", flush=True)
    if what == "split": from split_gpu import splitter, separate; from make_split import kept; net = splitter()
    with ProcessPoolExecutor(int(os.environ.get("JOBS", 3))) as ex:
        for i in range(a, a + k):
            d = DATA / f"synth/{name}/{i:03d}"; t = time.time(); S = [base + i * 1000 + j for j in range(PER)]
            if (d / "labels.npz").exists(): continue
            if what != "split": R = list(ex.map(partial(one, what=what), S, chunksize=2)); print(name, i, save(d, np.stack([q[0] for q in R]), R), "rows %.0f s" % (time.time() - t), flush=True); continue
            R = list(ex.map(over, S)); t1 = time.time(); X = separate(net, np.concatenate([q[0] for q in R])); A = np.zeros((PER, N), "int16"); K = []
            for j in range(PER): z = resample_poly(X[j * L:(j + 1) * L].mean(1), 1, 2)[:N]; K.append(kept(z, R[j][4])); A[j, :len(z)] = (z / (np.abs(z).max() + 1e-9) * 32000).astype("int16")
            K = np.stack(K); print(name, i, save(d, A, R, kept=K), "rows, made %.0f s, split %.0f s, kept median %.0f dB, lost %.0f %%" % (t1 - t, time.time() - t1, np.median(K[K < 90]), 100 * np.mean(K[K < 90] < -15)), flush=True)
