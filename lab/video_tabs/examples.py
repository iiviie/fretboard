"""Render a few takes to listen to: data/examples/*.wav, and print what each contains."""
import numpy as np, soundfile as sf
from collections import Counter
from video_tabs import synth
from video_tabs.notes import DATA
want = {"lead_highgain": (0, 3), "riff_crunch": (1, 2), "arpeggio_clean": (3, 0)}; (DATA / "examples").mkdir(exist_ok=True); s = 42
for f in (DATA / "examples").glob("s?.wav"): f.unlink()
while want:
    s += 1; r = np.random.default_rng(s); k = synth.play(r, 20)[1]
    if k not in {v[0] for v in want.values()}: continue
    y, n, p, m = synth.take(s, 20)
    for name, v in list(want.items()):
        if v == (m["style"], m["drive"]) and len(n) > 40:
            f = DATA / f"examples/{name}.wav"; sf.write(f, y / abs(y).max() * .8, synth.SR); del want[name]
            print(f, "seed", s, dict(Counter(["pick", "hammer", "pull", "slide", "dead"][int(e[4])] for e in n)), "bends", sum(e[5] > 0 for e in n)); break
