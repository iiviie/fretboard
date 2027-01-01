"""
Run once while the image is built: every script a song is measured with, on 25 seconds of made-up
sound, so that the functions librosa compiles on first use (numba) are in the image already
(NUMBA_CACHE_DIR). A container starts with an empty disk, so otherwise every song would pay for
compiling them again: about 12 CPU seconds each time one of these programs first needs them.
"""
import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

SR = 44100
rng = np.random.default_rng(1)
SECONDS, BEAT = 25, 0.55
t = np.arange(SECONDS * SR) / SR
CHORDS = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]]


def note(midi, start, dur, gain=0.2):
    a, b = int(start * SR), min(len(t), int((start + dur) * SR))
    s = np.arange(b - a) / SR
    y = np.zeros_like(t)
    y[a:b] = gain * np.exp(-2 * s) * sum(np.sin(2 * np.pi * 440 * 2 ** ((midi - 69) / 12) * h * s) / h for h in (1, 2, 3))
    return y


def save(path, y):
    with wave.open(path, 'wb') as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(np.stack([y, y], 1), -1, 1) * 32767).astype('<i2').tobytes())


def ask(script, req):
    r = subprocess.run([sys.executable, f'scripts/{script}.py'], input=json.dumps(req), capture_output=True, text=True)
    if r.returncode:
        sys.exit(f'{script} {req.get("kind")}: {r.stderr[-2000:]}')
    print(f'{script} {req.get("kind", "")}: ok')


beats = int(SECONDS / BEAT) - 4
drums = np.zeros_like(t)
harm = np.zeros_like(t)
voice = np.zeros_like(t)
for b in range(beats):
    a = int((1 + b * BEAT) * SR)
    drums[a:a + 3000] += (0.5 * rng.normal(0, 1, 3000) if b % 2 else np.sin(2 * np.pi * 60 * t[:3000])) * np.exp(-t[:3000] * 40)
    c = CHORDS[b // 4 % 4]
    for pc in c:
        harm += note(48 + pc, 1 + b * BEAT, BEAT)
    voice += note(60 + c[b % 3], 1 + b * BEAT, BEAT * 0.9, 0.3)
with tempfile.TemporaryDirectory() as d:
    f = lambda n: os.path.join(d, n)
    for n, y in (('mix.wav', drums + harm + voice), ('harm.wav', harm), ('drums.wav', drums), ('voice.wav', voice)):
        save(f(n), y)
    bpm = 60 / BEAT
    chords = [{'pcs': CHORDS[k % 4], 'bass': CHORDS[k % 4][0]} for k in range(beats // 4)]
    of = {'audio': f('mix.wav'), 'beatsPerBar': 4, 'chords': chords, 'chroma': f('harm.wav')}
    ask('probe', {'kind': 'recording', 'audio': f('mix.wav')})
    ask('sync', {'kind': 'chords', **of})
    ask('sync', {'kind': 'chords', **of, 'beatBpm': bpm})
    ask('probe', {'kind': 'chordscan', **of, 'spotCount': 8})
    notes = [{'t': b, 'dur': 1, 'midi': [60 + CHORDS[b // 4 % 4][b % 3]]} for b in range(beats)]
    ask('sync', {'kind': 'notes', 'audio': f('mix.wav'), 'other': f('harm.wav'), 'melody': 'instrument', 'notes': notes, 'bpm': bpm, 'beatsPerBar': 4})
    ask('sync', {'kind': 'notes', 'audio': f('mix.wav'), 'other': f('harm.wav'), 'vocals': f('voice.wav'), 'notes': notes, 'bpm': bpm, 'beatsPerBar': 4})
    ask('probe', {'kind': 'tabcheck', 'beatTimes': [1 + b * BEAT for b in range(beats)], 'drums': f('drums.wav'), 'drumBeats': list(range(beats)), 'kickBeats': list(range(0, beats, 2)), 'snareBeats': list(range(1, beats, 2)), 'harmonic': f('harm.wav'), 'pitched': [[b, 1, [48 + p for p in CHORDS[b // 4 % 4]], False] for b in range(beats)], 'shifts': [-4, 4], 'scales': [0.98, 1.02]})
    # A song by ear: the listener with its networks, and what places the words (the recogniser itself compiles nothing).
    os.mkdir(f('parts'))
    save(f('parts/harmonic.wav'), harm)
    save(f('parts/bass.wav'), harm)
    subprocess.run([sys.executable, 'scripts/ear/listen.py', f('heard.json'), '--audio', f('mix.wav'), '--parts', f('parts'), '--models', os.environ['FRETBOARD_EAR_MODELS']], check=True)
    said = [{'t': 1 + k * 0.8, 'end': 1.6 + k * 0.8, 'w': w, 'p': 0.9} for k, w in enumerate('one two three four five six seven eight nine ten'.split() * 2)]
    lines = [{'start': 1 + 4 * k, 'text': t} for k, t in enumerate(['one two three four five', 'six seven eight nine ten'] * 2)]
    ask('words_shift', {'vocals': f('voice.wav'), 'starts': [1 + 4 * k for k in range(5)]})
    ask('words_place', {'vocals': f('voice.wav'), 'heard': {'passes': [said] * 3}, 'versions': [lines]})
    ask('align_lyrics', {'vocals': f('voice.wav'), 'lines': [{'start': 1 + 4 * k, 'end': 4 + 4 * k} for k in range(5)]})
