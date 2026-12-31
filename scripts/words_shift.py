"""
Where a song's words with times (LRCLIB) belong on a recording: the shift that puts the beginnings of their lines where
the voice comes in, measured on the split's voice part. Takes the times only, never the words.

in:  {"vocals": "…/vocals.flac", "starts": [12.3, …]}
out: {"shift": seconds, "lift": dB the voice rises at the lines' beginnings, on average, there,
      "next": the same at the best shift more than half a second away, looked for up to 40 s either way (words that belong
      further off than REACH can seem to fit somewhere nearer: the true place is then a rival), "halves": the best shift of the song's first
      and second half of lines on their own,
      "parts": for each quarter of the lines, the rise there [moved by the shift, give or take 0.1 s; not moved]}
"""
import json
import subprocess
import sys

import numpy as np

SR = 8000
STEP = SR // 20  # 50 ms
REACH = 10.0  # seconds, either way
NEAR = 0.5
RIVALS = 40.0

ask = json.load(sys.stdin)
pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", ask["vocals"], "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
x = np.frombuffer(pcm, dtype=np.float32)
n = len(x) // STEP
level = 20 * np.log10(np.sqrt((x[: n * STEP].reshape(n, STEP) ** 2).mean(1)) + 1e-4)
total = np.concatenate([[0], np.cumsum(level)])
starts = np.array(ask["starts"], dtype=float)
shifts = np.arange(-REACH, REACH + 0.01, 0.05)


def lifts(of, by=shifts):
    """For each shift: the voice's level in the half second after the lines begin, less that in the half second before."""
    out = np.full(len(by), -np.inf)
    for i, s in enumerate(by):
        k = np.round((of + s) * 20).astype(int)
        k = k[(k >= 10) & (k <= n - 10)]
        if len(k) >= max(3, 0.7 * len(of)):
            out[i] = np.mean((total[k + 10] - 2 * total[k] + total[k - 10]) / 10)
    return out


all_ = lifts(starts)
b = int(np.argmax(all_))
wide = np.arange(-RIVALS, RIVALS + 0.01, 0.05)
rest = lifts(starts, wide)[np.abs(wide - shifts[b]) > NEAR]
half = len(starts) // 2
num = lambda v: round(float(v), 2) if np.isfinite(v) else None
near = shifts[b] + np.arange(-2, 3) * 0.05
parts = [[num(lifts(q, near).max()), num(lifts(q, np.zeros(1))[0])] for q in np.array_split(starts, 4)]
json.dump({"shift": num(shifts[b]), "lift": num(all_[b]), "next": num(rest.max()), "halves": [num(shifts[int(np.argmax(lifts(h)))]) for h in (starts[:half], starts[half:])], "parts": parts}, sys.stdout)
