"""For per-string corpus items: each annotated note on the moved strings, whether basic-pitch found it at its
pitch, an octave up, or not at all, and which string it was given.

    uv run --group pitch python scripts/strings_tracks_check.py D/lap_model_stdpower/dropD ...
"""

import json
import os
import sys
from collections import Counter

from retune_lab.audio import load_mono
from retune_lab.corpus_strings import corpus_dir
from retune_lab.strings import _basicpitch
from retune_lab.strings._common import hz_midi, mask_fft
from retune_lab.strings._track import assign

SR = 44100
for iid in sys.argv[1:]:
    man = json.loads((corpus_dir() / "manifest.json").read_text())
    it = next(i for i in man["items"] if i["id"] == iid)
    x = load_mono(corpus_dir() / it["input"])
    notes = json.loads((corpus_dir() / it["notes"]).read_text())
    _, hop = mask_fft(SR)
    kw = json.loads(os.environ.get("KW", "{}"))
    trs = assign(_basicpitch.tracks(x, SR, it["open"], hop, **kw), it["open"], os.environ.get("PRIOR", "viterbi"))
    c = Counter()
    for n in notes:
        if it["offsets"][n["string"]] == it["offsets"][1] and n["string"] != 0:
            continue
        f = int((n["onset"] + 0.08) * SR / hop)
        here = [t for t in trs if t.start <= f < t.end]
        exact = [t for t in here if abs(float(hz_midi(t.f0[f - t.start])) - n["midi"]) < 0.5]
        octv = [t for t in here if abs(float(hz_midi(t.f0[f - t.start])) - n["midi"] - 12) < 0.5]
        if exact:
            c["found, string " + ("right" if any(t.string == n["string"] for t in exact) else f"wrong ({exact[0].string})")] += 1
        elif octv:
            c["octave up only"] += 1
        else:
            c["missed"] += 1
    print(iid, dict(c))
