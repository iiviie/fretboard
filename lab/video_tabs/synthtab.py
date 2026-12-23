"""SynthTab (Zang et al. 2024, CC BY-NC 4.0): real tabs played by sampled electric guitars, several pickups each, clean, strings known. Only some songs per
guitar are read, straight out of the big archives (as Guitab's synthtab_fetch.py does).
python synthtab.py fetch SONGS_PER_GUITAR    then   python synthtab.py SET FIRST SHARDS [PER]"""
import os; os.environ.setdefault("OMP_NUM_THREADS", "1")
import sys, re, io, json, time, zipfile, subprocess, urllib.request, numpy as np, soundfile as sf
from pathlib import Path
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
D = Path.home() / "datasets/synthtab"; BOX = "https://rochester.app.box.com"; CLEAN, LABELS = 256306922032, 1486897975091


def url(i): return f"{BOX}/index.php?rm=box_download_shared_file&vanity_name=SynthTab-Full&file_id=f_{i}"


def items(f):
    p = subprocess.run(["curl", "-sL", f"{BOX}/v/SynthTab-Full/folder/{f}"], capture_output=True, text=True).stdout; d = json.loads(re.search(r"postStreamData = (\{.*?\});\s*</script>", p, re.S).group(1)); return [i for v in d.values() if isinstance(v, dict) and "items" in v for i in v["items"]]


class Remote(io.RawIOBase):
    """a file on the web, read piece by piece"""
    def __init__(s, u): s.u0 = u; s.pos = 0; s.go()
    def go(s):
        with urllib.request.urlopen(urllib.request.Request(s.u0, method="HEAD")) as r: s.u = r.geturl(); s.size = int(r.headers.get("X-Box-Original-Content-Length") or r.headers["Content-Length"])
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.pos
    def seek(s, o, w=0): s.pos = o if w == 0 else s.pos + o if w == 1 else s.size + o; return s.pos
    def readinto(s, b):
        n = min(len(b), s.size - s.pos)
        if n <= 0: return 0
        for k in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(s.u, headers={"Range": f"bytes={s.pos}-{s.pos + n - 1}"}), timeout=120) as r: x = r.read()
                if len(x) == n: break
            except OSError: time.sleep(2 * k + 1); s.go()
        else: raise OSError("no answer")
        b[:n] = x; s.pos += n; return n


def far(i): return zipfile.ZipFile(io.BufferedReader(Remote(url(i)), buffer_size=1 << 20))


def one_guitar(a):
    i, name, n, have = a; r = np.random.default_rng(abs(int(i)) % 2 ** 32); z = far(i); L = [x for x in z.infolist() if x.filename.endswith(".flac") and 2e6 < x.file_size < 22e6 and x.filename.split("/")[-2 if x.filename.count("/") > 0 else 0] in have]; o = 0; (D / "audio" / name).mkdir(parents=True, exist_ok=True)
    for x in [L[j] for j in r.permutation(len(L))[:n]]:
        song = x.filename.split("/")[-2]; f = D / "audio" / name / (re.sub(r"[^A-Za-z0-9]+", "_", song)[:80] + ".flac")
        try:
            if not f.exists(): f.write_bytes(z.read(x)); f.with_suffix(".song").write_text(song)
            o += 1
        except Exception as e: print(name, song, type(e).__name__, flush=True)
    print(name, o, "songs of", len(L), flush=True); return o


def fetch(n):
    D.mkdir(parents=True, exist_ok=True); z = D / "labels.zip"
    if not z.exists(): subprocess.run(["curl", "-sL", "--retry", "5", "-o", str(z), url(LABELS)], check=True)
    have = {x.split("/")[-2] for x in zipfile.ZipFile(z).namelist() if x.endswith(".jams")}; G = [(i["id"], i["name"][:-4], n, have) for i in items(CLEAN) if i["name"].endswith(".zip") and "allpaths" not in i["name"]]; print(len(have), "songs with labels,", len(G), "guitars", flush=True)
    with ThreadPoolExecutor(12) as ex: list(ex.map(one_guitar, G))
    J = {x.split("/")[-2]: x for x in zipfile.ZipFile(z).namelist() if x.endswith(".jams")}; q = zipfile.ZipFile(z)
    for f in D.glob("audio/*/*.song"):
        j = json.loads(q.read(J[f.read_text()])); T = [a for a in j["annotations"] if a["namespace"] == "note_tab"]; tp = [a for a in j["annotations"] if a["namespace"] == "tempo"][0]["data"]; s = 60. / tp[0]["value"] / 960.; L = sorted((x["time"] * s, (x["time"] + x["duration"]) * s, a["sandbox"]["string_index"] - 1, a["sandbox"]["open_tuning"] + x["value"]["fret"], 90) for a in T for x in a["data"] if a["sandbox"]["string_index"] <= 6); np.save(f.with_suffix(".npy"), np.array(L, "float32").reshape(-1, 5))
    print("ready", len(list(D.glob("audio/*/*.npy"))), "songs", flush=True)


@lru_cache(1)
def songs():
    """[(guitar, file)] whose labels sit on the attacks"""
    ok = D / "good.json"; return [(g, Path(f)) for g, f in json.loads(ok.read_text())]


def fits(f):
    """seconds the attacks lie after the labels, and how sharply they agree"""
    from prepare_real import lag
    L = np.load(f.with_suffix(".npy")); n = sf.info(f); L = L[(L[:, 0] > 5) & (L[:, 0] < 65)]
    if len(L) < 40 or len(L) > 900: return None
    y, sr = sf.read(f, frames=int(66 * n.samplerate), dtype="float32", always_2d=True); y = y.mean(1); d, v = lag(y, L); return str(f), float(d), float(v)


def check():
    F = sorted(D.glob("audio/*/*.flac"))
    with ProcessPoolExecutor(10) as ex: R = [r for r in ex.map(fits, [f for f in F if f.with_suffix(".npy").exists()], chunksize=4) if r]
    d = np.array([r[1] for r in R]); v = np.array([r[2] for r in R]); m = float(np.median(d)); good = [(Path(r[0]).parent.name, r[0]) for r in R if abs(r[1] - m) <= .021 and r[2] > 1.8]; (D / "good.json").write_text(json.dumps(good)); (D / "lag.json").write_text(json.dumps(m)); import collections; print(len(R), "songs, label shift median %.3f" % m, "spread", np.round(np.percentile(d, [5, 25, 75, 95]), 2), "sharp", np.round(np.percentile(v, [5, 50]), 1), "good", len(good), dict(collections.Counter(g for g, _ in good)), flush=True)


def take(seed, T=30.0):
    from scipy.signal import resample
    from video_tabs.synth import FS, SR, HOP, amp
    r = np.random.default_rng(seed); S = songs(); G = sorted({g for g, _ in S}); g = G[r.integers(len(G))]; Q = [f for q, f in S if q == g]; f = Q[r.integers(len(Q))]; L = np.load(f.with_suffix(".npy")); F = int(T * SR) // HOP + 1; up = float(r.choice([0, 0, 0, 0, -2, -1, 1, 2])) + r.uniform(-.25, .25); k = 2 ** (up / 12); n = sf.info(f); need = int(T * n.samplerate * k) + 2000; a = 0
    for _ in range(12):  # somewhere with notes in it
        a = int(r.integers(0, max(1, n.frames - need))); c = ((L[:, 0] * n.samplerate > a) & (L[:, 0] * n.samplerate < a + need)).sum()
        if c >= 25: break
    y, sr = sf.read(f, start=a, frames=need, dtype="float32", always_2d=True); y = y.mean(1); y = resample(y, int(len(y) / k * FS / sr)).astype("float32")[:int(T * FS)]; m0 = int(round(up)); o = []; P = np.zeros((6, F), "float16"); before = {}
    for t, z, s, m, v in L:
        same = before.get((int(s), int(m)), -9); before[int(s), int(m)] = z; t, z = (t - a / sr) / k, min((z - a / sr) / k, T)
        if t < 0 or t > min(T, len(y) / FS) - .1: continue
        o.append([t, z, int(s), m + m0, 0, 0, v / 100]); P[int(s), int(t * SR / HOP):int(z * SR / HOP)] = m + up
    w, kind = amp(r, y / (np.abs(y).max() + 1e-6), int(r.choice(4, p=[.25, .2, .3, .25]))); return np.asarray(w, "float32"), sorted(o), P, dict(style=6, drive=f"{g}:{kind}")


def one(seed):
    from scipy.signal import resample_poly
    from video_tabs.synth import SR
    g, n, p, m = take(seed); y = resample_poly(g, 1, 2)[:int(30 * SR)]; y = np.pad(y, (0, int(30 * SR) - len(y))); return (y / (np.abs(y).max() + 1e-6) * 30000).astype("int16"), np.array(n, "float32").reshape(-1, 7), p, (str(m["style"]), str(m["drive"]))


if __name__ == "__main__":
    if sys.argv[1] == "fetch": fetch(int(sys.argv[2])); check(); sys.exit()
    if sys.argv[1] == "check": check(); sys.exit()
    from video_tabs.notes import DATA
    s, a, k = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); PER = int(sys.argv[4]) if len(sys.argv) > 4 else 120
    with ProcessPoolExecutor(int(os.environ.get("JOBS", 3))) as ex:
        for i in range(a, a + k):
            t = time.time(); R = list(ex.map(one, [170_000_000 + i * 1000 + j for j in range(PER)], chunksize=2)); d = DATA / f"synth/{s}/{i:03d}"; d.mkdir(parents=True, exist_ok=True); np.save(d / "audio.npy", np.stack([q[0] for q in R]))
            np.savez_compressed(d / "labels.npz", notes=np.concatenate([q[1] for q in R]), take=np.concatenate([np.full(len(q[1]), j) for j, q in enumerate(R)]), pitch=np.stack([q[2] for q in R]), meta=np.array([q[3] for q in R])); print(s, i, sum(len(q[1]) for q in R), "notes %.0f s" % (time.time() - t), flush=True)
