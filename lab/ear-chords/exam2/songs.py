"""
Made-up songs, four kinds, with what the first exam's maker lacked: power chords through a driven amplifier, riffs whose chords last a
third of a second, palm mutes, dropped tunings, 6/8, half-time parts, key changes, long beginnings with nothing but drums.

    python songs.py FOLDER open|sealed MANY [KIND ...]         KIND: power riff strum pick

Everything is drawn from the song's name, for the sealed ones from the name and FOLDER/sealed/salt.txt as well.
Writes FOLDER/SIDE/audio/NAME.m4a and FOLDER/SIDE/truth/NAME.json. The truth is the writer's own word for each chord, true to the
sample; `chords_of` (notes.py) reads the same chords back from the notes, and what it says is kept beside it as a check.
"""
import hashlib
import json
import os
import secrets
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import band  # noqa: E402
import notes as T  # noqa: E402
from chords import NAMES, parse  # noqa: E402
from make_songs import MAJOR, MINOR, coloured, hz, progression, shape, sung  # noqa: E402

KINDS = ('power', 'riff', 'strum', 'pick')
BANKS = ('GeneralUser-GS.sf2', 'MuseScore_General.sf2')
SOUNDS = os.environ.get('EXAM_SOUNDS', '')
SCALES = {'minor': (0, 2, 3, 5, 7, 8, 10), 'major': (0, 2, 4, 5, 7, 9, 11), 'phrygian': (0, 1, 3, 5, 7, 8, 10), 'dorian': (0, 2, 3, 5, 7, 9, 10), 'mixolydian': (0, 2, 4, 5, 7, 9, 10)}
POWER = {
    True: [(0, 8, 10, 0), (0, 3, 5, 0), (0, 8, 3, 10), (0, 5, 8, 10), (0, 10, 8, 10), (0, 3, 10, 5), (0, 0, 8, 10), (0, 7, 8, 5), (0, 5), (0, 8, 5, 7), (0, 10, 5, 8)],
    False: [(0, 7, 9, 5), (0, 5, 7, 5), (0, 10, 5, 0), (0, 9, 5, 7), (0, 5, 9, 7), (0, 7, 5, 5), (0, 4, 5, 7), (0, 5), (0, 2, 5, 0), (5, 7, 0, 9)],
}
RIFF = {'minor': (0, 3, 5, 7, 10, 8, 2), 'phrygian': (0, 1, 3, 5, 8, 10), 'dorian': (0, 3, 5, 7, 10, 2), 'major': (0, 5, 7, 9, 4, 2), 'mixolydian': (0, 10, 5, 7, 3)}
STRUMS = {4: ['D-D-DUDU', 'D-DU-UDU', 'DUDUDUDU', 'D---D-DU', 'D-DUD-DU', 'D-------', 'D--DD-D-'], 3: ['D-DUDU', 'D-D-D-', 'D-DU-U'], 6: ['D--D--', 'D-DD-D', 'D-UD-U', 'DUDUDU']}
PICKS = {4: ['b321b321', 'b2312312', 'b1234321', 'b3b2b1b2', 'b1b2b3b2'], 3: ['b32123', 'b12321'], 6: ['b12321', 'b32123', 'b21321']}


def pick(r, xs, p=None):
    return xs[int(r.choice(len(xs), p=p))]


# ---------------------------------------------------------------- what is written

def riff(r, mode, bars, bpb, step, pedal):
    """[(beats, how far above the key's note or None for the pedal)], `bars` bars of it; `step` is the shortest beat."""
    pool = RIFF[mode]
    want, out, left = bars * bpb, [], bars * bpb
    while left > 1e-9:
        d = float(pick(r, (step, 2 * step, 3 * step), (0.45, 0.4, 0.15)))
        d = min(d, left)
        if not out:
            x = 0
        elif pedal and out[-1][1] is not None and r.random() < 0.55:
            x = None
        else:
            last = next(y for _, y in reversed(out) if y is not None)
            near = [p for p in pool if p != last]
            w = np.array([np.exp(-min(abs(p - last), 12 - abs(p - last)) / 3) for p in near])
            x = int(pick(r, near, w / w.sum()))
        out.append((d, x))
        left -= d
    return out


def compose(r, kind):
    rock = kind in ('power', 'riff')
    minor = bool(r.random() < (0.72 if rock else 0.35))
    mode = pick(r, ('minor', 'phrygian', 'dorian'), (0.6, 0.2, 0.2)) if minor and rock else 'minor' if minor else pick(r, ('major', 'mixolydian'), (0.75, 0.25)) if rock else 'major'
    tonic = int(r.integers(12))
    bpb = int(pick(r, (4, 3, 6), (0.74, 0.10, 0.16)))
    # In 6/8 the beat here is the eighth note.
    bpm = float(np.round(r.uniform(135, 230) if bpb == 6 else r.uniform(76, 184) if rock else r.uniform(62, 160), 1))
    beat = 60 / bpm
    grid = 1.0 if bpb == 6 else 0.5
    drop = int(pick(r, (0, 1, 2, 4, 5), (0.4, 0.2, 0.25, 0.1, 0.05))) if rock else 0
    colour = float(pick(r, (0.0, 0.15, 0.35, 0.55)))
    hold = lambda: pick(r, [k for k in (bpb / 2, bpb, 2 * bpb) if 1.0 <= k * beat <= 5.0 and k % grid == 0 and (k >= bpb or bpb != 3)] or [bpb])

    def full():
        prog, d = progression(r, minor), hold()
        return [(d, coloured(r, tonic, c, colour, False)) for c in prog]

    def power():
        prog, d = pick(r, POWER[minor]), hold()
        if r.random() < 0.25 and len(prog) == 4 and bpb == 4:
            return [(x * d, NAMES[(tonic + c) % 12] + '5') for c, x in zip(prog, (1.5, .5, 1.5, .5) if d >= bpb else (1, 1, 1, 1))]
        return [(d, NAMES[(tonic + c) % 12] + '5') for c in prog]

    def riffed():
        # The shortest step lasts 0.25 to 0.6 s; the longest three of them.
        step = next(s for s in ((0.5, 1.0, 2.0) if bpb != 6 else (1.0, 2.0, 3.0)) if s * beat >= 0.25)
        one = riff(r, mode, int(pick(r, (1, 2), (0.4, 0.6))), bpb, step, r.random() < 0.4)
        return [(d, None if x is None else NAMES[(tonic + x) % 12] + '5') for d, x in one]

    def part(label):
        if kind == 'riff':
            what = pick(r, ('riff', 'power', 'full', 'alone'), {'intro': (.8, .1, 0, .1), 'verse': (.75, .15, 0, .1), 'chorus': (.4, .45, .15, 0), 'bridge': (.35, .35, .2, .1)}[label])
        elif kind == 'power':
            what = pick(r, ('power', 'full', 'riff'), {'intro': (.85, .1, .05), 'verse': (.85, .1, .05), 'chorus': (.8, .2, 0), 'bridge': (.6, .3, .1)}[label])
        else:
            what = 'full'
        if what == 'full':
            return {'what': 'strum' if kind == 'strum' else 'pick' if kind == 'pick' else pick(r, ('strum', 'pick')), 'prog': full()}
        if what == 'power':
            return {'what': pick(r, ('open', 'mutes', 'eighths', 'gallop'), (.4, .3, .2, .1)), 'prog': power()}
        if what == 'alone':  # a tune in single notes with the bass: no chord there to be right about
            return {'what': 'alone', 'prog': [(d, x and x.replace('5', '1')) for d, x in riffed()]}
        return {'what': 'riff', 'prog': riffed()}

    parts = {k: part(k) for k in ('intro', 'verse', 'chorus', 'bridge')}
    if r.random() < 0.5:
        parts['intro'] = parts['verse']
    form = [('intro', 4), ('verse', 8), ('chorus', 8), ('verse', 8), ('chorus', 8), ('bridge', 8), ('chorus', 8), ('intro', 4)]
    want = r.uniform(58, 80)
    lift = int(pick(r, (1, 2, 3))) if r.random() < 0.2 else 0
    half = pick(r, ('verse', 'chorus', 'bridge')) if r.random() < 0.2 else None
    lead_in = float(r.uniform(7, 16)) if r.random() < 0.2 else 0.0
    out, secs_, b = [], [], 0.0
    if lead_in:  # drums alone before the first chord
        b = max(1, round(lead_in / beat / bpb)) * float(bpb)
        out.append({'beat': 0.0, 'end': b, 'name': 'N', 'part': 'drums', 'what': 'none', 'round': 0, 'lift': 0})
        secs_.append({'from': 0.0, 'to': b, 'part': 'drums', 'what': 'none', 'half': False, 'lift': 0})
    up_from = None
    for i, (label, bars) in enumerate(form):
        if (b - (out[0]['end'] if lead_in else 0)) * beat > want:
            break
        p = parts[label]
        # The key goes up for good at the third chorus or, in a short song, the second verse.
        up = lift if lift and i >= (3 if lift != 3 else 4) else 0
        if up and up_from is None:
            up_from = b
        slow = half == label
        end, k, a = b + bars * bpb, 0, b
        while b < end - 1e-9:
            d, n = p['prog'][k % len(p['prog'])]
            d = min(d * (2 if slow and p['what'] not in ('riff', 'alone') else 1), end - b)
            if n and up:
                n = moved(n, up)
            out.append({'beat': b, 'end': b + d, 'name': n or 'pedal', 'part': label, 'what': p['what'], 'round': len(secs_), 'lift': up})
            b += d
            k += 1
        secs_.append({'from': a, 'to': b, 'part': label, 'what': p['what'], 'half': slow, 'lift': up})
        if r.random() < 0.07:
            out.append({'beat': b, 'end': b + bpb, 'name': 'N', 'part': 'drums', 'what': 'none', 'round': len(secs_), 'lift': up})
            secs_.append({'from': b, 'to': b + bpb, 'part': 'drums', 'what': 'none', 'half': False, 'lift': up})
            b += bpb
    return {'kind': kind, 'minor': minor, 'mode': mode, 'tonic': tonic, 'bpb': bpb, 'bpm': bpm, 'grid': grid, 'drop': drop, 'chords': out, 'sections': secs_, 'beats': b, 'lift': lift if up_from is not None else 0, 'upFrom': up_from,
            'cents': float(np.round(r.uniform(-35, 35), 1)) if r.random() < 0.6 else 0.0, 'push': float(pick(r, (0, 0, 0.35, 0.7))) if not rock else 0.0}


def moved(name, k):
    if name.endswith(('1', '5')) and name[-2] not in 'jdgsm':
        return NAMES[(parse(name[:-1])[0] + k) % 12] + name[-1]
    root, _, bass = parse(name)
    head, _, tail = name.partition('/')
    q = head[2:] if head[1:2] in ('#', 'b') else head[1:]
    return NAMES[(root + k) % 12] + q + ('/' + NAMES[(bass + k) % 12] if tail else '')


# ---------------------------------------------------------------- who plays what

def sing(r, song, at):
    """A tune in the key's scale over everything but beginnings: so the thirds a power chord leaves out are mostly to be had around it."""
    scale = SCALES[song['mode']]
    out, now = [], 62 + int(r.integers(0, 8))
    quiet = {s['from'] for s in song['sections'] if s['part'] in ('intro', 'drums') or (s['part'] == 'bridge' and r.random() < 0.4) or r.random() < 0.08}
    for s in song['sections']:
        if s['from'] in quiet:
            continue
        own = [c for c in song['chords'] if s['from'] <= c['beat'] < s['to']]
        b, unit = s['from'] + (0 if r.random() < 0.5 else song['grid']), song['grid']
        while b < s['to'] - 0.2:
            d = min(unit * float(pick(r, (1, 2, 3, 4), (.42, .36, .1, .12))), s['to'] - b)
            if r.random() < 0.17:
                b += d
                continue
            c = next((c for c in reversed(own) if c['beat'] <= b + 1e-9), None)
            keys = {(song['tonic'] + s['lift'] + x) % 12 for x in scale}
            pcs = keys
            if c and c['name'] not in ('N', 'pedal') and not c['name'].endswith('1') and b % 1 == 0 and r.random() < 0.65:
                root, iv, _ = parse(c['name'])
                pcs = {(root + i) % 12 for i in iv}
                if len(iv) == 2:  # over a power chord the voice may well sing the third the key has
                    pcs |= {(root + i) % 12 for i in (3, 4)} & keys
            near = [m for m in range(now - 5, now + 6) if 57 <= m <= 77 and m % 12 in pcs]
            if near:
                w = np.array([np.exp(-abs(m - now) / 2.2) for m in near])
                now = int(pick(r, near, w / w.sum()))
                t = at(b) + r.normal(0.012, 0.015)
                out.append((max(0.0, t), (at(b + d) - at(b)) * r.uniform(0.75, 0.98), now))
            b += d
    return out


def hits_of(c, what, bpb, grid, r):
    """[(from, to, muted, loudness)] in beats: when a power chord is struck while it lasts."""
    a, e = c['beat'], c['end']
    if what in ('open', 'riff', 'alone'):
        long = e - a > (2 if bpb != 6 else 3) and what == 'open'
        xs = [a] + ([x for x in np.arange(a + bpb / 2, e - 1e-6, bpb / 2)] if long else [])
        return [(x, y, False, 104) for x, y in zip(xs, xs[1:] + [e])]
    step = grid
    if what == 'gallop' and bpb != 6:
        out = []
        for x in np.arange(a, e - 1e-6, 1.0):
            for off, d in ((0, .5), (.5, .25), (.75, .25)):
                if x + off < e - 1e-6:
                    out.append((x + off, min(e, x + off + d), off > 0 or x > a, 100 if off == 0 else 84))
        return out
    xs = list(np.arange(a, e - 1e-6, step))
    return [(x, min(e, x + step), what == 'mutes' and i > 0, 104 if i == 0 else 90) for i, x in enumerate(xs)]


def drummer(r, song, at):
    bpb, out = song['bpb'], []
    kick = {4: pick(r, ((0, 2), (0, 1.5, 2), (0, 2.5), (0, .5, 2, 2.5), (0, 1, 2, 3), (0, 1.5, 2.5))), 3: (0,), 6: pick(r, ((0,), (0, 2), (0, 5)))}[bpb]
    back = {4: (1, 3), 3: pick(r, ((1, 2), (2,))), 6: (3,)}[bpb]
    ride = pick(r, (42, 42, 51, 46, 49 if song['kind'] == 'riff' else 42))
    step = song['grid'] if song['bpm'] < 150 or bpb == 6 else 1.0
    silent = song['kind'] in ('strum', 'pick') and r.random() < 0.2
    if silent and song['chords'][0]['name'] != 'N':
        return None
    hush = song['chords'][0]['name'] != 'N' and r.random() < 0.35
    v = lambda x: x * r.uniform(0.86, 1.05)
    for i, s in enumerate(song['sections']):
        if hush and i == 0:
            continue
        bk, sn = (kick, back) if not s['half'] else ({4: (0, 2.5), 3: (0,), 6: (0,)}[bpb], {4: (2,), 3: (2,), 6: (3,)}[bpb])
        out.append((s['from'], 49, v(105)))
        for b in np.arange(s['from'], s['to'] - 1e-6, step / 2 if step == 1 and False else step):
            x = (b - s['from']) % bpb
            fill = s['to'] - b <= bpb / 2 and i % 2 == 1
            if x in kick and not s['half'] or s['half'] and x in bk:
                out.append((b, 36, v(108)))
            if x in sn:
                out.append((b, 38, v(110)))
            elif fill:
                out.append((b, int(pick(r, (38, 45, 47, 50, 43))), v(100)))
            out.append((b, 44 if False else ride, v(84 if x % 1 == 0 else 66)))
    return [(max(0.0, at(b) + r.normal(0, 0.004)), max(0.0, at(b)) + 0.25, m, u) for b, m, u in out]


def perform(r, song):
    """→ [(family, sound)], the notes with their roles, and each chord's times."""
    nb = int(song['beats']) + 9
    drift = np.cumsum(r.normal(0, 0.0025, nb))
    drift = 0.985 + 0.03 * (drift - drift.min()) / (np.ptp(drift) + 1e-9)
    clock = float(r.uniform(0.25, 2.2)) + np.concatenate([[0], np.cumsum(60 / song['bpm'] * drift)])
    at = lambda b: float(np.interp(b, np.arange(len(clock)), clock))
    end = at(song['beats'])
    secs = end + 3.0
    cs = song['chords']
    for i, c in enumerate(cs):
        early = i and song['push'] and c['name'] != 'N' and cs[i - 1]['name'] != 'N' and c['beat'] - cs[i - 1]['beat'] >= 2 and r.random() < song['push']
        c['a'] = c['beat'] - (song['grid'] if early else 0)
    for c, n in zip(cs, cs[1:] + [None]):
        c['z'] = n['a'] if n else song['beats']
        c['t'], c['to'] = at(c['a']), at(c['z'])

    sounds = f'{SOUNDS}/{pick(r, BANKS)}'
    B = band.bank(sounds)
    other = band.bank(f'{SOUNDS}/{pick(r, BANKS)}')
    kind, bpb, cents, grid = song['kind'], song['bpb'], song['cents'], song['grid']
    low = 40 - song['drop']
    tracks, notes = [], []
    keep = lambda xs, role: notes.extend((float(a), float(b), int(m), role) for a, b, m, _ in xs)

    # ---- power chords and riffs, through the amplifier: one player or two
    strings3 = r.random() < 0.65
    rhythm, pm = [], []
    pedal_full = r.random() < 0.5
    for c in cs:
        if c['what'] not in ('open', 'mutes', 'eighths', 'gallop', 'riff', 'alone') or c['name'] == 'N':
            continue
        ped = c['name'] == 'pedal'
        root = (song['tonic'] + c['lift']) % 12 if ped else parse(c['name'].replace('1', '5'))[0]
        m = low + (root - low) % 12
        single = c['what'] == 'alone' or (ped and not pedal_full)
        for a, b, mute, v in hits_of({'beat': c['a'], 'end': c['z']}, c['what'], bpb, grid, r):
            mute = mute or ped
            t, u = at(a) + (0 if a == c['a'] else r.normal(0, 0.004)), at(b)
            u = t + min(u - t, 0.16) if mute and r.random() < 0.7 else u - (u - t) * float(pick(r, (0.0, 0.03, 0.1)))
            shape_ = [m + (12 if c['what'] == 'alone' else 0)] if single else [m, m + 7] + ([m + 12] if strings3 and not mute else [])
            for q, x in enumerate(shape_):
                (pm if mute else rhythm).append((t + q * 0.003, u, x, v * r.uniform(0.92, 1.05)))
        c['played'] = 'single' if single else 'bare'
    if rhythm or pm:
        keep(rhythm + pm, 'harm')
        drive = float(np.exp(r.uniform(np.log(6), np.log(60))))
        song['drive'] = round(drive, 1)
        for take in range(2 if r.random() < 0.65 else 1):
            b2 = B if take == 0 else other
            shake = lambda xs: [(max(0, a + (r.normal(0, 0.006) if take else 0)), b, m, v) for a, b, m, v in xs]
            dry = b2.play(shake(rhythm), secs, int(pick(r, b2.electric)), cents=cents + (r.normal(0, 3) if take else 0))
            wet = b2.play(shake(pm), secs, 28, cents=cents)
            tracks.append(('amp', band.amplifier(dry + 0.9 * wet, r, drive * r.uniform(0.7, 1.4))))
    # ---- full chords: strummed, picked, or at the keys
    wood = int(pick(r, (25, 25, 24, *B.electric))) if kind in ('strum', 'pick') else int(pick(r, B.electric))
    capo = int(pick(r, (0, 0, 0, 1, 2, 3, 4))) if kind in ('strum', 'pick') else 0
    strum, picks = [pick(r, STRUMS[bpb]) for _ in range(2)], [pick(r, PICKS[bpb]) for _ in range(2)]
    G = []
    for c in cs:
        if c['what'] not in ('strum', 'pick') or c['name'] == 'N':
            continue
        frets = [(s, m) for s, m in enumerate(shape(c['name'], capo)) if m is not None]
        loud = 1 if c['part'] == 'chorus' else 0
        pat = (picks if c['what'] == 'pick' else strum)[loud]
        a, z = c['a'], c['z']
        xs = [a] + [x for x in np.arange(np.floor(a / grid) * grid + grid, z - 1e-6, grid) if x > a + 0.2]
        on = [(x, 'b' if x == a and c['what'] == 'pick' else 'D' if x == a else pat[int(round((x % bpb) / grid)) % len(pat)]) for x in xs]
        on = [(x, k) for x, k in on if k != '-']
        for i, (x, k) in enumerate(on):
            t = at(x) + (r.normal(0, 0.005) if i else 0)
            if c['what'] == 'pick':
                up = frets[1:] or frets
                m = frets[0][1] if k == 'b' else up[max(0, len(up) - int(k))][1]
                for y in [m] + ([up[-1][1]] if i == 0 and r.random() < 0.5 else []):
                    G.append((t, c['to'], y, r.uniform(76, 100)))
            else:
                u = at(on[i + 1][0]) if i + 1 < len(on) else c['to']
                row = frets if k == 'D' else frets[::-1][:4]
                gap = r.uniform(0.003, 0.011)
                if i and r.random() < 0.06:
                    u = t + 0.06
                G += [(t + q * gap, u, y, (96 if k == 'D' else 74) * r.uniform(0.88, 1.08)) for q, (_, y) in enumerate(row)]
    if G:
        keep(G, 'harm')
        x = B.play(G, secs, wood, cents=cents)
        if kind in ('power', 'riff') and r.random() < 0.5:
            x = band.amplifier(x, r, r.uniform(1.5, 4))  # barely driven: the thirds stay clear
        tracks.append(('guitar', x))
    # ---- keys and strings behind, holding the whole chord (over power chords only the bare notes)
    for family, programs, chance in (('piano', (0, 0, 4, 1), 0.35 if kind in ('strum', 'pick') else 0.05), ('organ', (16, 18, 89, 48, 50), 0.25)):
        if r.random() >= chance:
            continue
        K, where = [], pick(r, ({'chorus', 'bridge'}, {'verse', 'chorus', 'bridge', 'intro'}))
        for c in cs:
            if c['name'] in ('N', 'pedal') or c['part'] not in where or c['what'] in ('riff', 'alone'):
                continue
            root, iv, bass = parse(c['name'])
            hand = sorted(57 + (root + i - 57) % 12 for i in iv)
            for x in np.arange(c['a'], c['z'] - 1e-6, (bpb if family == 'organ' else 1.0 if bpb != 6 else 3.0) * (1 if family == 'piano' else 99)):
                e = c['z'] if family == 'organ' else min(c['z'], x + (1 if bpb != 6 else 3))
                K += [(at(x) + r.uniform(0, 0.006), at(e), m, r.uniform(70, 92)) for m in hand + ([36 + (bass - 36) % 12] if family == 'piano' and x == c['a'] else [])]
        if K:
            keep(K, 'harm')
            tracks.append((family, B.play(K, secs, int(pick(r, programs)), cents=cents)))
    # ---- bass
    if r.random() < 0.92:
        way, L = pick(r, ('held', 'eighths', 'beats', 'fifths')), []
        late = r.random() < 0.25
        floor = low - 12
        for c in cs:
            if c['name'] == 'N' or (late and c['round'] == cs[1 if cs[0]['name'] == 'N' else 0]['round']):
                continue
            if c['name'] == 'pedal':
                p = (song['tonic'] + c['lift']) % 12
                fifth = p
            else:
                root, iv, p = parse(c['name'].replace('1', '5') if c['what'] == 'alone' else c['name'])
                fifth = (root + 7) % 12 if 7 in iv and p == root else p
            m = floor + (p - floor) % 12
            if way == 'held' or c['z'] - c['a'] <= grid + 1e-9:
                xs = [c['a']]
            else:
                xs = [c['a']] + [x for x in np.arange(np.floor(c['a']) + (grid if way == 'eighths' else 1), c['z'] - 1e-6, grid if way == 'eighths' else 1) if x > c['a'] + 0.2]
            for i, (x, y) in enumerate(zip(xs, xs[1:] + [c['z']])):
                q = m + ((fifth - m) % 12 if way == 'fifths' and c['what'] != 'alone' and i % 4 == 2 else 0)
                L.append((at(x) + (r.normal(0, 0.004) if i else 0), at(y), q, r.uniform(84, 108)))
        if L:
            keep(L, 'bass')
            tracks.append(('bass', B.play(L, secs, int(pick(r, (33, 34, 33, 34, 32) if kind in ('strum', 'pick') else (33, 34, 34))), cents=cents)))
    # ---- drums, voice, a lead guitar in the bridge
    D = drummer(r, song, at)
    if D:
        tracks.append(('drums', B.play(D, secs, int(pick(r, (0, 8, 16) if kind in ('power', 'riff') else (0, 8, 40))), drums=True)))
    line = sing(r, song, at)
    if line and r.random() < 0.93:
        tracks.append(('voice', sung(r, line, secs, cents)))
        notes += [(t, t + d, m, 'lead') for t, d, m in line]
    if kind in ('power', 'riff') and r.random() < 0.35:
        scale = SCALES[song['mode']]
        solo = []
        for s in song['sections']:
            if s['part'] not in ('bridge', 'intro') or r.random() < 0.4:
                continue
            pool = [m for m in range(62, 86) if (m - song['tonic'] - s['lift']) % 12 in scale]
            i, b = int(r.integers(4, len(pool) - 4)), s['from']
            while b < s['to'] - 1e-6:
                d = min(grid * float(pick(r, (.5, 1, 2, 4), (.25, .4, .25, .1))), s['to'] - b)
                i = int(np.clip(i + r.integers(-2, 3), 0, len(pool) - 1))
                if r.random() < 0.85:
                    solo.append((at(b), at(b + d), pool[i], r.uniform(84, 110)))
                b += d
        if solo:
            keep(solo, 'lead')
            tracks.append(('lead', band.amplifier(B.play(solo, secs, int(pick(r, B.electric)), cents=cents), r, 25)))
    return tracks, sorted(notes), at, end, secs


LEVELS = {'amp': 0.17, 'guitar': 0.19, 'piano': 0.15, 'organ': 0.08, 'bass': 0.17, 'drums': 0.17, 'voice': 0.18, 'lead': 0.11}


def one(c):
    """A chord for the truth file. Single notes that pass within a second are nobody's chord: '?'. A held or repeated one is its root, bare."""
    if c['name'] == 'N':
        return {'name': 'N'}
    if c.get('played') == 'single':
        return {'name': '?'}
    name = c['name'] if c['name'] != 'pedal' else c['root'] + '5'
    root, iv, bass = parse(name)
    return {'name': name, 'root': root, 'intervals': list(iv), 'bass': bass}


def agreed(written, read):
    """
    Two witnesses: the writer, and the notes read by a program that doesn't know the writer. Where the notes hold no third although one was
    meant (a picked chord broken off early), the chord is what was played: bare. Where the two part otherwise for over a tenth of a second,
    or the notes don't settle it, nobody is asked.
    """
    out = []
    for c in written:
        a = c['t']
        for d in read:
            lo, hi = max(a, d['t']), min(c['end'], d['end'])
            if hi - lo <= 0:
                continue
            x = {**c, 't': lo, 'end': hi}
            if c['name'] not in 'N?' and d['name'] not in 'N?':
                ok = c['root'] == d['root'] and T.C.third(c['intervals']) == T.C.third(d['intervals']) or not T.clash(T.index(c['root'], c['intervals']), T.index(d['root'], d['intervals']))
                if not ok and c['root'] == d['root'] and len(d['intervals']) == 2:
                    x = {**d, 't': lo, 'end': hi}
                elif not ok and hi - lo > 0.1:
                    x = {'t': lo, 'end': hi, 'name': '?'}
            elif c['name'] != d['name'] and hi - lo > 0.1:
                x = {'t': lo, 'end': hi, 'name': '?'}
            out.append(x)
    joined = []
    for x in out:
        if joined and joined[-1]['name'] == x['name']:
            joined[-1]['end'] = x['end']
        else:
            joined.append(x)
    return joined


T0 = time.time()


def stop_in_time():
    """Turns in the shared queue are short: stop after eight minutes, the next one goes on."""
    if time.time() - T0 > 480:
        print('more to do', flush=True)
        sys.exit(3)


def make(folder, name, side, kind, salt):
    path = f'{folder}/{side}/truth/{name}.json'
    if os.path.exists(path):
        return
    stop_in_time()
    r = np.random.default_rng(int(hashlib.sha256((salt + name).encode()).hexdigest()[:16], 16))
    song = compose(r, kind)
    tracks, notes, at, end, secs = perform(r, song)
    out = [{'t': 0.0, 'end': song['chords'][0]['t'], 'name': 'N'}]
    for c in song['chords']:
        c['root'] = NAMES[(song['tonic'] + c['lift']) % 12]
        x = one(c)
        if out[-1]['name'] == x['name']:
            out[-1]['end'] = c['to']
        else:
            out.append({'t': c['t'], 'end': c['to'], **x})
    out = agreed(out, T.chords_of(notes, 0.0, end))
    x = band.desk(tracks, r, secs, LEVELS)
    band.write(f'{folder}/{side}/audio/{name}.m4a', x)
    t0 = song['chords'][0]['t']
    up = song['upFrom']
    key = lambda k: {'tonic': (song['tonic'] + k) % 12, 'minor': song['minor']}
    felt = song['bpm'] / 3 if song['bpb'] == 6 else song['bpm']
    truth = {
        'id': name, 'set': 'made', 'kind': kind, 'group': name, 'duration': len(x) / band.SR, 'key': key(0), 'mode': song['mode'],
        'keys': [{'t': 0.0, **key(0)}] + ([{'t': at(up), **key(song['lift'])}] if up is not None else []),
        'cents': song['cents'], 'bpm': felt, 'beatsPerBar': song['bpb'], 'half': any(s['half'] for s in song['sections']), 'drop': song['drop'], 'drive': song.get('drive'),
        'bars': [round(at(b), 4) for s in song['sections'] for b in np.arange(s['from'], s['to'] - 1e-6, song['bpb'])],
        'chords': out, 'notes': [[round(a, 3), round(b, 3), m, k] for a, b, m, k in notes],
    }
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.part', 'w') as f:
        json.dump(truth, f)
    os.replace(path + '.part', path)
    print(name, side, kind, f"{felt:.0f}", f"{song['bpb']}/{8 if song['bpb'] == 6 else 4}", len(out), 'chords', round(len(x) / band.SR), 's', flush=True)


def salt_of(folder, side):
    if side == 'open':
        return ''
    path = f'{folder}/sealed/salt.txt'
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as f:
            f.write(secrets.token_hex(16))
    return open(path).read().strip()


if __name__ == '__main__':
    folder, side, many = os.path.abspath(sys.argv[1]), sys.argv[2], int(sys.argv[3])
    from split2 import made_names
    for kind in sys.argv[4:] or KINDS:
        for n in made_names(kind, side, many):
            make(folder, n, side, kind, salt_of(folder, side))
