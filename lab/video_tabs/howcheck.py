"""Is `how` right? On synthetic takes (truth) and against the symbols in Astra's tabs (dev clips only).  python howcheck.py MODEL.onnx"""
import sys, numpy as np
from collections import Counter
from evaluate import *
from video_tabs import ear
from video_tabs.notes import match
KIND = ["pick", "hammer", "pull", "slide", "dead"]
def sym(s):
    s = s or ""
    return "bend" if "b" in s else {"h": "hammer", "p": "pull", "/": "slide", "\\": "slide"}.get(s[:1], "pick")
def rows(m):
    import soundfile as sf
    z = np.load(DATA / "synth/val2/labels.npz"); A = np.load(DATA / "synth/val2/audio.npy", mmap_mode="r"); out = {"synth": [], "astra": []}
    for i in range(len(A)):
        r = [dict(t=float(n[0]), midi=int(n[3]), how="bend" if n[5] > .5 else KIND[int(n[4])]) for n in z["notes"][z["take"] == i] if n[4] != 4]
        if any(n["how"] != "pick" for n in r): out["synth"].append((r, ear.transcribe(A[i].astype("float32") / 32000, ear.SR, m)))
    for k in ("killshot", "reflections"):
        y, sr, r, sp = clip(k); out["astra"].append(([dict(n, how=sym(n["sym"])) for n in r], ear.transcribe(y, sr, m)))
    return out
if __name__ == "__main__":
    for name, R in rows(sys.argv[1]).items():
        M, tot, est, f = Counter(), Counter(), Counter(), []
        for r, n in R:
            tot.update(x["how"] for x in r); est.update(x["how"] for x in n); f.append(score([dict(x, string=0) for x in r], n)["note"]["f"])
            for i, j in match(r, n): M[r[i]["how"], n[j]["how"]] += 1
        print(name, "note F %.3f" % np.mean(f)); K = ["pick", "hammer", "pull", "slide", "bend"]
        for a in K: print(f"  {a:7s} of {tot[a]:4d} found {sum(M[a, b] for b in K):4d} named", {b: M[a, b] for b in K if M[a, b]}, "| said", est[a])
