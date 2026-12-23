"""Single notes of more guitars -> data/strings_egfx.npz (for lessons) and data/strings_idmt.npz (for tests only), in make_strings.py's format.   python make_more_strings.py egfx | idmt"""
import io, sys, zipfile, numpy as np, soundfile as sf
import xml.etree.ElementTree as ET
from pathlib import Path
from scipy.signal import resample_poly
from make_strings import pitch, FS
from video_tabs.notes import DATA, OPEN
D = Path.home() / "datasets"


def trim(y, m):
    """from just before the attack to where it has died; and the pitch it really has"""
    e = np.sqrt(np.convolve(y ** 2, np.ones(220) / 220, "same")); r = e[441:] - e[:-441]; k = int(r[:int(1.2 * FS)].argmax()); y = y[max(0, k - 220):]; e = e[max(0, k - 220):]; q = np.flatnonzero(e[int(.2 * FS):] < e.max() * .003); y = y[:int(.2 * FS) + q[0] if len(q) else int(5 * FS)].copy()
    if len(y) < .3 * FS: return None
    p = pitch(y[int(.03 * FS):int(.6 * FS)], m); return (y / np.abs(y).max(), p) if np.isfinite(p) and abs(p - m) < .6 else None


class Folder:
    """what fetch_guitars.py egfx-some left, read like the archive"""
    def __init__(s, d): s.d = d
    def namelist(s): return [str(f.relative_to(s.d)) for f in sorted(s.d.rglob("*.wav"))]
    def read(s, n): return (s.d / n).read_bytes()


def egfx():
    z = zipfile.ZipFile(D / "egfx/Clean.zip") if (D / "egfx/Clean.zip").exists() else Folder(D / "egfx/some"); who = {"Bridge": "S1", "Bridge-Middle": "S2", "Middle": "S3", "Middle-Neck": "S4", "Neck": "S5"}
    for n in z.namelist():
        q = Path(n)
        if q.suffix != ".wav" or q.name[0] == "." or "MACOSX" in n: continue
        s, f = map(int, q.stem.split("-")); y, sr = sf.read(io.BytesIO(z.read(n)), dtype="float32", always_2d=True); yield who[q.parent.name], s - 1, OPEN[s - 1] + f, y.mean(1), sr


def notes(x): return [dict(m=int(e.find("pitch").text), t=float(e.find("onsetSec").text), off=float(e.find("offsetSec").text), f=int(e.find("fretNumber").text), s=6 - int(e.find("stringNumber").text)) for e in ET.parse(x).getroot().iter("event")]  # their string 1 is the low E, ours the high one


def idmt():
    for d, w in (("Fender Strat Clean Neck SC", "F1"), ("Ibanez Power Strat Clean Bridge HU", "I1"), ("Ibanez Power Strat Clean Bridge+Neck SC", "I2")):
        for x in sorted((D / "idmt-guitar/dataset1" / d / "annotation").glob("*.xml")):
            a = x.parent.parent / "audio" / (x.stem + ".wav"); N = notes(x)
            if a.exists() and len(N) == 1: y, sr = sf.read(a, dtype="float32", always_2d=True); yield w, N[0]["s"], N[0]["m"], y.mean(1), sr


if __name__ == "__main__":
    k = sys.argv[1]; A = []; bad = 0
    for w, s, m, y, sr in dict(egfx=egfx, idmt=idmt)[k]():
        y = resample_poly(y, FS, sr).astype("float32") if sr != FS else y; c = trim(y, m)
        if c is None: bad += 1; continue
        A.append((s, m, float(c[1]), "open", w, c[0]))
    X = np.concatenate([a[5] for a in A]); np.savez(DATA / f"strings_{k}.npz", audio=(X * 32000).astype("int16"), edge=np.cumsum([0] + [len(a[5]) for a in A]), string=[a[0] for a in A], midi=[a[1] for a in A], pitch=np.array([a[2] for a in A], "float32"), kind=[a[3] for a in A], who=[a[4] for a in A])
    d = np.array([a[2] - a[1] for a in A]); print(k, len(A), "notes,", bad, "left out,", round(len(X) / FS), "s; tuning %.2f +- %.2f"%(d.mean(), d.std()), {w: sum(a[4] == w for a in A) for w in sorted({a[4] for a in A})}, "strings", [sum(a[0] == s for a in A) for s in range(6)])
