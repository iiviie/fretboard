"""A dev set with strums: EGDB's held-out pieces (exact labels, no listener was trained on them) -> data/strum/
python exp_strum_data.py sounds      direct and five real amps as they are; four versions of each piece laid over a band, coded and split (needs the GPU: run through gpulock)
python exp_strum_data.py evidence    what the live listeners hear in each (GPU too)
Clips: ed<piece><v>, v = d direct, j f p m r real amps, c h an own crunch and high gain | w real clean amp, x real driven amp, y z the own amp again (other knobs), these four over a band and through the splitter.
The own amp is not the exam's (make_exam.rig) and not the training one (synth.amp); the backings are not the exam's."""
import os; os.environ["OMP_NUM_THREADS"] = "1"
import sys, json, pickle, time, warnings; warnings.simplefilter("ignore"); import numpy as np, soundfile as sf
from pathlib import Path
from scipy.signal import butter, sosfilt, iirpeak, lfilter, resample_poly
from video_tabs.notes import DATA, OPEN
SR = 44100; O = DATA / "strum"; RAW = dict(d="DI", j="JCjazz", f="Ftwin", p="Plexi", m="Marshall", r="Mesa"); OWN = "ch"; SPLIT = "wxyz"
PIECES = [20, 30, 60, 70, 80, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240]
TUNE = {110, 20, 200, 70, 190, 100, 160, 170, 230, 240}; CHECK = set(PIECES) - TUNE  # ranked by notes in strums, dealt out A B B A, before any score was seen


def own(y, r, gain):
    """a pushed preamp: soft knee on one side, hard on the other, sagging supply, then a cabinet of a few resonances"""
    y = y / (np.percentile(np.abs(y), 99.9) + 1e-9); f = lambda x, c, k, n=1: sosfilt(butter(n, c, k, fs=SR, output="sos"), x); x = resample_poly(f(y, r.uniform(60, 220), "high"), 4, 1); g = r.uniform(3, 7) if gain == 1 else r.uniform(18, 45)
    for k in range(gain + 1):
        x = x * (g if k == 0 else r.uniform(1.8, 4)); b = r.uniform(.05, .3); x = np.where(x > 0, x / (1 + np.abs(x) ** 1.6) ** (1 / 1.6), x / (1 + np.abs(x) ** 3.5) ** (1 / 3.5)) + b * np.exp(-x * x); x = lfilter([1, -1], [1, -.9995], x)
    y = resample_poly(x, 1, 4)[:len(y)]
    for c, q, a in ((r.uniform(95, 140), 1.2, .8), (r.uniform(380, 600), .9, -r.uniform(.1, .4)), (r.uniform(1800, 3200), 1.1, r.uniform(.5, 1.3))): n, d = iirpeak(c, q, fs=SR); y = y + a * lfilter(n, d, y)
    return f(f(y, r.uniform(3800, 5600), "low", 3), r.uniform(70, 110), "high", 2)


def source(i, v):
    import egdb; n = PIECES.index(i); r = np.random.default_rng(4000 + i * 7 + ord(v))
    if v in RAW: return egdb.sound(i, RAW[v])
    if v == "w": return egdb.sound(i, ("JCjazz", "Ftwin")[n % 2])
    if v == "x": return egdb.sound(i, ("Plexi", "Marshall", "Mesa")[n % 3])
    return own(egdb.sound(i, "DI"), r, 1 if v in "yc" else 2).astype("float32")


def sounds():
    from make_split import backings, split; B = backings(exam=False); O.mkdir(exist_ok=True); print(len(B), "backings, none of the exam's", flush=True)
    for i in PIECES:
        for v in [*RAW, *OWN]:
            if not (O / f"ed{i:03d}{v}.flac").exists(): y = source(i, v); sf.write(O / f"ed{i:03d}{v}.flac", y / (np.abs(y).max() + 1e-9) * .9, SR)
        if all((O / f"ed{i:03d}{v}.flac").exists() for v in SPLIT): continue
        M = []; W = []; t = time.time(); r = np.random.default_rng(5000 + i)
        for v in SPLIT:
            x = source(i, v); x = x / (np.sqrt((x ** 2).mean()) + 1e-9); b = None
            while b is None:
                f = B[r.integers(len(B))]; n = sf.info(f).frames; k = min(n, len(x))
                if n < 10 * SR or sf.info(f).samplerate != SR: continue
                z, _ = sf.read(f, start=int(r.integers(0, n - k + 1)), frames=k, dtype="float32", always_2d=True); z = np.repeat(z, 2, 1) if z.shape[1] == 1 else z; e = np.sqrt((z ** 2).mean()); b = np.pad(z / e, ((0, len(x) - k), (0, 0)), mode="wrap") if e > .01 else None
            m = x[:, None] + b * 10 ** (-r.uniform(0, 6) / 20); M.append(np.tanh(m / np.abs(m).max() * 1.2)); W.append(Path(f).parent.name)
        n = [len(m) for m in M]; S = split(np.concatenate(M).astype("float32"), O / f"split_{i}").mean(1); a = 0
        for v, k in zip(SPLIT, n): y = S[a:a + k]; a += k; sf.write(O / f"ed{i:03d}{v}.flac", y / (np.abs(y).max() + 1e-9) * .9, SR)
        print(i, n[0] // SR, "s x 4, split in %.0f s" % (time.time() - t), flush=True)


def clip(k):
    """as evaluate.clip: sound, sr, reference, span"""
    import egdb; y, sr = sf.read(O / f"{k}.flac", dtype="float32"); r = [dict(t=float(t), off=float(z), midi=int(m), string=int(s), fret=int(m) - OPEN[int(s)]) for t, z, s, m, v in egdb.label(int(k[2:5]))]; return y / (np.percentile(np.abs(y), 99.8) + 1e-9), sr, r, (r[0]["t"] - .1, min(r[-1]["off"], len(y) / sr - .1))


def evidence():
    """all clips, or those named; --cpu leaves the GPU alone"""
    import torch
    from video_tabs import hear; L = DATA / "models/live"; K = [a for a in sys.argv[2:] if a[:2] == "ed"] or sorted((f.stem for f in O.glob("ed*.flac")), key=lambda k: (k[5] not in SPLIT, k)); t = time.time()
    if "--cpu" in sys.argv: torch.backends.mps.is_available = lambda: False; torch.set_num_threads(2)
    for n, k in enumerate(K):
        f = O / f"ev_{k}.pkl"
        if f.exists(): continue
        if not (O / f"{k}.flac").exists(): y = source(int(k[2:5]), k[5]); sf.write(O / f"{k}.flac", y / (np.abs(y).max() + 1e-9) * .9, SR)
        y, sr, r, sp = clip(k); p = hear.evidence(y, sr, [str(L / "g.pth"), str(L / "f.pth")], str(L / "tab.pt")); T = len(p["note"]); tab = p.pop("tab"); q = {a: np.asarray(p[a], "float16") for a in ("onset", "soft", "note", "slide", "bend", "bo", "bn", "go", "gn", "d_on", "d_n", "t_on", "t_n")}
        q.update(string=np.asarray(tab["string"][:T], "float16"), pick=np.asarray(tab["pick"][:T], "float16")); g = f.with_suffix(f".{os.getpid()}"); pickle.dump(dict(p=q, ref=r, span=sp), open(g, "wb")); g.rename(f)
        if n % 20 == 0: print(n, "of", len(K), k, "%.0f s" % (time.time() - t), flush=True)
    print("done", len(K), "%.0f s" % (time.time() - t), flush=True)


if __name__ == "__main__": dict(sounds=sounds, evidence=evidence)[sys.argv[1]]()
