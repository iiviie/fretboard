"""
Made-up songs whose chords are known exactly: a progression played by a guitar (strummed, picked or
overdriven) or a piano, with a bass, drums and a sung-like line, in any key, 66 to 168 beats a minute, up to
a third of a semitone off concert pitch. Everything is drawn from the name (and SALT, for the sealed ones).

    uv run --python 3.11 --with-requirements ../../scripts/requirements-audio.txt python make_songs.py FOLDER [--sealed] [NAME ...]

Writes FOLDER/{open,sealed}/made/NAME/song.m4a and its parts, and FOLDER/{open,sealed}/truth/NAME.json.
The sealed ones need FOLDER/sealed/salt.txt, drawn once; without it nobody can make them again.
The parts are the song's own, each with a little of the others in it (-26 dB), as a separator would leave.
"""
import hashlib
import json
import os
import secrets
import subprocess
import sys

import numpy as np
from scipy.signal import fftconvolve, lfilter, butter, sosfilt

from chords import NAMES, parse
from split import split

SR = 44100
ALL = [f'made-{i:02d}' for i in range(1, 29)]

# ---------------------------------------------------------------- the harmony

# (semitones above the key's note, quality)
MAJOR = [
    [(0, ''), (7, ''), (9, 'm'), (5, '')], [(0, ''), (9, 'm'), (5, ''), (7, '')], [(9, 'm'), (5, ''), (0, ''), (7, '')], [(0, ''), (5, '')],
    [(0, ''), (10, ''), (5, ''), (0, '')], [(0, ''), (4, 'm'), (5, ''), (5, 'm')], [(2, 'm'), (7, ''), (0, ''), (9, 'm')], [(5, ''), (7, ''), (4, 'm'), (9, 'm')],
    [(0, ''), (7, ''), (2, 'm'), (5, '')], [(0, ''), (4, ''), (5, ''), (5, 'm')], [(0, ''), (2, 'm'), (5, ''), (7, '')], [(5, ''), (0, ''), (7, ''), (0, '')],
    [(0, ''), (0, ''), (5, ''), (0, ''), (7, ''), (5, ''), (0, ''), (7, '')], [(9, 'm'), (4, 'm'), (5, ''), (7, '')], [(0, ''), (2, ''), (5, ''), (0, '')],
]
MINOR = [
    [(0, 'm'), (8, ''), (3, ''), (10, '')], [(0, 'm'), (10, ''), (8, ''), (7, '')], [(0, 'm'), (5, 'm'), (10, ''), (3, '')], [(0, 'm'), (10, '')],
    [(0, 'm'), (5, 'm'), (0, 'm'), (7, '')], [(8, ''), (10, ''), (0, 'm'), (0, 'm')], [(0, 'm'), (3, ''), (10, ''), (5, '')], [(0, 'm'), (7, 'm'), (8, ''), (5, 'm')],
    [(0, 'm'), (8, ''), (5, 'm'), (7, '')], [(0, 'm'), (0, 'm'), (5, 'm'), (0, 'm'), (8, ''), (7, ''), (0, 'm'), (7, '')], [(0, 'm'), (2, 'dim'), (7, ''), (0, 'm')],
]
WALK_MAJOR = [(0, ''), (2, 'm'), (4, 'm'), (5, ''), (7, ''), (9, 'm'), (10, '')]
WALK_MINOR = [(0, 'm'), (3, ''), (5, 'm'), (7, 'm'), (7, ''), (8, ''), (10, '')]


def name_of(pc):
    return NAMES[pc % 12]


def progression(r, minor):
    if r.random() < 0.25:
        pool = WALK_MINOR if minor else WALK_MAJOR
        out = [pool[0] if r.random() < 0.6 else pool[r.integers(len(pool))]]
        while len(out) < 4:
            c = pool[r.integers(len(pool))]
            if c != out[-1]:
                out.append(c)
        # The key's own chord is always among them: else the song isn't in that key.
        return out if pool[0] in out else [pool[0], *out[1:]]
    pool = MINOR if minor else MAJOR
    return list(pool[r.integers(len(pool))])


def coloured(r, tonic, chord, colour, power):
    """The chord's name with what a player adds to it."""
    at, q = chord
    root = (tonic + at) % 12
    n = name_of(root)
    if power and r.random() < 0.7 and q != 'dim':
        return n + '5'
    if r.random() >= colour or q == 'dim':
        return n + q
    if q == 'm':
        return n + r.choice(['m7', 'm7', 'm', f'm/{name_of(root + 3)}', f'm/{name_of(root + 7)}'])
    if at == 7:
        return n + r.choice(['7', '7', 'sus4', f'/{name_of(root + 4)}'])
    return n + r.choice(['maj7', 'add9', 'sus2', f'/{name_of(root + 4)}', '6' if at else 'maj7', f'/{name_of(root + 7)}'])


def compose(r):
    minor = bool(r.random() < 0.35)
    tonic = int(r.integers(12))
    style = str(r.choice(['strum', 'pick', 'rock', 'piano'], p=[0.4, 0.27, 0.18, 0.15]))
    bpb = 3 if r.random() < 0.15 else 4
    bpm = float(np.round(r.uniform(66, 168), 1))
    # How fast the harmony goes, in beats a chord.
    slow = 2 if bpm > 125 else 1
    paces = [[bpb * slow]] * 5 + [[bpb]] * 3 + ([[2]] if bpm < 110 and bpb == 4 else []) + ([[bpb, bpb, 2, 2, bpb]] if bpb == 4 else []) + [[2 * bpb, bpb, bpb]]
    colour = float(r.choice([0.0, 0.15, 0.35, 0.55]))
    parts = {}
    for label in ('intro', 'verse', 'chorus', 'bridge'):
        parts[label] = (progression(r, minor), paces[r.integers(len(paces))])
    if r.random() < 0.5:
        parts['intro'] = parts['verse']
    form = [('intro', 4), ('verse', 8), ('chorus', 8), ('verse', 8), ('chorus', 8), ('bridge', 8), ('chorus', 8), ('intro', 4)]
    want = r.uniform(70, 105)
    up = int(r.choice([1, 2])) if r.random() < 0.12 else 0  # the last chorus a little higher
    out, beat, secs = [], 0.0, 0
    for i, (label, bars) in enumerate(form):
        if secs > want and label != 'intro':
            break
        prog, pace = parts[label]
        end = beat + bars * bpb
        k = 0
        lift = up if up and i >= 6 else 0
        named = {}
        while beat < end - 1e-9:
            d = min(float(pace[k % len(pace)]), end - beat)
            c = prog[k % len(prog)]
            # A part's chords are mostly played the same way each time round.
            if k % len(prog) not in named or r.random() < 0.1:
                named[k % len(prog)] = coloured(r, tonic + lift, c, colour, style == 'rock')
            n = named[k % len(prog)]
            if n.endswith('sus4') and d >= 2:  # and it falls to the chord itself
                out.append({'beat': beat, 'name': n, 'part': label, 'round': i})
                out.append({'beat': beat + d / 2, 'name': n[:-4], 'part': label, 'round': i})
            else:
                out.append({'beat': beat, 'name': n, 'part': label, 'round': i})
            beat += d
            k += 1
        secs = beat * 60 / bpm
        if label == 'bridge' and r.random() < 0.3:  # drums alone for a bar
            out.append({'beat': beat, 'name': 'N', 'part': 'break', 'round': i})
            beat += bpb
    return {'minor': minor, 'tonic': tonic, 'style': style, 'bpb': bpb, 'bpm': bpm, 'chords': out, 'beats': beat, 'cents': float(np.round(r.uniform(-33, 33), 1)), 'push': float(r.choice([0, 0, 0.35, 0.7])), 'up': up}


# ---------------------------------------------------------------- the sounds

def hz(midi, cents=0.0):
    return 440.0 * 2 ** ((midi - 69 + cents / 100) / 12)


def plucked(r, f, secs, bright, tau, pos=0.18, stiff=6e-5, pick=0.25):
    """One string: its partials, a little sharp as they go up, the high ones gone first."""
    n = np.arange(1, max(2, min(45, int(9500 / f))) + 1)
    fn = f * n * np.sqrt(1 + stiff * n * n)
    amp = np.abs(np.sin(np.pi * n * pos)) / n ** bright + 1e-4
    t = np.arange(int(secs * SR)) / SR
    out = np.zeros(len(t))
    for a, w, d in zip(amp, fn, tau * np.sqrt(110 / f) / (1 + (fn / 1700) ** 1.1)):
        k = min(len(t), int(7 * d * SR) + 1)
        x = t[:k]
        out[:k] += a * np.exp(-x / d) * (np.sin(2 * np.pi * w * x + r.uniform(0, 6.28)) + 0.3 * np.sin(2 * np.pi * w * 1.0006 * x + r.uniform(0, 6.28)))
    k = int(0.006 * SR)
    out[:k] += pick * r.normal(size=k) * np.linspace(1, 0, k) ** 2
    out[:60] *= np.linspace(0, 1, 60)
    return out / (np.abs(out).max() + 1e-9)


def struck(r, f, secs):
    """A piano's note."""
    return plucked(r, f, secs, bright=1.5, tau=1.6, pos=0.12, stiff=2.5e-4, pick=0.05)


class Track:
    def __init__(self, secs):
        self.x = np.zeros(int(secs * SR) + SR)

    def put(self, sound, t, until=None, gain=1.0, fade=0.03):
        a = int(t * SR)
        n = len(sound) if until is None else min(len(sound), max(1, int((until - t + fade) * SR)))
        n = min(n, len(self.x) - a)
        if n <= 0 or a < 0:
            return
        s = sound[:n] * gain
        k = min(n, int(fade * SR))
        if until is not None and k:
            s = s.copy()
            s[-k:] *= np.linspace(1, 0, k)
        self.x[a:a + n] += s


STRINGS = [40, 45, 50, 55, 59, 64]


def shape(name, capo, high=False):
    """Pitches of a playable shape, low string first (None: not played). The lowest is the chord's bass."""
    root, iv, bass = parse(name)
    pcs = {(root + i) % 12 for i in iv} | {bass}
    best = None
    for at in range(5 if high else 0, 10):
        for low in range(0, 4):
            got = [None] * 6
            for s in range(low, 6):
                want = {bass} if s == low else pcs
                frets = ([0] if at == 0 or not high else []) + [f for f in range(max(1, at), at + 4)]
                ok = [f for f in frets if (STRINGS[s] + capo + f) % 12 in want]
                if ok:
                    got[s] = (STRINGS[s] + capo + min(ok), min(ok))
                elif s == low:
                    break
            if got[low] is None:
                continue
            have = {g[0] % 12 for g in got if g}
            n = sum(g is not None for g in got)
            if len(iv) == 2:  # a power chord: three strings
                got = [g if g and i < low + 3 else None for i, g in enumerate(got)]
                have, n = pcs, 3
            fingers = sum(1 for g in got if g and g[1] > 0)
            cost = 6 * len(pcs - have) + abs(at - (6 if high else 0)) * 0.7 + (6 - n) * 0.5 + max(0, fingers - 4) * 0.6
            if best is None or cost < best[0]:
                best = (cost, [g and g[0] for g in got])
    return best[1]


STRUMS = {4: ['D-D-DUDU', 'D-DU-UDU', 'DUDUDUDU', 'D---D-DU', 'D-DUD-DU', 'D-------'], 3: ['D-DUDU', 'D-D-D-', 'D-DU-U']}
PICKS = {4: ['b321b321', 'b2312312', 'b1234321', 'b3b2b1b2'], 3: ['b32123', 'b12321']}


def drums(r, kit, song, at, secs):
    T = Track(secs)
    t = np.arange(int(0.3 * SR)) / SR
    kick = np.sin(2 * np.pi * (48 * t + 7 * (1 - np.exp(-t * 28)) * 1.4)) * np.exp(-t * 14)
    noise = lambda n: r.normal(size=n)
    hp = butter(4, 6500, 'highpass', fs=SR, output='sos')
    bp = butter(2, [900, 7000], 'bandpass', fs=SR, output='sos')
    snare = 0.5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 26) + 0.8 * sosfilt(bp, noise(len(t))) * np.exp(-t * 19)
    hat = sosfilt(hp, noise(int(0.06 * SR))) * np.exp(-np.arange(int(0.06 * SR)) / SR * 75)
    tc = np.arange(int(1.6 * SR)) / SR
    crash = sosfilt(hp, noise(len(tc))) * np.exp(-tc * 2.6)
    bpb = song['bpb']
    rounds = {}
    for c in song['chords']:
        rounds.setdefault(c['round'], []).append(c)
    first = {cs[0]['beat'] for cs in rounds.values()}
    beats = np.arange(0, song['beats'], 0.5)
    quiet_intro = r.random() < 0.5
    kicks = {4: [{0, 2}, {0, 1.5, 2}, {0, 2.5}, {0, 1, 2, 3}][r.integers(4)], 3: {0}}[bpb]
    snares = {4: {1, 3}, 3: {1, 2}}[bpb]
    for b in beats:
        part = next((c for c in reversed(song['chords']) if c['beat'] <= b), song['chords'][0])
        if part['round'] == 0 and quiet_intro:
            continue
        x = b % bpb
        j = lambda: r.normal(0, 0.004)
        if x in kicks:
            T.put(kick, max(0, at(b) + j()), gain=0.95 * kit['kick'])
        if x in snares:
            T.put(snare, max(0, at(b) + j()), gain=0.6 * kit['snare'])
        T.put(hat, max(0, at(b) + j()), gain=(0.28 if x % 1 == 0 else 0.17) * kit['hat'])
        if b in first and b > 0:
            T.put(crash, at(b), gain=0.3 * kit['hat'])
    return T.x


VOWELS = [(800, 1200, 2700), (400, 2100, 2800), (300, 2300, 3000), (500, 900, 2600), (330, 800, 2500)]


def sung(r, notes, secs, cents, third_above=None):
    """A voice-like line: a buzz through the mouth's resonances, gliding into each note and wavering on the long ones."""
    n = int(secs * SR) + SR
    hop = 64
    m = n // hop + 2
    f0, level, form = np.zeros(m), np.zeros(m), np.zeros((m, 3)) + np.array(VOWELS[0])
    air = np.zeros(n)
    prev = None
    for t, d, midi in notes:
        a, b = int(t * SR / hop), int((t + d) * SR / hop)
        if b <= a + 4:
            continue
        x = np.arange(b - a) * hop / SR
        off = r.normal(0, 9)
        start = prev if prev is not None and abs(prev - midi) < 8 else midi - 1.2
        p = midi + (start - midi) * np.exp(-x / 0.028) + (off + 32 * np.sin(2 * np.pi * r.uniform(4.9, 6.1) * x + r.uniform(0, 6)) * np.clip((x - 0.22) / 0.25, 0, 1)) / 100
        f0[a:b] = hz(p, cents)
        env = np.clip(x / 0.03, 0, 1) * np.clip((x[-1] - x) / 0.05 + 0.02, 0, 1) * r.uniform(0.75, 1)
        level[a:b] = env
        form[a:b] = VOWELS[r.integers(len(VOWELS))]
        prev = midi
        if r.random() < 0.6:
            k = int(0.05 * SR)
            i = int(t * SR)
            air[i:i + k] += r.normal(size=k) * np.hanning(k) * 0.25
    hold = f0.copy()
    last = 200.0
    for i in range(m):
        last = hold[i] = f0[i] or last
    grid = np.arange(m) * hop
    s = np.arange(n)
    f = np.interp(s, grid, hold)
    lev = np.interp(s, grid, level)
    phase = 2 * np.pi * np.cumsum(f) / SR
    out = np.zeros(n)
    fm = np.stack([np.convolve(form[:, i], np.ones(9) / 9, 'same') for i in range(3)], 1)
    for k in range(1, 26):
        w = hold * k
        g = sum(q / (1 + ((w - fm[:, i]) / bw) ** 2) for i, (q, bw) in enumerate([(1.0, 110), (0.6, 140), (0.25, 200)])) + 0.03
        g = g / k ** 0.7 * (w < 10000)
        out += np.interp(s, grid, g) * np.sin(k * phase)
    hp = butter(2, 2500, 'highpass', fs=SR, output='sos')
    out = out * lev + sosfilt(hp, air) * 0.5
    return out / (np.abs(out).max() + 1e-9)


def tune(r, song, at):
    """The sung line's notes: the chord's own on the strong beats, steps of the key's scale between them."""
    steps = [0, 2, 3, 5, 7, 8, 10] if song['minor'] else [0, 2, 4, 5, 7, 9, 11]
    out, now = [], 62 + int(r.integers(0, 8))
    cs = song['chords']
    ends = [c['beat'] for c in cs[1:]] + [song['beats']]
    for c, e in zip(cs, ends):
        if c['part'] in ('intro', 'break') or (c['part'] == 'bridge' and r.random() < 0.3):
            continue
        root, iv, _ = parse(c['name'])
        lift = song['up'] if song['up'] and c['round'] >= 6 else 0
        scale = {(song['tonic'] + lift + s) % 12 for s in steps}
        own = {(root + i) % 12 for i in iv}
        b = c['beat'] + (0 if r.random() < 0.6 else 0.5)
        while b < e - 0.24:
            d = float(r.choice([0.5, 0.5, 1, 1, 1.5, 2]))
            d = min(d, e - b)
            if r.random() < 0.16:
                b += d
                continue
            strong = b % 1 == 0 and r.random() < 0.7
            pool = [m for m in range(now - 5, now + 6) if 57 <= m <= 77 and m % 12 in (own if strong else scale)]
            w = np.array([np.exp(-abs(m - now) / 2.2) for m in pool])
            now = int(r.choice(pool, p=w / w.sum())) if pool else 65
            t = at(b) + r.normal(0.012, 0.015)
            out.append((max(0, t), (at(b + d) - at(b)) * r.uniform(0.75, 0.98), now))
            b += d
    return out


def perform(r, song):
    """Every part as sound, and when each chord is struck."""
    bpb, cents, style = song['bpb'], song['cents'], song['style']
    # The beat wanders by a hundredth or two, and the song starts a moment after the recording does.
    nb = int(song['beats']) + 9
    drift = np.cumsum(r.normal(0, 0.0025, nb))
    drift = 0.985 + 0.03 * (drift - drift.min()) / (np.ptp(drift) + 1e-9)
    clock = float(r.uniform(0.25, 2.2)) + np.concatenate([[0], np.cumsum(60 / song['bpm'] * drift)])
    at = lambda b: float(np.interp(b, np.arange(len(clock)), clock))
    end = at(song['beats'])
    secs = end + 3.0

    cs = song['chords']
    starts = []
    for i, c in enumerate(cs):
        push = 0.5 if i and c['name'] != 'N' and cs[i - 1]['name'] != 'N' and c['beat'] - cs[i - 1]['beat'] >= 2 and r.random() < song['push'] else 0.0
        starts.append(c['beat'] - push)
    stops = starts[1:] + [song['beats']]
    for c, s, e in zip(cs, starts, stops):
        c['from'], c['to'], c['t'], c['end'] = s, e, at(s), at(e)

    cache = {}

    def note(kind, midi, k=0):
        key = (kind, midi, k % 3)
        if key not in cache:
            f = hz(midi, cents + r.normal(0, 3))
            cache[key] = {
                'steel': lambda: plucked(r, f, 3.5, 1.05, 1.5, pick=0.3), 'nylon': lambda: plucked(r, f, 3.0, 1.5, 1.0, pick=0.12), 'clean': lambda: plucked(r, f, 3.5, 1.25, 2.0, pos=0.24, pick=0.1),
                'bass': lambda: plucked(r, f, 3.5, 1.7, 1.6, pos=0.3, stiff=2e-5, pick=0.06), 'piano': lambda: struck(r, f, 3.0),
            }[kind]()
        return cache[key]

    tracks = {}
    wood = str(r.choice(['steel', 'steel', 'nylon', 'clean'])) if style != 'rock' else 'clean'
    capo = int(r.choice([0, 0, 0, 1, 2, 3, 4]))
    # ---- guitar
    G = Track(secs)
    strum = [STRUMS[bpb][r.integers(len(STRUMS[bpb]))] for _ in range(2)]
    pick = [PICKS[bpb][r.integers(len(PICKS[bpb]))] for _ in range(2)]
    if style != 'piano' or r.random() < 0.4:
        for c in cs:
            if c['name'] == 'N':
                continue
            frets = shape(c['name'], capo, high=False)
            sounding = [(s, m) for s, m in enumerate(frets) if m is not None]
            loud = c['part'] in ('chorus',)
            picked = style == 'pick' or (style == 'strum' and c['part'] == 'intro' and strum[0] == strum[1])
            pat = (pick if picked else strum)[1 if loud else 0]
            b = c['from']
            hits = [b] + [x for x in np.arange(np.floor(b * 2) / 2 + 0.5, c['to'] - 1e-6, 0.5) if x > b + 0.2]
            on = []
            for x in hits:
                mark = pat[int(round((x % bpb) * 2)) % len(pat)]
                if x == b:
                    mark = 'b' if picked else 'D'
                if mark != '-':
                    on.append((x, mark))
            for i, (x, mark) in enumerate(on):
                t = at(x) + (r.normal(0, 0.006) if i else abs(r.normal(0, 0.004)))
                if picked:
                    up = sounding[1:] or sounding
                    s, m = sounding[0] if mark == 'b' else up[max(0, len(up) - int(mark))]
                    both = [(s, m)] + ([up[-1]] if i == 0 and r.random() < 0.5 else [])
                    for s, m in both:
                        G.put(note(wood, m, i), t, until=c['end'], gain=0.5 * r.uniform(0.75, 1), fade=0.06)
                else:
                    until = at(on[i + 1][0]) if i + 1 < len(on) else c['end']
                    row = sounding if mark == 'D' else sounding[::-1][:4]
                    gap = r.uniform(0.004, 0.012)
                    if style == 'rock' and not loud and len(row) > 3:
                        row = row[:4]
                    if i and style != 'rock' and r.random() < 0.06:
                        until = t + 0.05  # a choked stroke
                    for q, (s, m) in enumerate(row):
                        G.put(note(wood, m, i), t + q * gap, until=until + 0.02, gain=0.3 * r.uniform(0.8, 1) * (1 if mark == 'D' else 0.7), fade=0.04)
    if style == 'rock':
        x = G.x / (np.abs(G.x).max() + 1e-9)
        x = np.tanh(x * float(r.uniform(5, 16)))
        G.x = sosfilt(butter(4, [90, 4800], 'bandpass', fs=SR, output='sos'), x)
    elif wood != 'clean':
        for f0, g in ((105, 0.5), (205, 0.35), (420, 0.2)):  # the box
            w = 2 * np.pi * f0 / SR
            q = np.exp(-np.pi * f0 / 9 / SR)
            G.x += g * lfilter([1 - q], [1, -2 * q * np.cos(w), q * q], G.x)
    tracks['guitar'] = G.x
    # ---- piano, and a held sound behind some choruses
    P = Track(secs)
    if style == 'piano' or r.random() < 0.12:
        rolled = r.random() < 0.4
        for c in cs:
            if c['name'] == 'N':
                continue
            root, iv, bass = parse(c['name'])
            low = 36 + (bass - 36) % 12
            hand = sorted(57 + ((root + i) - 57) % 12 for i in iv)
            for i, x in enumerate(np.arange(c['from'], c['to'] - 1e-6, 0.5 if rolled else 1)):
                t = at(x) + abs(r.normal(0, 0.004))
                if i % (4 if rolled else 2) == 0:
                    P.put(note('piano', low, i), t, until=c['end'], gain=0.5, fade=0.08)
                for m in [hand[i % len(hand)]] if rolled else hand:
                    P.put(note('piano', m, i), t + r.uniform(0, 0.006), until=c['end'], gain=0.33, fade=0.08)
    tracks['piano'] = P.x
    O = Track(secs)
    if r.random() < 0.3:
        for c in cs:
            if c['name'] == 'N' or c['part'] not in ('chorus', 'bridge'):
                continue
            root, iv, _ = parse(c['name'])
            n = int((c['end'] - c['t'] + 0.25) * SR)
            t = np.arange(n) / SR
            env = np.clip(t / 0.12, 0, 1) * np.clip((t[-1] - t) / 0.25, 0, 1)
            for i in iv[:3]:
                m = 60 + (root + i) % 12
                for k in range(1, 9):
                    for d in (-5, 5):
                        a = int(c['t'] * SR)
                        seg = np.sin(2 * np.pi * hz(m, cents + d) * k * t + r.uniform(0, 6)) * env / k ** 1.4 * 0.06
                        O.x[a:a + n] += seg[:max(0, len(O.x) - a)]
    tracks['other'] = O.x
    # ---- bass
    B = Track(secs)
    if r.random() < 0.88:
        way = str(r.choice(['held', 'eighths', 'fifths', 'steps', 'beats']))
        late = r.random() < 0.4  # it comes in after the intro
        for i, c in enumerate(cs):
            if c['name'] == 'N' or (late and c['round'] == 0):
                continue
            root, iv, bass = parse(c['name'])
            low = 28 + (bass - 28) % 12
            fifth = low + 7 if 7 in iv and bass == root else low
            xs = [c['from']] + [x for x in np.arange(np.floor(c['from'] * 2) / 2 + 0.5, c['to'] - 1e-6, 0.5) if x > c['from'] + 0.2]
            play = []
            for x in xs:
                y = x % bpb
                if x == c['from']: play.append((x, low))
                elif way == 'eighths': play.append((x, low))
                elif way == 'beats' and y % 1 == 0: play.append((x, low))
                elif way == 'fifths' and y in (2, 3): play.append((x, fifth if y == 2 else low))
                elif way == 'steps' and y % 1 == 0: play.append((x, low if y % 2 == 0 else fifth))
            if way == 'steps' and i + 1 < len(cs) and cs[i + 1]['name'] != 'N' and c['to'] - c['from'] >= 2:
                nxt = 28 + (parse(cs[i + 1]['name'])[2] - 28) % 12  # and a step into the next chord's
                play = [p for p in play if p[0] < c['to'] - 0.9] + [(c['to'] - 0.5, nxt + int(r.choice([-1, 1, -2, 2])))]
            for q, (x, m) in enumerate(play):
                until = at(play[q + 1][0]) if q + 1 < len(play) else c['end']
                B.put(note('bass', m, q), at(x) + r.normal(0, 0.004) * (q > 0), until=until, gain=0.8, fade=0.03)
    tracks['bass'] = B.x
    # ---- drums, voice
    kit = {k: r.uniform(0.7, 1.1) for k in ('kick', 'snare', 'hat')}
    tracks['drums'] = drums(r, kit, song, at, secs) if r.random() < 0.85 else np.zeros(int(secs * SR) + SR)
    line = tune(r, song, at)
    V = sung(r, line, secs, cents)
    if r.random() < 0.3:
        V = V + 0.4 * sung(r, [(t, d, m + (3 if song['minor'] else 4)) for t, d, m in line[len(line) // 2:]], secs, cents)[:len(V)]
    tracks['vocals'] = V

    # ---- the desk: levels, a room, a limiter
    level = {'guitar': 0.20, 'piano': 0.17, 'other': 0.08, 'bass': 0.17, 'drums': 0.16, 'vocals': 0.19}
    room = r.normal(size=int(0.9 * SR)) * np.exp(-np.arange(int(0.9 * SR)) / SR * r.uniform(5, 9))
    room = sosfilt(butter(1, [250, 5000], 'bandpass', fs=SR, output='sos'), room)
    room /= np.sqrt((room ** 2).sum())
    wet = float(r.uniform(0.05, 0.22))
    n = int(secs * SR)
    for k, x in tracks.items():
        x = x[:n]
        loud = np.sqrt((x[np.abs(x) > 1e-4] ** 2).mean()) if (np.abs(x) > 1e-4).any() else 0
        if loud:
            x = x / loud * level[k] * 10 ** (r.uniform(-3, 3) / 20)
            if k not in ('bass',):
                x = x + wet * fftconvolve(x, room)[:n]
        tracks[k] = x
    return tracks, end


def m4a(path, x, rate):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = path[:-4] + '.part.m4a'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', rate, part], input=x.astype(np.float32).tobytes(), check=True)
    os.replace(part, path)


def make(folder, name, side, salt):
    truth_path = f'{folder}/{side}/truth/{name}.json'
    if os.path.exists(truth_path):
        return
    r = np.random.default_rng(int(hashlib.sha256((salt + name).encode()).hexdigest()[:16], 16))
    song = compose(r)
    tracks, end = perform(r, song)
    mix = sum(tracks.values()) + r.normal(0, 0.0006, len(tracks['vocals']))
    peak = np.quantile(np.abs(mix), 0.9995)
    squeeze = lambda x: np.tanh(x / peak * 0.9)
    d = f'{folder}/{side}/made/{name}'
    m4a(f'{d}/song.m4a', squeeze(mix), '160k')
    bleed = 10 ** (-26 / 20)
    for k, x in tracks.items():
        m4a(f'{d}/parts/{k}.m4a', (x + bleed * (mix - x)) / peak * 0.9, '112k')
    m4a(f'{d}/parts/harmonic.m4a', (mix - (1 - bleed) * (tracks['drums'] + tracks['vocals'])) / peak * 0.9, '128k')

    out = []
    for c in song['chords']:
        p = parse(c['name'])
        one = {'name': 'N'} if p is None else {'name': c['name'], 'root': p[0], 'intervals': p[1], 'bass': p[2]}
        if out and out[-1]['name'] == c['name']:
            out[-1]['end'] = c['end']
        else:
            out.append({'t': c['t'], 'end': c['end'], **one})
    first = out[0]['t']
    os.makedirs(os.path.dirname(truth_path), exist_ok=True)
    json.dump({
        'id': name, 'set': 'made', 'group': name, 'duration': len(mix) / SR, 'key': {'tonic': song['tonic'], 'minor': song['minor']}, 'cents': song['cents'],
        'bpm': song['bpm'], 'beatsPerBar': song['bpb'], 'style': song['style'], 'goesUp': song['up'],
        'chords': [{'t': 0.0, 'end': first, 'name': 'N'}, *out],
    }, open(truth_path, 'w'))
    print(name, side, song['style'], NAMES[song['tonic']] + ('m' if song['minor'] else ''), song['bpm'], f"{song['bpb']}/4", f"{song['cents']:+.0f} cents", len(out), 'chords', round(len(mix) / SR), 's', flush=True)


if __name__ == '__main__':
    folder = sys.argv[1]
    names = [a for a in sys.argv[2:] if not a.startswith('--')]
    open_, sealed = split('made', ALL)
    if '--sealed' in sys.argv:
        path = f'{folder}/sealed/salt.txt'
        if not os.path.exists(path):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, 'w').write(secrets.token_hex(16))
        for n in names or sealed:
            make(folder, n, 'sealed', open(path).read().strip())
    else:
        for n in names or open_:
            make(folder, n, 'open', '')
