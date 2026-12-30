"""
Teaching songs richer than the exam's own made-up ones: harmony that moves as jazz, soul, film and folk songs do, parts that lean on each other as in a real
arrangement (a loud power chord with its third in a quiet organ, a walking bass, a tune against the chords, a picked guitar behind strings), and one guitar alone,
strummed, picked, comping, with runs between the chords, clean and through an amplifier; and loud bands, whose driven guitar plays whole chords here and bare ones there.

    EXAM2=…/lab/ear-chords/exam2 EXAM_SOUNDS=… BANK=bank.npz python more_songs.py FOLDER FROM TO        # band-0000 …, solo-0000 …, loud-0000 …; goes on where it stopped

What the chords are is read from the notes by the exam's own rule (exam2/notes.py, branch ear-exam), not from what was meant. Sounds: the exam's two SoundFonts
(GeneralUser GS, MuseScore General) and real guitars' notes from Guitar-TECHS (CC BY 4.0; BANK: ear-chords-a's teach_guitars.py `bank`). No real song's tune or chords.
"""
import hashlib
import json
import os
import sys
import time

import numpy as np
from scipy.signal import butter, sosfilt

X = os.environ.get('EXAM2', '')
sys.path[:0] = [os.path.dirname(X), X]
import band  # noqa: E402
import notes as T  # noqa: E402
from make_songs import sung  # noqa: E402

SR = band.SR
Q = {'': (0, 4, 7), 'm': (0, 3, 7), '7': (0, 4, 7, 10), 'maj7': (0, 4, 7, 11), 'm7': (0, 3, 7, 10), '6': (0, 4, 7, 9), 'm6': (0, 3, 7, 9), 'add9': (0, 4, 7, 2), 'madd9': (0, 3, 7, 2), '9': (0, 4, 7, 10, 2), 'm9': (0, 3, 7, 10, 2),
     'maj9': (0, 4, 7, 11, 2), 'sus4': (0, 5, 7), 'sus2': (0, 2, 7), '7sus4': (0, 5, 7, 10), 'dim': (0, 3, 6), 'dim7': (0, 3, 6, 9), 'm7b5': (0, 3, 6, 10), 'aug': (0, 4, 8), '5': (0, 7)}
# (steps above the key's note, plain kind, how common); what follows is likelier the nearer it is by fifths or a step.
MAJOR = [(0, '', 10), (5, '', 7), (7, '', 7), (9, 'm', 6), (2, 'm', 5), (4, 'm', 3), (10, '', 1.5), (5, 'm', 1), (2, '', 1.2), (4, '', 1), (9, '', .9), (8, '', .6), (3, '', .6), (11, 'dim', .4), (1, 'dim', .3), (6, 'dim', .3)]
MINOR = [(0, 'm', 10), (8, '', 6), (10, '', 6), (3, '', 5), (5, 'm', 5), (7, 'm', 2.5), (7, '', 4), (5, '', 1.2), (2, 'dim', 1), (1, '', .7), (0, '', .5), (11, 'dim', .4), (9, 'dim', .3), (2, '', .5)]
MOVE = {5: 3.0, 7: 1.8, 2: 1.7, 10: 1.7, 9: 1.3, 3: 1.0, 8: 1.2, 4: 1.0, 1: .8, 11: 1.0, 6: .3, 0: .15}


def pick(r, xs, p=None):
    p = None if p is None else np.array(p, float) / np.sum(p)
    return xs[int(r.choice(len(xs), p=p))]


def coloured(r, kind, step, minor, colour):
    """A 7th, a 9th, a sus where the style has them."""
    if r.random() >= colour:
        return kind
    if kind == 'm':
        return pick(r, ('m7', 'm9', 'm6', 'madd9'), (6, 1.5, 1, .6))
    if kind == 'dim':
        return pick(r, ('dim7', 'm7b5'), (1, 1))
    if kind == '' and (step == 7 or (step in (2, 4, 9, 0) and not minor and r.random() < .3)):
        return pick(r, ('7', '9', '7sus4', 'sus4', 'aug'), (6, 1.5, .8, .8, .3))
    return pick(r, ('maj7', '6', 'add9', 'maj9', 'sus2', 'sus4', '7'), (4, 1.2, 1.2, .8, .8, .8, 1))


def progression(r, tonic, minor, colour, bars, beats, quick):
    """[(beats, root, kind, bass)] for some bars."""
    table, out, at, left = MINOR if minor else MAJOR, [], 0, bars * beats
    while left > 1e-9:
        d = float(pick(r, (.5, 1, 1.5, 2, 3, 4, 8), {0: (0, 0, 0, 2, .3, 6, 2), 1: (0, 2, .5, 6, .7, 4, .3), 2: (1.5, 5, 1, 4, .3, 1, 0)}[quick]))
        if beats == 3:
            d = float(pick(r, (1, 2, 3, 6), {0: (0, 0, 6, 2), 1: (1, 1, 6, .5), 2: (4, 3, 3, 0)}[quick]))
        d = min(d, left)
        w = [q * (MOVE[(s - at) % 12] if out else (3 if s == 0 else .4)) for s, _, q in table]
        at, kind, _ = pick(r, table, w)
        kind = coloured(r, kind, at, minor, colour)
        root = (tonic + at) % 12
        low = root
        if r.random() < .12 and kind not in ('dim', 'dim7', 'm7b5', 'aug'):
            low = (root + pick(r, (Q[kind][1], 7, 10 if kind in ('7', 'm7') else 2), (4, 2, .8))) % 12
        out.append((d, root, kind, low))
        left -= d
    return out


def compose(r, solo):
    minor, beats = bool(r.random() < .45), int(pick(r, (4, 3), (.85, .15)))
    bpm, colour = float(r.uniform(60, 175)), float(pick(r, (0, .15, .4, .7, .95), (1, 1.5, 1.5, 1.5, 1.2)))
    tonic, quick = int(r.integers(12)), int(pick(r, (0, 1, 2), (.35, .4, .25)))
    if quick == 2 and bpm > 130:
        quick = 1
    long = r.uniform(18, 38) if solo else r.uniform(55, 72)
    bar = beats * 60 / bpm
    parts = {k: progression(r, tonic, minor, colour, int(pick(r, (2, 4, 8), (1, 3, 1.5))), beats, quick) for k in 'ABC'}
    out, b, n = [], 0.0, 0
    form = pick(r, ('AABABCB', 'ABABCB', 'AAAA', 'ABAC', 'ABCABC'))
    while b * 60 / bpm < long:
        name = form[n % len(form)]
        n += 1
        up = 0
        for _ in range(max(1, int(round(pick(r, (4, 8)) * beats / sum(p[0] for p in parts[name]))))):
            for d, root, kind, low in parts[name]:
                if r.random() < .06:  # no round is quite like the other
                    kind = coloured(r, {'m': 'm', 'd': 'dim'}.get(kind[:1], '') if kind[:3] != 'maj' else '', (root - tonic) % 12, minor, .7)
                out.append({'a': b, 'z': b + d, 'root': (root + up) % 12, 'kind': kind, 'low': (low + up) % 12, 'part': name, 'round': n})
                b += d
        if b * bar / beats > long + 12:
            break
    return {'minor': minor, 'tonic': tonic, 'beats': beats, 'bpm': bpm, 'chords': out, 'end': b, 'colour': colour, 'cents': float(r.uniform(-35, 35)) if r.random() < .6 else 0.0}


def scale(song):
    return {(song['tonic'] + s) % 12 for s in ((0, 2, 3, 5, 7, 8, 10) if song['minor'] else (0, 2, 4, 5, 7, 9, 11))}


def voiced(r, c, centre, last=None, many=None, rootless=False):
    """Notes of a chord about a pitch, near the last ones played."""
    pcs = [(c['root'] + i) % 12 for i in Q[c['kind']]]
    if rootless and len(pcs) > 3:
        pcs = pcs[1:]
    if many:
        keep = pcs[:2] + pcs[3:] if len(pcs) > 3 else pcs   # the fifth goes first
        pcs = keep[:many] if len(keep) > many else pcs[:max(many, len(keep))]
    want = centre if last is None else .5 * centre + .5 * np.mean(last)
    out = []
    for p in pcs:
        m = int(np.round((want - p) / 12)) * 12 + p + int(pick(r, (0, 0, 0, 12, -12), (1, 1, 1, .15, .15)))
        out.append(m)
    return sorted(set(out))


# ---------------------------------------------------------------- how a part plays: [(beat from, beat to, pitch, loudness)]

def held(r, song, cs, centre, again=0.0):
    out, last = [], None
    for c in cs:
        last = voiced(r, c, centre, last)
        xs = [c['a'], c['z']] if r.random() >= again else list(np.arange(c['a'], c['z'] - 1e-6, 2)) + [c['z']]
        out += [(x, y, m, r.uniform(70, 95)) for x, y in zip(xs, xs[1:]) for m in last]
    return out


def comped(r, song, cs, centre, rootless):
    """Chords struck in a rhythm that comes back every two bars."""
    size = 2 * song['beats']
    hits = [h for h in np.arange(0, size, .5) if r.random() < (.55 if h % 1 == 0 else .3)] or [0.0]
    short, out, last = r.random() < .4, [], None
    for c in cs:
        last = voiced(r, c, centre, last, int(pick(r, (3, 4, 5))), rootless)
        xs = [c['a']] + [x for k in range(int(c['a'] // size), int(c['z'] // size) + 1) for h in hits for x in [k * size + h] if c['a'] + .2 < x < c['z'] - .1]
        for x, y in zip(xs, xs[1:] + [c['z']]):
            out += [(x, min(y, x + .35) if short else y, m, r.uniform(68, 100)) for m in last]
    return out


def rolled(r, song, cs, centre, ring):
    """Broken chords."""
    step = .5 if song['bpm'] > 95 or r.random() < .5 else .25
    order = [int(x) for x in r.integers(0, 5, 8)]
    out, last = [], None
    for c in cs:
        last = voiced(r, c, centre, last)
        last = sorted(set(last + [last[0] + 12]))
        for i, x in enumerate(np.arange(c['a'], c['z'] - 1e-6, step)):
            out.append((x, c['z'] if ring else x + step, last[order[i % 8] % len(last)] if i else last[0], r.uniform(66, 96)))
    return out


def bassline(r, song, cs):
    way = pick(r, ('held', 'beats', 'eighths', 'fifths', 'walks', 'octaves'), (3, 2, 2, 2, 2.5, 1))
    out, floor = [], int(pick(r, (28, 31, 33)))
    near = lambda p, m: min((x for x in range(floor, floor + 22) if x % 12 == p), key=lambda x: abs(x - m))
    now = floor + 7
    for c, n in zip(cs, cs[1:] + [None]):
        now = m = near(c['low'], now if way == 'walks' else floor + 5)
        step = {'held': 99, 'eighths': .5}.get(way, 1.0)
        xs = list(np.arange(c['a'], c['z'] - 1e-6, step))
        for i, x in enumerate(xs):
            y = min(c['z'], x + step)
            p = m
            if way == 'fifths' and i % 2 == 1:
                p = m + 7 if 7 in Q[c['kind']] else m
            elif way == 'octaves' and i % 2 == 1:
                p = m + 12
            elif way == 'walks' and i:
                if i == len(xs) - 1 and n is not None:
                    p = near(n['low'], now) + int(pick(r, (-1, 1, 2, -2)))
                else:
                    pcs = {(c['root'] + q) % 12 for q in Q[c['kind']]} if r.random() < .7 else scale(song)
                    p = pick(r, [q for q in range(now - 5, now + 6) if q % 12 in pcs and q != now] or [now])
                now = p
            out.append((x, y - (.1 if r.random() < .3 else 0), int(p), r.uniform(80, 108)))
    return out


def tune(r, song, cs, low, high, busy):
    out, now = [], (low + high) // 2
    for c in cs:
        x = c['a']
        while x < c['z'] - .1:
            d = min(float(pick(r, (.25, .5, 1, 1.5, 2, 3), (busy, 3, 3, 1, 1.5, .5))), c['z'] - x)
            if r.random() < .8:
                pcs = {(c['root'] + q) % 12 for q in Q[c['kind']]} if r.random() < .6 else scale(song)
                ns = [m for m in range(max(low, now - 7), min(high, now + 7) + 1) if m % 12 in pcs]
                if ns:
                    now = int(pick(r, ns, [np.exp(-abs(m - now) / 2.5) for m in ns]))
                    out.append((x, x + d * r.uniform(.75, 1), now, r.uniform(75, 108)))
            x += d
    return out


def powered(r, song, cs):
    """Root and fifth whatever the chord is; its third is another part's business."""
    out, step = [], pick(r, (.5, 1, 99), (2, 1, 2))
    for c in cs:
        m = 40 + (c['root'] - 40) % 12
        if m > 47 and r.random() < .5:
            m -= 0
        fifth = 6 if 6 in Q[c['kind']] and 7 not in Q[c['kind']] else 8 if 8 in Q[c['kind']] else 7
        for x in np.arange(c['a'], c['z'] - 1e-6, step):
            out += [(x, min(c['z'], x + step) - (.12 if step < 9 and r.random() < .5 else 0), y, r.uniform(85, 108)) for y in ([m, m + fifth] + ([m + 12] if step > 1 or r.random() < .5 else []))]
    return out


def driven(r, song, cs):
    """A guitar turned up: in some parts whole chords, in some root and fifth alone, in some both by turns."""
    out, ways = [], {}
    for c in cs:
        if c['part'] not in ways:
            ways[c['part']] = (pick(r, ('whole', 'bare', 'both'), (4, 1.5, 2)), pick(r, (.5, 1, 99), (2, 1, 2)), int(r.integers(48, 62)), r.random() < .4, r.random() < .5)
        what, step, centre, short, close = ways[c['part']]
        m = 40 + (c['root'] - 40) % 12
        if what == 'bare' or c['kind'] == '5' or what == 'both' and r.random() < .5:
            ns = [m, m + (7 if 7 in Q[c['kind']] else 6 if 6 in Q[c['kind']] else 8)] + ([m + 12] if r.random() < .6 else [])
        elif close:
            ns = voiced(r, {**c, 'kind': c['kind'] if r.random() < .5 else {'m': 'm', 'd': 'dim'}.get(c['kind'][:1], '') if c['kind'][:3] != 'maj' else ''}, centre)
        else:
            ns = [x for _, x in grip(r, c, r.random() < .5)]
        for x in np.arange(c['a'], c['z'] - 1e-6, step):
            y = min(c['z'], x + step)
            out += [(x + .008 * k, y - (.4 * (y - x) if short else 0), n, r.uniform(80, 108)) for k, n in enumerate(ns)]
    return out


# ---------------------------------------------------------------- a guitar's own hand

STRINGS = (40, 45, 50, 55, 59, 64)


def grip(r, c, open_=True, shell=False):
    """[(string, pitch)] of a playable shape, its lowest note the chord's bass."""
    pcs, ways = [(c['root'] + i) % 12 for i in Q[c['kind']]], []
    for low in range(0, 4):
        for at in range(0 if open_ else 1, 11):
            f = [x for x in ([0] if open_ and at < 3 else []) + list(range(max(at, 1), at + 4)) if (STRINGS[low] + x) % 12 == c['low']]
            if not f:
                continue
            got, seen = [(low, STRINGS[low] + f[0])], {c['low']}
            for s in range(low + 1, 6):
                if shell and s == low + 1:
                    continue
                ok = [x for x in ([0] if open_ and at < 3 else []) + list(range(max(at, 1), at + 4)) if (STRINGS[s] + x) % 12 in pcs]
                if ok:
                    new = [x for x in ok if (STRINGS[s] + x) % 12 not in seen] or ok
                    x = pick(r, new) if r.random() < .3 else min(new)
                    got.append((s, STRINGS[s] + x))
                    seen.add((STRINGS[s] + x) % 12)
            if shell:
                got = got[:4]
            miss = len(set(pcs) - seen)
            third = len(pcs) > 2 and pcs[1] not in seen
            ways.append((3 * third + miss - .15 * len(got) + .1 * at + r.normal(0, .3), low, got))
    return min(ways)[2] if ways else [(0, 40 + (c['root'] - 40) % 12)]


def guitar(r, song, cs, solo):
    """One player: a way of playing for each part of the song."""
    out, beats, step = [], song['beats'], .5 if song['bpm'] > 80 or r.random() < .6 else .25
    ways = {}
    open_ = r.random() < .6
    for c, n in zip(cs, cs[1:] + [None]):
        if c['part'] not in ways:
            ways[c['part']] = (pick(r, ('strum', 'pick', 'block', 'comp', 'stride', 'funk', 'power'), (3, 3, 2, 2.5, 1.5, 1.2, 1.2) if solo else (3, 3, 1, 1.5, .5, 1, .5)),
                               [bool(r.random() < .62) for _ in range(int(2 * beats / step))], [int(x) for x in r.integers(0, 5, 16)], bool(r.random() < .6), float(pick(r, (0, 0, .25, .5))) if solo else 0.0)
        way, strike, order, ring, fill = ways[c['part']]
        g = grip(r, c, open_, way in ('comp', 'funk') and r.random() < .7)
        if way == 'power' or c['kind'] == '5':
            m = 40 + (c['root'] - 40) % 12
            g = [(0, m), (1, m + (7 if 7 in Q[c['kind']] else 6 if 6 in Q[c['kind']] else 8))] + ([(2, m + 12)] if r.random() < .6 else [])
        z = c['z']
        run = solo and n is not None and z - c['a'] >= 2 and r.random() < fill
        if run:  # a run in single notes into the next chord
            stop = z - float(pick(r, (1, 1.5, 2) if z - c['a'] > 2 else (1,)))
            ns, now = [], g[-1][1]
            for x in np.arange(stop, z - 1e-6, step):
                now = int(pick(r, [m for m in range(now - 4, now + 5) if m % 12 in scale(song) and 45 <= m <= 80] or [now]))
                ns.append((x, x + step, now, r.uniform(75, 104)))
            out += ns
            z = stop
        slots = np.arange(c['a'], z - 1e-6, step)
        if way == 'block' or len(slots) < 2:
            out += [(c['a'] + .012 * i, z, m, r.uniform(75, 104)) for i, (_, m) in enumerate(g)]
            continue
        on = [x for i, x in enumerate(slots) if i == 0 or strike[int(round(x / step)) % len(strike)]]
        if way == 'pick':
            for i, x in enumerate(slots):
                m = g[0][1] if i == 0 or (i % 4 == 0 and r.random() < .5) else g[min(len(g) - 1, 1 + order[i % 16] % max(1, len(g) - 1))][1]
                out.append((x, z if ring else min(z, x + 2 * step), m, r.uniform(70, 100)))
                if i == 0 and r.random() < .4:
                    out.append((x, z if ring else x + 2 * step, g[-1][1], r.uniform(70, 95)))
        elif way == 'stride':  # bass and chord by turns
            for i, x in enumerate(np.arange(c['a'], z - 1e-6, 1.0)):
                ms = [g[0][1] if i % 4 == 0 or len(g) < 3 else g[1][1]] if i % 2 == 0 else [m for _, m in g[1:]]
                out += [(x + .01 * k, min(z, x + 1), m, r.uniform(72, 102)) for k, m in enumerate(ms)]
        else:
            for k, x in enumerate(on):
                y = on[k + 1] if k + 1 < len(on) else z
                y = min(y, x + pick(r, (.12, .2))) if way == 'funk' and r.random() < .7 else min(y, x + .45) if way == 'comp' and r.random() < .5 else y
                up = int(round(x / step)) % 2 == 1
                row = (g[::-1][:4] if up else g)
                gap = r.uniform(.004, .02) * song['bpm'] / 60
                out += [(x + gap * q, y, m, r.uniform(70, 92) if up else r.uniform(80, 106)) for q, (_, m) in enumerate(row)]
    return out


GUITARS = {}
KINDS = os.environ.get('KINDS', 'band solo loud').split()


def real_guitar(r, notes, secs, cents):
    """[(from, to, pitch, loudness)] in seconds, with a real guitar's notes."""
    if not GUITARS:
        GUITARS['x'] = np.load(os.environ['BANK'])['x']
    take = GUITARS['x'][int(r.integers(len(GUITARS['x'])))].astype(np.float32)
    have = [i for i in range(49) if take[i].any()]
    out, sr = np.zeros(int(secs * SR) + SR), 22050
    for a, b, m, v in sorted(notes):
        i = min(have, key=lambda k: abs(40 + k - m))
        step = 2 ** ((m + cents / 100 - 40 - i) / 12) * sr / SR
        x, n = take[i], int(min((b - a) + .06, (len(take[i]) - 2) / sr / (step * SR / sr)) * SR)
        if n < 200:
            continue
        y = np.interp(np.arange(n) * step, np.arange(len(x)), x)
        y = y / (np.abs(y).max() + 1e-9) * (v / 100) ** 1.6
        k = min(n, int(.05 * SR))
        y[-k:] *= np.linspace(1, 0, k)
        at = int(max(0, a) * SR)
        e = min(len(out), at + n)
        out[at:e] += y[:e - at]
    return out[:int(secs * SR)]


def drums(r, song):
    out, beats, half = [], song['beats'], r.random() < .15
    kick = [x for x in np.arange(0, beats, .5) if x == 0 or r.random() < .25]
    snare = [2.0] if half and beats == 4 else [1.0, 3.0] if beats == 4 else [1.0, 2.0]
    ride, step = int(pick(r, (42, 51, 46))), pick(r, (.5, 1.0))
    for bar in np.arange(0, song['end'], beats):
        out += [(bar + x, 36, 105) for x in kick] + [(bar + x, 38, 104) for x in snare] + [(bar + x, ride, 78) for x in np.arange(0, beats, step)]
        if r.random() < .12:
            out += [(bar + beats - 1 + k / 4, int(pick(r, (38, 45, 47, 50))), 98) for k in range(4)]
    return [(x, x + .2, m, v * r.uniform(.85, 1.05)) for x, m, v in out if x < song['end'] - .05]


def perform(r, song, solo, loud=False):
    """→ (tracks [(sound, level in dB)], notes with roles, seconds)"""
    n = int(song['end']) + 9
    drift = np.cumsum(r.normal(0, .004 if solo else .002, n))
    drift = 1 + .03 * (drift - drift.mean()) / (np.ptp(drift) + 1e-9)
    clock = float(r.uniform(.1, 2.0)) + np.concatenate([[0], np.cumsum(60 / song['bpm'] * drift)])
    at = lambda b: float(np.interp(b, np.arange(len(clock)), clock))
    secs = at(song['end']) + 2.0
    sway = r.uniform(.5, .62) if r.random() < .25 else .5  # swung eighths
    swing = lambda b: b if abs(b % 1 - .5) > .02 else np.floor(b) + sway
    lay = lambda xs, loose=.006: [(max(0.0, at(swing(a)) + r.normal(0, loose)), at(z), int(m), v) for a, z, m, v in xs]
    B = [band.bank(f"{os.environ['EXAM_SOUNDS']}/{x}") for x in ('GeneralUser-GS.sf2', 'MuseScore_General.sf2')]
    cs, cents, tracks, notes = song['chords'], song['cents'], [], []

    def add(xs, role, program=None, level=0.0, amp=None, real=False, isdrum=False, voice=False):
        ys = lay(xs, .003 if isdrum else .007)
        if voice:
            x = sung(r, [(a, b - a, m) for a, b, m, _ in sorted(ys)], secs, cents)
        elif real:
            x = real_guitar(r, ys, secs, cents)
        else:
            x = pick(r, B).play(ys, secs, program or 0, drums=isdrum, cents=cents)
        if amp:
            x = band.amplifier(x, r, amp)
        tracks.append((np.asarray(x, float), level))
        if role:
            notes.extend((a, b, m, role) for a, b, m, _ in ys)

    if solo:
        g = guitar(r, song, cs, True)
        real = r.random() < .65
        amp = None if r.random() < .3 else float(np.exp(r.uniform(np.log(.5), np.log(8 if r.random() < .8 else 40))))
        add(g, 'harm', int(pick(r, (24, 25, 26, 27))), 0, amp, real)
        return tracks, sorted(notes), secs
    names = sorted({c['part'] for c in cs})
    some = lambda p: {q for q in names if r.random() < p} or {pick(r, names)}
    of = lambda where: [c for c in cs if c['part'] in where]
    plays, soft = 0, lambda: float(pick(r, (0, -3, -7, -12, -15), (2, 2, 2, 1.5, 1)))
    if loud:
        xs, real, amp = driven(r, song, cs), r.random() < .4, float(np.exp(r.uniform(np.log(5), np.log(48))))
        for take in range(2 if r.random() < .5 else 1):
            add(xs, 'harm' if not take else None, int(pick(r, (25, 26, 27))), 2 - take, amp * r.uniform(.7, 1.4), real)
        plays += 1
    elif r.random() < .3:  # power chords, and somebody else has the thirds
        add(powered(r, song, cs if r.random() < .5 else of(some(.6))), 'harm', None, 2, float(np.exp(r.uniform(np.log(5), np.log(45)))), True)
        plays += 1
        if r.random() < .8:
            add(held(r, song, cs, int(r.integers(55, 70)), .3), 'harm', int(pick(r, (16, 18, 48, 50, 89, 0, 4))), float(pick(r, (-3, -7, -11, -15))))
    if r.random() < (.25 if loud else .6) or not plays:
        real = r.random() < .5
        where = cs if not plays or r.random() < .6 else of(some(.6))
        add(guitar(r, song, where, False), 'harm', int(pick(r, (24, 25, 26, 27))), soft() if plays else 0, None if r.random() < .5 else float(np.exp(r.uniform(np.log(.6), np.log(6)))), real)
        plays += 1
    for _ in range(int(pick(r, (0, 1, 2, 3), (6, 2, 1, 0) if loud else (1, 3, 3, 1)))):
        where = cs if r.random() < .5 else of(some(.6))
        way, centre = pick(r, ('held', 'comp', 'roll', 'stab'), (3, 3, 2, 1)), int(r.integers(52, 74))
        program = int(pick(r, {'held': (16, 17, 18, 19, 48, 49, 50, 51, 52, 88, 89, 91, 4), 'comp': (0, 1, 2, 4, 5, 7, 16, 26), 'roll': (0, 4, 5, 6, 10, 11, 24, 25, 46), 'stab': (61, 62, 0, 48, 55, 27)}[way]))
        xs = held(r, song, where, centre, .3) if way == 'held' else rolled(r, song, where, centre, r.random() < .5) if way == 'roll' else comped(r, song, where, centre, r.random() < .4)
        add(xs, 'harm', program, soft())
    if r.random() < .93:
        add(bassline(r, song, cs), 'bass', int(pick(r, (32, 33, 34, 35, 38, 39), (2, 4, 3, 1, 1, .5))), float(r.uniform(-4, 2)))
    if r.random() < .85:
        add(drums(r, song), None, int(pick(r, (0, 8, 16, 25, 32, 40))), float(r.uniform(-4, 3)), isdrum=True)
    if r.random() < .75:
        add(tune(r, song, cs if r.random() < .5 else of(some(.7)), 55, 77, .3), 'lead', None, float(r.uniform(-3, 3)), voice=True)
    if r.random() < .4:
        add(tune(r, song, of(some(.5)), 60, 88, 1.0), 'lead', int(pick(r, (65, 66, 73, 56, 40, 80, 27, 29, 11, 71))), float(r.uniform(-9, 0)))
    return tracks, sorted(notes), secs


def desk(r, tracks, secs, solo):
    n = int(secs * SR)
    room = r.normal(size=int(.9 * SR)) * np.exp(-np.arange(int(.9 * SR)) / SR * r.uniform(5, 10))
    room = sosfilt(butter(1, [250, 5000], 'bandpass', fs=SR, output='sos'), room)
    room /= np.sqrt((room ** 2).sum())
    from scipy.signal import fftconvolve
    mix, wet = r.normal(0, 10 ** r.uniform(-4.5, -3), n), float(r.uniform(0, .2))
    for x, level in tracks:
        x = np.pad(x, (0, max(0, n - len(x))))[:n]
        loud = band.loudness(x)
        if loud:
            x = x / loud * .16 * 10 ** ((level + r.uniform(-2, 2)) / 20)
            mix += x + wet * fftconvolve(x, room)[:n]
    top = np.quantile(np.abs(mix), .9995) + 1e-9
    return np.tanh(mix / top * float(r.uniform(.7, 1.5))) * .95


def make(folder, name):
    path = f'{folder}/truth/{name}.json'
    if os.path.exists(path):
        return
    solo = name.startswith('solo')
    r = np.random.default_rng(int(hashlib.sha256(('more ' + name).encode()).hexdigest()[:16], 16))
    for _ in range(20):
        song = compose(r, solo)
        if len({c['root'] for c in song['chords']}) >= 3:
            break
    tracks, notes, secs = perform(r, song, solo, name.startswith('loud'))
    os.makedirs(f'{folder}/audio', exist_ok=True)
    os.makedirs(f'{folder}/truth', exist_ok=True)
    band.write(f'{folder}/audio/{name}.m4a', desk(r, tracks, secs, solo))
    chords = T.chords_of(notes, 0.0, secs)
    json.dump({'id': name, 'set': name[:4], 'kind': 'plain', 'group': name, 'duration': secs, 'cents': song['cents'], 'bpm': song['bpm'], 'chords': chords, 'notes': [[round(a, 3), round(b, 3), m, k] for a, b, m, k in notes]}, open(path + '.part', 'w'), default=float)
    os.replace(path + '.part', path)
    held_ = lambda f: sum(c['end'] - c['t'] for c in chords if f(c)) / secs
    print(name, f"{song['bpm']:.0f}", len(chords), 'chords', round(secs), f"s; open {held_(lambda c: c['name'] == '?'):.2f} bare {held_(lambda c: c['name'][-1:] == '5'):.2f}", flush=True)


if __name__ == '__main__':
    t0 = time.time()
    for i in range(int(sys.argv[2]), int(sys.argv[3])):
        for kind in KINDS:
            if time.time() - t0 > 480:
                print('more to do')
                sys.exit(3)
            make(sys.argv[1], f'{kind}-{i:04d}')
    print('all made')
