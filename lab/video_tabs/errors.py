"""What kind of mistakes: python errors.py METHOD [clips]. Extra notes by what they coincide with, misses by what was heard instead."""
import sys, numpy as np
from collections import Counter
from evaluate import *
from video_tabs.notes import match

def kinds(r, n):
    m = match(r, n); hi = {i for i, _ in m}; hj = {j for _, j in m}; X, Y = Counter(), Counter()
    for j, e in enumerate(n):
        if j in hj: continue
        same = [a for a in r if a["midi"] == e["midi"]]
        if any(.08 < abs(a["t"] - e["t"]) <= .2 for a in same): X["same pitch, 80-200 ms off"] += 1
        elif any(a["t"] < e["t"] < a["off"] for a in same): X["re-pick inside a held note"] += 1
        elif any(a["t"] - .05 < e["t"] < a["off"] + .05 and abs(a["midi"] - e["midi"]) in (12, 19, 24, 28, 31) for a in r): X["octave/harmonic of a sounding note"] += 1
        elif any(abs(a["t"] - e["t"]) < .12 and abs(a["midi"] - e["midi"]) <= 2 for a in r): X["1-2 semitones off"] += 1
        elif any(a["midi"] == e["midi"] and 0 < e["t"] - a["off"] < .3 for a in r): X["after its note ended"] += 1
        else: X["nothing there"] += 1
    for i, e in enumerate(r):
        if i in hi: continue
        if any(a["midi"] == e["midi"] and a["t"] < e["t"] - .05 < a["off"] for a in n): Y["heard as still ringing"] += 1
        elif any(abs(a["t"] - e["t"]) < .1 and abs(a["midi"] - e["midi"]) in (12, 24) for a in n): Y["octave instead"] += 1
        elif any(abs(a["t"] - e["t"]) < .1 and abs(a["midi"] - e["midi"]) <= 2 for a in n): Y["1-2 semitones off"] += 1
        elif any(abs(a["t"] - e["t"]) < .1 for a in n): Y["in a chord, others heard"] += 1
        else: Y["nothing heard"] += 1
    return X, Y, len(m)

if __name__ == "__main__":
    from video_tabs import ear
    M = sys.argv[1]; T = Counter
    for g in (["killshot"], ["reflections"], [f"gt{n:02d}_amp" for n in range(1, 7)], [f"gt{n:02d}_mix" for n in range(1, 7)]):
        X, Y, h = Counter(), Counter(), 0
        for k in g:
            y, sr, r, sp = clip(k); r = [n for n in r if sp[0] <= n["t"] <= sp[1]]
            n = bp(y, sr, float(M[2:])) if M[:2] == "bp" else ear.transcribe(y, sr, M.split("@")[0], on=float(M.split("@")[1]), soft=float(M.split("@")[1]))
            n = [e for e in n if sp[0] <= e["t"] <= sp[1]]; a, b, c = kinds(r, n); X += a; Y += b; h += c
        print(g[0], "hit", h, "| extra", dict(X.most_common()), "| missed", dict(Y.most_common()), flush=True)
