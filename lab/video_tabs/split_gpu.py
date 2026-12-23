"""The same splitter as on the Mac (Mega 53 BS-RoFormer, guitar head, MIT, github.com/ZFTurbo/Music-Source-Separation-Training v1.0.21) on a CUDA
GPU, making training takes over MUSDB18's drums, bass and vocals.   python split_gpu.py fetch | python split_gpu.py SET FIRST SHARDS [PER]"""
import os; os.environ.setdefault("OMP_NUM_THREADS", "1")
import sys, time, types, subprocess, tempfile, glob, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from scipy.signal import resample_poly
from make_split import mix, generated, kept, L, SR, N
from video_tabs.notes import DATA
D = Path.home() / "datasets"; M = D / "mega53"; REL = "https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/download/v1.0.21/"; CK, YA = "mvsep_mega_model_bs_roformer_53_stems_v1.ckpt", "mvsep_mega_model_bs_roformer_53_stems.yaml"


def fetch():
    sh = lambda c: subprocess.run(c, shell=True, check=True); M.mkdir(parents=True, exist_ok=True)
    sh(f"cd {M}; [ -d msst ] || git clone -q https://github.com/ZFTurbo/Music-Source-Separation-Training msst; for f in {CK} {YA}; do [ -s $f ] || curl -sSL --retry 5 -o $f {REL}$f; done; ls -la; pip install -q beartype rotary_embedding_torch einops pyyaml")
    z = D / "musdb18.zip"; B = D / "backing"; B.mkdir(exist_ok=True)
    if len(list(B.glob("*.flac"))) < 100:
        if not z.exists(): sh(f"cd {D}; for k in 1 2 3 4 5 6 7 8; do aria2c -q -c -x 6 -s 6 -o musdb18.zip.tmp https://zenodo.org/api/records/1117372/files/musdb18.zip/content && mv musdb18.zip.tmp musdb18.zip && break; sleep 10; done; [ -f musdb18.zip ]")
        sh(f"mkdir -p {D}/musdb18; cd {D}/musdb18; unzip -qn {z}"); F = sorted(glob.glob(f"{D}/musdb18/**/*.mp4", recursive=True)); print(len(F), "songs")
        with ProcessPoolExecutor(6) as ex: list(ex.map(band, F))
    print(len(list(B.glob("*.flac"))), "backings ready", flush=True)


def band(f):
    """drums + bass + vocals: guitars live in 'other'"""
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", f, "-filter_complex", "[0:1][0:2][0:4]amix=inputs=3:normalize=0", "-ar", "44100", "-ac", "2", str(D / "backing" / (Path(f).stem.replace("/", "_")[:60] + ".flac"))], check=True)


def splitter(dev="cuda"):
    import torch, yaml
    class Y(yaml.SafeLoader): pass
    Y.add_constructor("tag:yaml.org,2002:python/tuple", lambda l, n: tuple(l.construct_sequence(n))); cfg = yaml.load(open(M / YA), Loader=Y); r = str(M / "msst")
    for n, p in (("models", f"{r}/models"), ("models.bs_roformer", f"{r}/models/bs_roformer")): m = types.ModuleType(n); m.__path__ = [p]; sys.modules[n] = m
    from models.bs_roformer.bs_roformer import BSRoformer
    k = dict(cfg["model"]); k["num_stems"] = 1; net = BSRoformer(**k); s = torch.load(M / CK, map_location="cpu", weights_only=True); s = s.get("state_dict", s); g = cfg["training"]["instruments"].index("guitar"); o = {}
    for n, v in s.items():
        if n.startswith("mask_estimators."):
            q = n.split(".")
            if int(q[1]) != g: continue
            n = ".".join(["mask_estimators", "0"] + q[2:])
        o[n] = v
    net.load_state_dict(o); return net.eval().to(dev)


def separate(net, y, chunk=441000, batch=6):
    """[n, 2] -> guitar [n, 2]: 10 s pieces, half overlapping, faded, as `htdemucs-rs separate -n megaguitar --mega-chunk-size 441000`"""
    import torch
    v = getattr(torch, "_vac", torch.view_as_complex); torch._vac = v; torch.view_as_complex = lambda t: v(t.float() if t.dtype == torch.bfloat16 else t)  # complex numbers need full precision
    d = next(net.parameters()).device; st = chunk // 2; x = torch.from_numpy(np.pad(y.T, ((0, 0), (st, st)), mode="reflect").astype("float32")); n = x.shape[1]; fade = chunk // 10; w = torch.ones(chunk); w[:fade] = torch.linspace(0, 1, fade); w[-fade:] = torch.linspace(1, 0, fade); w = w + 1e-6; out = torch.zeros(2, n + chunk); c = torch.zeros(n + chunk); at = list(range(0, n - st, st)); x = torch.nn.functional.pad(x, (0, chunk))
    with torch.no_grad(), torch.autocast(d.type, torch.bfloat16):
        for i in range(0, len(at), batch):
            g = net(torch.stack([x[:, a:a + chunk] for a in at[i:i + batch]]).to(d)).float().cpu().reshape(-1, 2, chunk)
            for a, z in zip(at[i:i + batch], g): out[:, a:a + chunk] += z * w; c[a:a + chunk] += w
    return (out / c.clamp(min=1e-6))[:, st:st + len(y)].numpy().T


def one(seed, B):
    r = np.random.default_rng(seed + 11 * 10 ** 8); u = r.random()
    if u < .35: import real; g, n, p, m = real.take(seed)
    elif u < .72: import egdb; g, n, p, m = egdb.take(seed)
    else: g, n, p, m = generated(seed, u > .9)
    n = np.array(n, "float32").reshape(-1, 7); m = m if isinstance(m, tuple) else (str(m["style"]), str(m["drive"])); g = np.pad(g, (0, max(0, L - len(g))))[:L]; y = mix(r, g, B).astype("float32"); k = int(r.choice([96, 128]))
    with tempfile.TemporaryDirectory() as t:  # what a phone app does to it
        sf.write(f"{t}/a.wav", y, SR, subtype="PCM_16"); q = lambda *a: subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *a], check=True); q("-i", f"{t}/a.wav", "-c:a", "aac", "-b:a", f"{k}k", f"{t}/a.m4a"); q("-i", f"{t}/a.m4a", "-ar", "44100", f"{t}/b.wav"); y, _ = sf.read(f"{t}/b.wav", dtype="float32", always_2d=True)
    return np.pad(y, ((0, max(0, L - len(y))), (0, 0)))[:L], n, p, m, (resample_poly(g, 1, 2) / (np.abs(g).max() + 1e-9) * 32000).astype("int16")


if __name__ == "__main__":
    if sys.argv[1] == "fetch": fetch(); sys.exit()
    s, a, k = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); PER = int(sys.argv[4]) if len(sys.argv) > 4 else 40; B = sorted(map(str, (D / "backing").glob("*.flac"))); print(len(B), "backings", flush=True); net = splitter()
    with ProcessPoolExecutor(int(os.environ.get("JOBS", 6))) as ex:
        for i in range(a, a + k):
            t = time.time(); R = list(ex.map(partial(one, B=B), [150_000_000 + i * 1000 + j for j in range(PER)], chunksize=1)); t1 = time.time(); X = separate(net, np.concatenate([q[0] for q in R])); A = np.zeros((PER, N), "int16"); K = []
            for j in range(PER): z = resample_poly(X[j * L:(j + 1) * L].mean(1), 1, 2)[:N]; K.append(kept(z, R[j][4])); A[j, :len(z)] = (z / (np.abs(z).max() + 1e-9) * 32000).astype("int16")
            d = DATA / f"synth/{s}/{i:03d}"; d.mkdir(parents=True, exist_ok=True); np.save(d / "audio.npy", A); K = np.stack(K); nt = [q[1] for q in R]
            np.savez_compressed(d / "labels.npz", pitch=np.stack([q[2] for q in R]), notes=np.concatenate(nt), take=np.repeat(np.arange(PER), [len(z) for z in nt]), meta=np.array([q[3] for q in R]), kept=K); print(s, i, "made %.0f s, split %.0f s," % (t1 - t, time.time() - t1), sum(map(len, nt)), "notes, kept median %.0f dB, lost %.0f %%" % (np.median(K[K < 90]), 100 * np.mean(K[K < 90] < -15)), flush=True)
