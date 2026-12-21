"""Do the labels line up with the audio? Best constant lag, pitch offset and rate between MIDI and tracker onsets."""
import numpy as np, soundfile as sf, sys
from concurrent.futures import ThreadPoolExecutor
from video_tabs.bp import posteriors
from video_tabs.notes import *
def one(n):
    r = load(DATA / f"ref/gt{n:02d}.json")["notes"]
    y, sr = sf.read(DATA / f"audio/gt{n:02d}_di.wav"); y = y.mean(1) if y.ndim > 1 else y
    p = posteriors(y / abs(y).max(), sr); O = p["onset"]; f = p["fps"]; T = len(O)
    best = []
    for tr in range(-12, 13):
        for rate in (1.0, 120/110, 110/120, .5, 2):
            for lag in np.arange(-3, 3, .02):
                i = np.round((np.array([x["t"] for x in r]) * rate + lag) * f).astype(int); m = np.array([x["midi"] for x in r]) - 21 + tr
                ok = (i > 1) & (i < T - 2) & (m >= 0) & (m < 88)
                best.append((np.maximum(np.maximum(O[i[ok]-1, m[ok]], O[i[ok], m[ok]]), O[i[ok]+1, m[ok]]).sum() / len(r), tr, round(rate, 3), round(lag, 2)))
    best.sort(reverse=True)
    return f"{n} dur audio {len(y)/sr:.1f} last label {r[-1]['off']:.1f} first {r[0]['t']:.2f} pitch {min(x['midi'] for x in r)}-{max(x['midi'] for x in r)} best {[(round(float(a),2),)+b for a,*b in [(x[0],*x[1:]) for x in best[:3]] for b in [tuple(b)]]}"
for n in map(int, sys.argv[1:]): print(one(n), flush=True)
