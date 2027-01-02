"""
Made-up songs, and what the Python listener's rules make of them: src/lib/hear/hear.test.ts makes the same songs, number for number, and has to tell the same.

    python scripts/ear/browser/made.py > src/lib/hear/made.json          (after any change to decide.py, mend.py, tidy.py, pulse.py, tab.py or listen.tell)
    python scripts/ear/browser/made.py --seeds 1000 > FILE               (many more, for `MADE=FILE npx vitest run src/lib/hear`)

Every number of a song is a whole one over a power of two or comes of a few sums with such, so both languages have it exactly. The sound at the end is of sines, and is
held to what librosa says of it with a little room.
"""
import argparse
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import numpy as np

import decide as D
import ears as H
import listen as L
import notes as N
import tab


def noise(seed, n):
    """n numbers from 0 to 1, by their place alone."""
    x = np.arange(n, dtype=np.uint32) ^ np.uint32(seed * 7919 % 2 ** 32)
    with np.errstate(over='ignore'):
        x = x * np.uint32(0x9E3779B1)
        x ^= x >> np.uint32(15)
        x = x * np.uint32(0x85EBCA77)
        x ^= x >> np.uint32(13)
        x = x * np.uint32(0xC2B2AE3D)
        x ^= x >> np.uint32(16)
    return x.astype(float) / 2 ** 32


def song(seed):
    """→ (what the ears would say of it, where its notes begin, its bars)"""
    die = iter(noise(seed * 1000 + 1, 40000).tolist())
    pick = lambda n: int(next(die) * n)
    step = 15 + pick(30)                     # frames of 50 a second, a beat
    size = (4, 4, 4, 3, 6)[pick(5)]
    third = (1.0, 0.6, 0.35, 0.12)[pick(4)]  # how loud thirds are
    parts = pick(3)                          # 0: the recording alone, 1: with its parts, 2: and how much of it each is heard in
    key = pick(12)
    usual = [key, (key + 5) % 12, (key + 7) % 12, D.MIN + (key + 9) % 12, D.MIN + (key + 2) % 12, D.MIN + (key + 4) % 12, (key + 10) % 12, D.SUS + key, D.DIM + (key + 11) % 12, (key + 3) % 12, (key + 8) % 12]
    told = []
    kinds = []
    for _ in range(2 + pick(2)):
        bars = []
        for _ in range(4):
            a, b = (usual[pick(4 + pick(8))] for _ in range(2))
            bars += [a] * size if pick(3) else [a] * (size // 2) + [b] * (size - size // 2)
        kinds.append(bars)
    for _ in range(5 + pick(6)):
        told += kinds[pick(len(kinds))]
        if not pick(6):
            told += told[-size + pick(2):]  # a bar too many, or most of one
    beats = len(told)
    heard = [usual[pick(11)] if not pick(14) else c for c in told]
    early = pick(3) == 0
    seconds = (beats * step + pick(40)) / 50
    frames = int(seconds * 22050 / 2048) + 1
    quiet = (pick(beats), 2 + pick(8)) if not pick(4) else (0, 0)
    at = np.minimum((np.arange(frames) * 2048 * 50 // 22050 + (step // 2 if early else 0)) // step, beats - 1)
    sounds = ('h', 'w') if parts else ('w',)
    d = {'seconds': seconds, 'tune': (pick(100) - 50) / 128}
    clear = 2 + 4 * next(die)
    for i, name in enumerate([f'{m}_{s}_n' for m in ('btc', 'two') for s in sounds]):
        p = -3 - 4 * noise(seed * 1000 + 10 + i, frames * 170).reshape(frames, 170)
        plus = noise(seed * 1000 + 20 + i, beats)
        for f, b in enumerate(at):
            c = heard[b]
            if quiet[0] <= b < quiet[0] + quiet[1]:
                p[f, 169] += clear
                continue
            root, family = c % 12, c // 12 * 12
            q = {D.MAJ: (1, 1, 9, 8), D.MIN: (0, 0, 6, 1), D.SUS: (13, 12, 13, 1), D.DIM: (2, 11, 10, 2)}[family]
            p[f, root * 14 + q[int(plus[b] * 4)]] += clear
            p[f, root * 14 + q[0]] += clear / 2
        d[name] = p
    for i, s in enumerate(sounds):
        c = noise(seed * 1000 + 30 + i, frames * 12).reshape(frames, 12) / 4
        for f, b in enumerate(at):
            for j, tone in enumerate(D.TONES[heard[b] // 12 * 12]):
                c[f, (heard[b] + tone) % 12] += third if j == 1 else 1
        d[f'chroma_{s}'] = c
    bass = noise(seed * 1000 + 40, frames * 12).reshape(frames, 12) / 4
    for f, b in enumerate(at):
        bass[f, (heard[b] + (D.TONES[heard[b] // 12 * 12][1] if b % 7 == 3 else 0)) % 12] += 1
    if parts:
        d.update(bass=bass, bassloud=0.25 + noise(seed * 1000 + 41, frames))
    else:
        d['bass_w'] = bass
    if parts == 2:
        d['there'] = {'drums': (0.0, 0.5)[pick(2)], 'guitar': (0.1, 0.9)[pick(2)]}
    beat = -8 + noise(seed * 1000 + 50, int(seconds * 50) * 2).reshape(-1, 2)
    double = (pick(beats), 10 + pick(20)) if not pick(3) else (0, 0)
    for b in range(beats):
        if pick(25):
            beat[min(b * step + pick(3), len(beat) - 1), 0] = 3 + next(die)
        if double[0] <= b < double[0] + double[1]:
            beat[min(b * step + step // 2, len(beat) - 1), 0] = 2 + next(die)
        if b % size == 0 and pick(8):
            beat[min(b * step + pick(2), len(beat) - 1), 1] = 2 + next(die)
    d['beat'] = beat
    loud = 0.25 + noise(seed * 1000 + 51, int(seconds * 22050 / 512) + 1) / 4
    a, b = (int(x * step / 50 * 22050 / 512) for x in (quiet[0], sum(quiet)))
    loud[a:b] /= 1024
    d['rms'] = loud
    # A guitar: the same places of the bar, some left out and some too many.
    grid = (2, 4, 3)[pick(3)]
    places = [x for x in range(size * grid) if not pick(2)]
    onset = noise(seed * 1000 + 60, int(seconds * N.FPS) * 88).reshape(-1, 88) / 2
    for b in range(0, beats - size + 1, size):
        for x in places:
            if pick(8):
                t = int((b + x / grid) * step / 50 * N.FPS) + pick(3)
                for s in range(1 + pick(7)):
                    onset[min(t + pick(2), len(onset) - 1), 19 + pick(48)] = 0.75 + next(die) / 4
    edges = [b * step / 50 for b in range(beats)]
    return d, onset, {'seconds': seconds, 'bpm': 3000 / step, 'beats': edges, 'per': size, 'bars': edges[::size], 'known': bool(pick(4)), 'sections': [], 'capo': 0}


def told(seed):
    d, onset, bars = song(seed)
    maps = {'onset': onset, 'note': np.zeros_like(onset), 'string': None, 'bar': .6, 'by': 'made up'}
    return {'song': L.tell(d), 'rhythm': tab.tell(bars, maps, 'band')['rhythm']}


def mark(o):
    """One line for an answer: its numbers in thousandths, its names in order."""
    def line(x):
        if isinstance(x, dict):
            return '{' + ','.join(f'{k}:{line(x[k])}' for k in sorted(x)) + '}'
        if isinstance(x, list):
            return '[' + ','.join(map(line, x)) + ']'
        return str(x).lower() if x is None or isinstance(x, bool) else str(round(x * 1000)) if isinstance(x, (int, float)) else x
    return hashlib.sha256(line(o).encode()).hexdigest()[:16]


def sound():
    """Twelve seconds of three chords and a beat, a fifth of a semitone high, and every so many of the numbers that come of it."""
    t = np.arange(12 * H.SR) / H.SR
    y = np.zeros(len(t))
    for i, chord in enumerate(((40, 52, 56, 59, 64), (45, 57, 60, 64, 69), (43, 55, 59, 62, 67))):
        on = (t >= 4 * i) & (t < 4 * i + 4)
        for n in chord:
            for over in (1, 2, 3):
                y[on] += np.sin(2 * np.pi * 440 * 2 ** ((n + .2 - 69) / 12) * over * t[on]) / over / 20
    y += (noise(7, len(t)) - .5) * (np.floor(t * 2) % 2 == 0) * (t * 2 % 1 < .05) * .5
    y = y.astype(np.float32)
    ears = H.Ears.__new__(H.Ears)
    tune = H.tuning_of(y)
    some = lambda x: [round(float(v), 4) for v in np.asarray(x).ravel()[::max(1, np.size(x) // 150) | 1]]
    return {'tune': round(tune, 5), 'spectrum': some(ears.spectrum(y, tune)), 'chroma': some(H.chroma_of(ears.wide(y, tune))), 'bass': some(H.bass_of(y, tune)[0]), 'mel': some(H.logmel(y)), 'rms': some(H.librosa.feature.rms(y=y, hop_length=512)[0])}


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--seeds', type=int, default=40)
    n = p.parse_args().seeds
    print(json.dumps({'sound': sound(), 'whole': {s: told(s) for s in range(3)}, 'marks': [mark(told(s)) for s in range(n)]}, separators=(',', ':')))
