import sys, numpy as np, soundfile as sf
from video_tabs.lead import transcribe
from video_tabs.notes import *
SRC = {k: f"data/sep/megaguitar/{k}/guitar.wav" for k in ("killshot","reflections","zeher_yt","zeher_ig","avivi")}
if __name__ == "__main__":
    for k in sys.argv[1:]:
        if k[:2] == "gt": path, ref, span = f"data/audio/{k}.wav", k[:4], (0, 1e9)
        else: path, ref = SRC[k], k; span = None
        y, sr = sf.read(path); y = y.mean(1) if y.ndim > 1 else y
        r = load(DATA / f"ref/{ref}.json")["notes"]
        if span is None: span = (r[0]["t"] - .1, r[-1]["off"])
        est = transcribe(y, sr); s = score(r, est, span=span)
        print(f"{k:14s} ref {s['nref']:3d} est {s['nest']:3d}  note {s['note']}  any-octave {s['octave']['f']}", flush=True)
