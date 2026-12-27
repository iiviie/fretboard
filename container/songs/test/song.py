"""
A song nobody wrote, for proving the image (./prove.ts): a plucked guitar, a bass, a drum kit and a
voice-like tone, every sound computed here, with the truth about it beside the file.

    python song.py <out dir> --bars 36          # about 88 s; 100 bars are about 4 minutes

<out dir>/song.wav    44.1 kHz stereo, 16 bit
<out dir>/song.json   its chords and bars with their real times, its sheet, and each part's notes
<out dir>/parts/      with --parts: what was mixed, each part by itself (what a perfect split would give)

--seed, --bpm and --capo make another song of it: other sections, another tempo, another key.

It isn't a metronome: the tempo wanders by about 1.5% and each beat by a few milliseconds, the music
starts after a gap, and the chords last from half a bar to two bars. So chords spread evenly over
the recording, or placed by a fixed tempo, are measurably wrong, and only following it is right.
"""
import argparse
import json
import wave
from pathlib import Path

import numpy as np

SR = 44100
BPM = 104.0
CAPO = 2
TITLE, ARTIST = 'Made In A Container', 'The Test Tones'
OPEN = [40, 45, 50, 55, 59, 64]  # low E to high E
# The shapes the sheet shows (frets from the capo, low string first; None: not played), and each one's root and notes.
SHAPES = {
    'G': [3, 2, 0, 0, 0, 3], 'D': [None, None, 0, 2, 3, 2], 'Em': [0, 2, 2, 0, 0, 0],
    'C': [None, 3, 2, 0, 1, 0], 'Am': [None, 0, 2, 2, 1, 0], 'Bm': [None, 2, 4, 4, 3, 2],
}
ROOT = {'G': 7, 'D': 2, 'Em': 4, 'C': 0, 'Am': 9, 'Bm': 11}
NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
# Sections: chords with their beats, and one line of words per two bars (made up, like the rest).
SECTIONS = {
    'Intro': ([('Em', 4), ('C', 4), ('G', 4), ('D', 4)], None),
    'Verse': ([('Em', 8), ('G', 4), ('D', 4), ('C', 8), ('Am', 4), ('D', 4)],
              ['paper boats are counting every lamp', 'nobody told the kettle it was late', 'seven quiet engines learn to hum', 'and the stairs go down to meet the gate']),
    'Chorus': ([('G', 4), ('D', 2), ('Em', 2), ('C', 8), ('G', 4), ('Bm', 4), ('C', 4), ('D', 4)],
               ['oh carry me over in tin and in tide', 'the harbour is made out of numbers', 'oh carry me over the other way round', 'and wake up whatever still slumbers']),
    'Bridge': ([('Am', 8), ('C', 4), ('G', 4), ('Am', 6), ('Bm', 2), ('D', 8)],
               ['turn the little handle to the right', 'every wheel remembers where it was', 'turn the little handle to the night', 'every wheel is turning just because']),
}
PLAN = ['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Verse', 'Chorus', 'Chorus']


def pluck(midi, dur, rng, bright=0.5):
    """A plucked string (Karplus-Strong), a period at a time."""
    f = 440 * 2 ** ((midi - 69) / 12)
    n = int(SR / f)
    total = int(dur * SR)
    noise = rng.uniform(-1, 1, n + 1)
    noise = bright * noise + (1 - bright) * np.convolve(noise, np.ones(6) / 6, 'same')
    out, block = [], noise - noise.mean()
    decay = 0.5 ** (1 / (f * 1.1))
    for _ in range(total // n + 2):
        out.append(block[:n])
        nxt = decay * 0.5 * (block[:-1] + block[1:])
        block = np.append(nxt, nxt[0])
    y = np.concatenate(out)
    # The period is a whole number of samples: resample a little so that the pitch is right.
    y = np.interp(np.arange(total) * (f / (SR / (n + 0.5))), np.arange(len(y)), y, right=0)
    y[-min(600, total):] *= np.linspace(1, 0, min(600, total))
    return y


def tone(f, dur, shape):
    t = np.arange(int(dur * SR)) / SR
    return shape(t) * np.sin(2 * np.pi * np.cumsum(np.broadcast_to(f(t), t.shape)) / SR)


def drums(rng):
    noise = rng.normal(0, 1, SR)
    high = np.append(np.diff(noise), 0)
    t = np.arange(SR) / SR
    kick = tone(lambda t: 48 + 110 * np.exp(-t * 38), 0.32, lambda t: np.exp(-t * 11)) * 1.0
    kick[:120] += 0.3 * noise[:120]
    snare = (0.55 * noise * np.exp(-t * 20) + 0.5 * np.sin(2 * np.pi * 185 * t) * np.exp(-t * 26))[: int(0.25 * SR)]
    hat = (0.32 * high * np.exp(-t * 60))[: int(0.09 * SR)]
    return {36: kick, 38: snare, 42: hat}


def voice(midi, dur):
    """A sung-like tone: harmonics under the formants of an 'ah', with vibrato and a soft start and end."""
    f0 = 440 * 2 ** ((midi - 69) / 12)
    t = np.arange(int(dur * SR)) / SR
    f = f0 * (1 + 0.012 * np.sin(2 * np.pi * 5.4 * t) * np.clip(t * 3, 0, 1)) * (1 - 0.03 * np.exp(-t * 25))
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.zeros_like(t)
    for h in range(1, 28):
        fh = f0 * h
        if fh > 9000:
            break
        g = sum(a * np.exp(-0.5 * ((fh - c) / w) ** 2) for c, w, a in ((730, 110, 1), (1150, 130, 0.6), (2600, 220, 0.3), (3400, 300, 0.2)))
        y += (g + 0.02) / h ** 0.35 * np.sin(h * ph)
    n = len(t)
    a, r = min(n // 3, int(0.05 * SR)), min(n // 3, int(0.09 * SR))
    env = np.ones(n)
    env[:a], env[-r:] = np.linspace(0, 1, a), np.linspace(1, 0, r)
    return y * env


def write(path, y):
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype('<i2').tobytes())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--bars', type=int, default=36)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--bpm', type=float, default=104.0)
    ap.add_argument('--capo', type=int, default=2)
    ap.add_argument('--parts', action='store_true')
    a = ap.parse_args()
    global BPM, CAPO
    BPM, CAPO = a.bpm, a.capo
    rng = np.random.default_rng(a.seed)
    plan = PLAN * 6
    if a.seed != 7:  # another order of the same sections
        order = np.random.default_rng(a.seed + 1000)
        plan = ['Intro'] + [str(x) for x in order.choice(['Verse', 'Chorus', 'Bridge'], 60, p=[0.4, 0.4, 0.2])]
    sections, bars = [], 0
    for name in plan:
        n = sum(b for _, b in SECTIONS[name][0]) // 4
        if bars + n > a.bars:
            break
        sections.append((name, bars))
        bars += n
    nbeats = bars * 4
    # Beat times: a gap, then a tempo that wanders, and small errors of the hand.
    i = np.arange(nbeats)
    bpm = BPM * (1 + 0.015 * np.sin(2 * np.pi * i / 61) + 0.004 * np.sin(2 * np.pi * i / 23))
    at = 2.3 + np.concatenate([[0], np.cumsum(60 / bpm)])
    hand = np.concatenate([rng.normal(0, 0.004, nbeats), [0]])
    beat = lambda b: float(np.interp(b, np.arange(nbeats + 1), at + hand))

    L = int((at[-1] + 3.5) * SR)
    tracks = {k: np.zeros(L) for k in ('guitar', 'bass', 'drums', 'voice')}
    def put(track, t, y, g):
        s = int(t * SR)
        e = min(L, s + len(y))
        tracks[track][s:e] += g * y[: e - s]

    kit = drums(rng)
    strings = {}
    chords, sheet = [], []
    parts = {'guitar': [[] for _ in range(bars)], 'bass': [[] for _ in range(bars)], 'drums': [[] for _ in range(bars)]}
    for name, bar0 in sections:
        prog, words = SECTIONS[name]
        b = bar0 * 4
        inside = []
        for shape, beats in prog:
            sounding = (ROOT[shape] + CAPO) % 12
            chords.append({'shape': shape, 'sounding': NAMES[sounding] + ('m' if shape.endswith('m') else ''), 'beat': b, 'beats': beats, 't': round(beat(b), 4)})
            inside.append((shape, b - bar0 * 4))
            frets = [None if f is None else f + CAPO for f in SHAPES[shape]]
            low = next(s for s, f in enumerate(frets) if f is not None)
            up = [s for s, f in enumerate(frets) if f is not None and s != low]
            for e in range(beats * 2):  # eighths: the whole chord, then its strings one after another
                strum = e == 0 or (e % 8 == 0 and beats > 4)
                play = [low] + up if strum else [low] if e % 4 == 0 else [up[(e * 2 + e // 3) % len(up)]]
                t0 = beat(b + e / 2)
                for k, s in enumerate(play):
                    m = OPEN[s] + frets[s]
                    dur = min(2.4, beat(min(nbeats, b + beats)) - t0) if strum else 0.9
                    key = (m, round(dur, 1))
                    if key not in strings:
                        strings[key] = pluck(m, key[1], rng)
                    put('guitar', t0 + 0.004 * k, strings[key], 0.20 if strum else 0.30)
                parts['guitar'][(b * 2 + e) // 8].append({'at': (b * 2 + e) % 8, 'notes': [[s, frets[s]] for s in play]})
            root = 28 + (sounding - 4) % 12
            for q in range(beats):
                m = root if q % 4 != 3 else root + 7
                y = tone(lambda t: 440 * 2 ** ((m - 69) / 12), 0.42, lambda t: np.exp(-t * 3.2) * np.clip(t * 200, 0, 1))
                put('bass', beat(b + q), y + 0.35 * np.sign(y) * np.abs(y) ** 0.5 * np.exp(-np.arange(len(y)) / SR * 9), 0.34)
                s = 0 if m < 33 else 1
                parts['bass'][(b + q) // 4].append({'at': ((b + q) % 4) * 2, 'notes': [[s, m - [28, 33, 38, 43][s]]]})
            b += beats
        for bar in range(bar0, b // 4):
            for e in range(8):
                hit = [42] + ([36] if e in (0, 5) or (e == 4 and bar % 2) else []) + ([38] if e in (2, 6) else [])
                if name == 'Intro' and bar < bar0 + 2:
                    hit = [42]
                for d in hit:
                    put('drums', beat(bar * 4 + e / 2), kit[d], {36: 0.55, 38: 0.42, 42: 0.35}[d])
                parts['drums'][bar].append({'at': e, 'notes': [[0, d] for d in hit]})
        if words:  # a note a beat, from the chord under it
            for q in range((b - bar0 * 4)):
                if q % 8 in (6, 7):
                    continue
                c = next(c for c in reversed(chords) if c['beat'] <= bar0 * 4 + q)
                third = 3 if c['shape'].endswith('m') else 4
                m = 60 + (ROOT[c['shape']] + CAPO + [0, third, 7, third][(q + q // 4) % 4]) % 12
                put('voice', beat(bar0 * 4 + q) + 0.02, voice(m, 60 / BPM * 0.93), 0.085)
        # The sheet: each line of words is two bars, its chords over the syllables they fall on.
        lines = []
        for k in range((b - bar0 * 4) // 8):
            text = words[k % len(words)] if words else ''
            lines.append({'text': text, 'chords': [{'shape': s, 'col': int((o - k * 8) / 8 * max(len(text), 24))} for s, o in inside if k * 8 <= o < k * 8 + 8]})
        sheet.append({'name': name, 'lines': lines})

    pan = {'guitar': (0.62, 0.95), 'bass': (0.8, 0.8), 'drums': (0.85, 0.75), 'voice': (0.8, 0.8)}
    mix = np.stack([sum(tracks[k] * pan[k][c] for k in tracks) for c in (0, 1)], 1)
    # A little room: two short echoes, different on each side.
    for c, (d1, d2) in enumerate(((1021, 2333), (1277, 1999))):
        mix[d1:, c] += 0.10 * mix[:-d1, c]
        mix[d2:, c] += 0.06 * mix[:-d2, c]
    mix += rng.normal(0, 0.0004, mix.shape)
    gain = 0.82 / np.abs(mix).max()
    mix *= gain
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    write(out / 'song.wav', mix)
    if a.parts:
        (out / 'parts').mkdir(exist_ok=True)
        for k in tracks:
            write(out / 'parts' / f'{k}.wav', gain * np.stack([tracks[k] * pan[k][c] for c in (0, 1)], 1))
    truth = {
        'artist': ARTIST, 'title': TITLE, 'capo': CAPO, 'seconds': round(L / SR, 3), 'bpm': BPM,
        'chords': chords, 'sheet': sheet, 'bars': [round(beat(k * 4), 4) for k in range(bars)],
        # The tempo the transcription gives each section: near the played one, as a transcriber's would be.
        'tempo': [{'measure': b0, 'bpm': round(float(bpm[b0 * 4:(b0 + 8) * 4].mean()), 1)} for _, b0 in sections],
        'parts': parts,
    }
    (out / 'song.json').write_text(json.dumps(truth))
    rms = 20 * np.log10(np.sqrt((mix ** 2).mean()))
    print(f'{out}/song.wav: {L / SR:.1f} s, {bars} bars, {len(chords)} chords, {rms:.1f} dBFS')


if __name__ == '__main__':
    main()
