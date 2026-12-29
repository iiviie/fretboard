"""
Where a song's words with times (LRCLIB) belong on a recording: the shift that puts the beginnings of their lines where
the voice comes in, measured on the split's voice part. Takes the times only, never the words.

in:  {"vocals": "…/vocals.flac", "starts": [12.3, …]}
out: {"shift": seconds, "lift": dB the voice rises at the lines' beginnings, on average, there,
      "next": the same at the best shift more than half a second away, "halves": the best shift of the song's first
      and second half of lines on their own}
"""
import json
import subprocess
import sys

import numpy as np

SR = 8000
STEP = SR // 20  # 50 ms
REACH = 10.0  # seconds, either way
NEAR = 0.5

ask = json.load(sys.stdin)
pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", ask["vocals"], "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
x = np.frombuffer(pcm, dtype=np.float32)
n = len(x) // STEP
level = 20 * np.log10(np.sqrt((x[: n * STEP].reshape(n, STEP) ** 2).mean(1)) + 1e-4)
total = np.concatenate([[0], np.cumsum(level)])
starts = np.array(ask["starts"], dtype=float)
shifts = np.arange(-REACH, REACH + 0.01, 0.05)


def lifts(of):
    """For each shift: the voice's level in the half second after the lines begin, less that in the half second before."""
    out = np.full(len(shifts), -np.inf)
    for i, s in enumerate(shifts):
        k = np.round((of + s) * 20).astype(int)
        k = k[(k >= 10) & (k <= n - 10)]
        if len(k) >= max(3, 0.7 * len(of)):
            out[i] = np.mean((total[k + 10] - 2 * total[k] + total[k - 10]) / 10)
    return out


all_ = lifts(starts)
b = int(np.argmax(all_))
rest = all_[np.abs(shifts - shifts[b]) > NEAR]
half = len(starts) // 2
num = lambda v: round(float(v), 2) if np.isfinite(v) else None
json.dump({"shift": num(shifts[b]), "lift": num(all_[b]), "next": num(rest.max()), "halves": [num(shifts[int(np.argmax(lifts(h)))]) for h in (starts[:half], starts[half:])]}, sys.stdout)
