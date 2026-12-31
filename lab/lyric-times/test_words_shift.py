"""scripts/words_shift.py on a made-up voice: noise that comes in at known times. python -m pytest lab/lyric-times, or run this file."""
import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

SCRIPT = os.path.join(os.path.dirname(__file__), "../../scripts/words_shift.py")
SR = 8000


def ask(sung, starts, seconds=200):
    """What the script says of `starts` when lines of 2 s are sung at `sung`."""
    rng = np.random.default_rng(3)
    x = rng.normal(0, 1e-3, seconds * SR)
    for t in sung:
        a = int(t * SR)
        x[a : a + 2 * SR] += rng.normal(0, 0.1, len(x[a : a + 2 * SR]))
    with tempfile.TemporaryDirectory() as d:
        f = os.path.join(d, "voice.wav")
        with wave.open(f, "wb") as w:
            w.setparams((1, 2, SR, 0, "NONE", ""))
            w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
        return json.loads(subprocess.run([sys.executable, SCRIPT], input=json.dumps({"vocals": f, "starts": list(starts)}), capture_output=True, text=True, check=True).stdout)


sung = np.cumsum(np.random.default_rng(1).uniform(3.5, 8, 30)) + 5


def test_a_known_shift_comes_back_in_every_quarter():
    m = ask(sung, sung - 1.35)
    assert abs(m["shift"] - 1.35) <= 0.05 and all(abs(h - 1.35) <= 0.05 for h in m["halves"])
    assert len(m["parts"]) == 4 and all(moved > 20 and moved > there for moved, there in m["parts"])


def test_words_that_jump_near_the_end_are_told_by_a_quarter():
    starts = sung - 3
    starts[-7:] += 3
    m = ask(sung, starts)
    assert abs(m["shift"] - 3) <= 0.05
    moved, there = m["parts"][3]
    assert there > moved


def test_words_that_belong_out_of_reach_have_a_rival_there():
    # Lines at even distances fit one line off too: 15 s is out of reach, 15 - 6 isn't.
    even = np.arange(30) * 6.0 + 20
    m = ask(even, even - 15)
    assert m["lift"] - m["next"] < 3


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
            print("ok", name)
