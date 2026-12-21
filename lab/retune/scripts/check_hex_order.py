"""Check that GuitarSet hex channel c carries string c (low E = 0): each string's annotated notes should be
loudest in its own channel. Prints a 6x6 table: rows = annotated string, columns = channel energy share."""

import json
import sys

import numpy as np
import soundfile as sf

from retune_lab import paths

d = paths.sources_dir() / "guitarset_hex"
name = sys.argv[1] if len(sys.argv) > 1 else "03_Rock1-90-C#_comp"
x, sr = sf.read(d / "hex" / f"{name}_hex_cln.wav", dtype="float32", always_2d=True)
j = json.loads((d / "annotation" / f"{name}.jams").read_text())
tab = np.zeros((6, 6))
norm = np.sqrt((x**2).mean(axis=0)) + 1e-9
for a in j["annotations"]:
    if a["namespace"] != "note_midi":
        continue
    s = int(a["annotation_metadata"]["data_source"])
    for n in a["data"]:
        t = int(n["time"] * sr)
        if t < int(0.1 * sr):
            continue
        pre = np.sqrt((x[t - int(0.08 * sr): t - int(0.01 * sr)] ** 2).mean(axis=0))
        post = np.sqrt((x[t + int(0.01 * sr): t + int(0.08 * sr)] ** 2).mean(axis=0))
        jump = np.maximum(post - pre, 0) / norm  # which channel's level jumps at this note's onset
        tab[s, int(np.argmax(jump))] += 1
np.set_printoptions(precision=2, suppress=True)
print(tab / np.maximum(tab.sum(axis=1, keepdims=True), 1e-12))
