"""
What a speech recogniser hears in a song's voice part, word by word with times: what scripts/words_place.py places the
song's lines by. The words are only for that: they are written to the file asked for, which is not to be kept in the
repository or sent anywhere.

  python scripts/words_hear.py vocals.flac heard.json [--language hi] [--model small]

It wants faster-whisper (MIT; the model's weights are MIT too) and ffmpeg, and nothing of the network when the model is
already here. Heard three times, the second and third with the windows half a minute long moved on by 10 and 20 s: what
falls on the edge of a window, or is lost to one bad guess, is heard in another. Nothing is drawn by chance
(temperature 0), and nothing is thrown away for being unsure: singing often is.

out: {"passes": [[{"t", "end", "w", "p"}, …], …]}
"""
import argparse
import json
import subprocess
import sys
import types

import numpy as np

# faster-whisper asks for PyAV to open sound files, which is never done here (ffmpeg gives plain samples), and whose ready-made
# package brings x264 and x265 along, under the GPL. So it isn't installed in the image (scripts/requirements-ear.txt), and an
# empty module stands in for it, here as there.
sys.modules["av"] = types.ModuleType("av")
from faster_whisper import WhisperModel  # noqa: E402

SR = 16000
ask = argparse.ArgumentParser()
ask.add_argument("vocals")
ask.add_argument("out")
ask.add_argument("--language", default="en")
ask.add_argument("--model", default="small")
ask.add_argument("--threads", type=int, default=4)
a = ask.parse_args()

pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", a.vocals, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
x = np.frombuffer(pcm, dtype=np.float32)
model = WhisperModel(a.model, device="cpu", compute_type="int8", cpu_threads=a.threads)
passes = []
for late in (0, 10, 20):
    words = []
    # (Each pass is one of its own windows, so one that goes astray doesn't move the next.)
    edges = ([0] if late else []) + list(range(late, int(len(x) / SR) + 1, 30))
    for i, at in enumerate(edges):
        to = edges[i + 1] if i + 1 < len(edges) else len(x) / SR
        piece = x[int(at * SR) : int(to * SR)]
        if len(piece) < SR:
            continue
        found, _ = model.transcribe(
            piece, language=a.language, word_timestamps=True, condition_on_previous_text=False, beam_size=5, temperature=0.0,
            no_speech_threshold=None, log_prob_threshold=None, compression_ratio_threshold=None,
        )
        words += [{"t": round(at + w.start, 2), "end": round(at + w.end, 2), "w": w.word.strip(), "p": round(w.probability, 3)} for s in found for w in (s.words or [])]
    passes.append(words)
with open(a.out, "w") as f:
    json.dump({"passes": passes}, f)
print(json.dumps({"words": [len(p) for p in passes]}))
