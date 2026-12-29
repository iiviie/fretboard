"""
What the chords are, from the notes that are played. No sound, no listener, no sheet: a program that reads notes.

A note is (from, to, pitch, role). Roles: 'bass'; 'harm', what plays the chords; 'lead', a voice or a tune, which never makes a chord
but does count among "what the song plays around it".

How the truth is made (`chords_of`)
  1. The time is cut wherever a bass or chord note starts (within 45 ms counts as one start: a strum).
  2. Of all ways to cut the song into stretches with one chord each, the one that costs least is taken. A second of a sounding note that is
     not in the chord costs 1 (the bass's: 0.6); a chord note that is hardly heard costs, the third most; a bass on another note than the
     root costs 0.3 a second; a root and its fifth struck by themselves cost 1 a second under any chord with another root (two power
     chords in a row are not one 7th chord); every change costs 0.17. So a step of 0.2 s is worth a change, a passing note in a picked
     chord is not.
  3. Where no third sounds, the chord is BARE: "E5". That is the point of it. A third that sounds for less than a tenth of the stretch is
     no third.
  4. A stretch is not counted ("?") where the notes don't settle it: a chord with another root or third costs nearly as little, or more
     than a third of what sounds isn't in the chord, or it is a tune in single notes (no fifth, no third, under a second a note).
  5. Nothing sounding for 1.5 s and more is "no chord", from half a second after the last note on.

What a song plays around a place (`Around`): the seconds each of the twelve notes sounds, any part, from 10 s before to 10 s after.
"""
import numpy as np

import chords as C

NEAR = 0.045
SILENT = 1.5
WINDOW = 10.0
LONGEST = 16.0

# (name, the notes above the root, of which must be heard: note -> how much its absence costs a second)
KINDS = [
    ('5', (0, 7), {0: .9}, 0.0),
    ('', (0, 4, 7), {0: .5, 4: .9, 7: .15}, 0.0),
    ('m', (0, 3, 7), {0: .5, 3: .9, 7: .15}, 0.0),
    ('sus4', (0, 5, 7), {0: .7, 5: .9, 7: .7}, 0.08),
    ('sus2', (0, 2, 7), {0: .7, 2: .9, 7: .7}, 0.08),
    ('dim', (0, 3, 6), {0: .5, 3: .9, 6: .9}, 0.05),
    ('aug', (0, 4, 8), {0: .5, 4: .9, 8: .9}, 0.10),
    ('7', (0, 4, 7, 10), {0: .5, 4: .9, 7: .1, 10: .9}, 0.05),
    ('m7', (0, 3, 7, 10), {0: .5, 3: .9, 7: .1, 10: .9}, 0.05),
    ('maj7', (0, 4, 7, 11), {0: .5, 4: .9, 7: .1, 11: .9}, 0.05),
    ('6', (0, 4, 7, 9), {0: .5, 4: .9, 7: .5, 9: .9}, 0.08),
    ('m6', (0, 3, 7, 9), {0: .5, 3: .9, 7: .5, 9: .9}, 0.10),
    ('add9', (0, 4, 7, 2), {0: .5, 4: .9, 7: .5, 2: .9}, 0.08),
    ('madd9', (0, 3, 7, 2), {0: .5, 3: .9, 7: .5, 2: .9}, 0.10),
    ('m7b5', (0, 3, 6, 10), {0: .5, 3: .9, 6: .9, 10: .9}, 0.08),
    ('dim7', (0, 3, 6, 9), {0: .5, 3: .9, 6: .9, 9: .9}, 0.10),
    ('7sus4', (0, 5, 7, 10), {0: .7, 5: .9, 7: .5, 10: .9}, 0.12),
]
HEARD = 0.12       # a chord note that sounds for this share of the stretch is there
FOREIGN, FOREIGN_BASS, OTHER_BASS, CHANGE = 1.0, 0.6, 0.3, 0.17
N = len(KINDS) * 12
IN = np.zeros((N, 12), bool)
NEED = np.zeros((N, 12))
EXTRA = np.zeros(N)
ROOT = np.zeros(N, int)
for _k, (_q, _iv, _need, _x) in enumerate(KINDS):
    for _r in range(12):
        _i = _k * 12 + _r
        IN[_i, [(_r + i) % 12 for i in _iv]] = True
        for _n, _c in _need.items():
            NEED[_i, (_r + _n) % 12] = _c
        EXTRA[_i], ROOT[_i] = _x, _r


def chord(i):
    q, iv, *_ = KINDS[i // 12]
    return i % 12, tuple(iv), i % 12


def index(root, iv):
    """The number of a chord among those known here; what isn't known goes by its third and fifth."""
    for k, (_, jv, *_x) in enumerate(KINDS):
        if set(jv) == set(iv):
            return k * 12 + root
    return next(k for k, (_, jv, *_x) in enumerate(KINDS) if set(jv) <= set(iv) and (len(jv) == 3 or len(set(iv)) < 3 or not C.third(iv))) * 12 + root


def seconds(notes, edges):
    """[cut, note 0-11]: for how long each of the twelve sounds in each cut (two octaves of one count once)."""
    out = np.zeros((len(edges) - 1, 12))
    by = {}
    for a, b, m in notes:
        by.setdefault(m % 12, []).append((a, b))
    for p, all_ in by.items():
        all_.sort()
        joined = []
        for a, b in all_:
            if joined and a <= joined[-1][1]:
                joined[-1][1] = max(joined[-1][1], b)
            else:
                joined.append([a, b])
        for a, b in joined:
            i = max(0, int(np.searchsorted(edges, a, 'right')) - 1)
            while i < len(edges) - 1 and edges[i] < b:
                out[i, p] += max(0.0, min(b, edges[i + 1]) - max(a, edges[i]))
                i += 1
    return out


def rest(notes, a, b, silent=SILENT):
    """The stretches of [a, b] in which nothing sounds for `silent` seconds and more."""
    out, last = [], a
    for x, y, *_ in sorted(notes):
        if x - last >= silent:
            out.append((last, x))
        last = max(last, y)
    if b - last >= silent:
        out.append((last, b))
    return out


def chords_of(notes, start, end):
    """[{'t','end', 'root','intervals','bass','name'} or {'t','end','name': 'N'} or {'t','end','name': '?'}], from `start` to `end`."""
    low = [(a, b, m) for a, b, m, r in notes if r == 'bass' and b > start and a < end]
    harm = [(a, b, m) for a, b, m, r in notes if r == 'harm' and b > start and a < end]
    both = sorted(low + harm)
    if not both:
        return [{'t': start, 'end': end, 'name': 'N'}]
    quiet = rest(both, start, end)
    cuts = []
    for t in sorted({max(start, a) for a, _, _ in both} | {x for p in quiet for x in p}):
        if not cuts or t - cuts[-1] > NEAR:
            cuts.append(t)
    edges = np.array(cuts + [end]) if end - cuts[-1] > NEAR else np.array(cuts)
    if edges[0] > start:
        edges = np.concatenate([[start], edges])
    H = seconds(harm, edges)
    # The lowest note that sounds is the bass where no bass plays.
    B = seconds(low, edges)
    for i in range(len(edges) - 1):
        if B[i].sum() < 0.1 * (edges[i + 1] - edges[i]):
            here = [(m, min(b, edges[i + 1]) - max(a, edges[i])) for a, b, m in harm if a < edges[i + 1] - NEAR / 2 and b > edges[i] + NEAR / 2]
            if here:
                m, d = min(here)
                B[i, m % 12] += max(0.0, d)
    D = np.diff(edges)
    # A root and its fifth by themselves, the root lowest: a power chord that speaks for itself.
    P = np.zeros((len(D), 12))
    starts = np.array([a for a, _, _ in both])
    longest = max(b - a for a, b, _ in both)
    for i, d in enumerate(D):
        lo, hi = np.searchsorted(starts, [edges[i] - longest, edges[i + 1]])
        here = [m for a, b, m in both[lo:hi] if min(b, edges[i + 1]) - max(a, edges[i]) > 0.5 * d]
        if here and (min(here) + 7) % 12 in {m % 12 for m in here} and len({m % 12 for m in here}) == 2:
            P[i, min(here) % 12] = d
    sounds = np.minimum(D, np.maximum(H.max(1), B.max(1)))
    still = np.array([any(p[0] - 1e-6 <= a and b <= p[1] + 1e-6 for p in quiet) for a, b in zip(edges[:-1], edges[1:])])
    cH, cB, cD, cP = (np.concatenate([np.zeros((1, *x.shape[1:])), np.cumsum(x, 0)]) for x in (H, B, sounds, P))
    n = len(D)
    best, back, what = np.full(n + 1, np.inf), np.zeros(n + 1, int), np.zeros(n + 1, int)
    best[0] = 0

    def cost(i, j):
        """What each chord costs from cut i to cut j; i may be many."""
        h, b, d = cH[j] - cH[i], cB[j] - cB[i], np.atleast_1d(cD[j] - cD[i])
        h, b = np.atleast_2d(h), np.atleast_2d(b)
        there = np.maximum(h, b)
        out = FOREIGN * h @ (~IN).T + FOREIGN_BASS * b @ (~IN).T
        out = out + OTHER_BASS * (b.sum(1)[:, None] - b[:, ROOT])
        p = np.atleast_2d(cP[j] - cP[i])
        out = out + FOREIGN * (p.sum(1)[:, None] - p[:, ROOT])
        lack = np.clip(1 - there / (HEARD * np.maximum(d, 1e-6))[:, None], 0, 1)
        return out + d[:, None] * (lack @ NEED.T + EXTRA)

    first = 0
    for j in range(1, n + 1):
        if still[j - 1]:
            best[j], back[j], what[j] = best[j - 1], j - 1, -1
            first = j
            continue
        i0 = max(first, int(np.searchsorted(edges, edges[j] - LONGEST)))
        i = np.arange(min(i0, j - 1), j)
        c = cost(i, j)
        k = c.argmin(1)
        total = best[i] + c[np.arange(len(i)), k] + CHANGE
        x = int(total.argmin())
        best[j], back[j], what[j] = total[x], i[x], k[x]
    parts, j = [], n
    while j > 0:
        parts.append((int(back[j]), j, int(what[j])))
        j = int(back[j])
    parts = parts[::-1]
    out = []
    for i, j, k in parts:
        a, b = float(edges[i]), float(edges[j])
        if k < 0:
            out.append({'t': a, 'end': b, 'name': 'N'})
            continue
        root, iv, _ = chord(k)
        bass = (cB[j] - cB[i])
        low_ = root
        p = int(bass.argmax())
        if p != root and bass[p] > 0.6 * bass.sum() and bass[p] > 0:
            low_ = p
        one = {'t': a, 'end': b, 'name': C.NAMES[root] + KINDS[k // 12][0] + ('' if low_ == root else '/' + C.NAMES[low_]), 'root': root, 'intervals': list(iv), 'bass': low_, 'raw': k, 'cuts': (i, j)}
        # Settled? The next best chord with another root or third, and how much of what sounds isn't in this one.
        c = cost(np.array([i]), j)[0]
        d = float(cD[j] - cD[i])
        h = np.maximum(cH[j] - cH[i], cB[j] - cB[i])
        away = float(h[~IN[k]].sum() / max(h.sum(), 1e-9))
        other = min(c[x] for x in range(N) if clash(k, x))
        single = 7 not in iv or h[(root + 7) % 12] < 0.1 * d
        if other - c[k] < 0.10 * max(d, 0.1) or away > 1 / 3 or (C.third(iv) == '' and len(iv) == 2 and single and d < 1.0):
            one = {'t': a, 'end': b, 'name': '?'}
        out.append(one)
    return tidy(out, start, end)


def clash(a, b):
    """Would telling b be wrong where a is true? (Another root, or major against minor; not the same notes under another name.)"""
    (r, iv, _), (s, jv, _) = chord(a), chord(b)
    if {(r + i) % 12 for i in iv} == {(s + i) % 12 for i in jv} and len(iv) > 2:
        return False
    if r != s:
        # A plain triad inside a four-note chord is no clash either way.
        x, y = {(r + i) % 12 for i in iv}, {(s + i) % 12 for i in jv}
        return not (len(x) == 4 and len(y) == 3 and y < x or len(y) == 4 and len(x) == 3 and x < y)
    t, u = C.third(iv), C.third(jv)
    return t != u


def tidy(parts, start, end):
    out = []
    for p in parts:
        p = {k: v for k, v in p.items() if k not in ('raw', 'cuts')}
        if p['name'] == 'N':
            # What rings on after the last note: half a second nobody is asked about.
            if out and out[-1]['name'] != 'N' and p['end'] - p['t'] > 0.5:
                out.append({'t': p['t'], 'end': p['t'] + 0.5, 'name': '?'})
                p['t'] += 0.5
        if out and out[-1]['name'] == p['name']:
            out[-1]['end'] = p['end']
        else:
            out.append(p)
    out[0]['t'], out[-1]['end'] = start, end
    return out


class Around:
    """What a song plays around a place."""
    THERE = 0.02      # of all that sounds in the window
    AGAINST = 0.2     # of the other third's seconds

    def __init__(self, notes):
        ends = sorted({x for a, b, *_ in notes for x in (a, b)}) or [0.0, 1.0]
        self.edges = np.array(ends if len(ends) > 1 else [ends[0], ends[0] + 1])
        self.sum = np.concatenate([np.zeros((1, 12)), np.cumsum(seconds([(a, b, m) for a, b, m, *_ in notes], self.edges), 0)])
        self.all = self.sum[-1]

    def window(self, a, b):
        i, j = np.searchsorted(self.edges, [a - WINDOW, b + WINDOW])
        return self.sum[min(j, len(self.edges) - 1)] - self.sum[max(0, i - 1)]

    def plays(self, pc, a, b, other=None):
        """Is this one of the twelve played around [a, b]? For a third, `other` is the other third: it mustn't drown this one."""
        for w in ((self.window(a, b), self.all) if other is not None else (self.window(a, b),)):
            mine = w[pc] >= self.THERE * max(w.sum(), 1e-9) and w[pc] > 0
            if other is None:
                return mine
            his = w[other] >= self.THERE * max(w.sum(), 1e-9) and w[other] > 0
            if mine or his:
                return bool(mine and w[pc] >= self.AGAINST * w[other])
        return False


SCALE = (0, 2, 4, 5, 7, 9, 11)


def notes_of_key(notes):
    """Which major scale's notes the song uses (0-11), or None where that isn't plain: 92 % of the seconds in it, and 3 points ahead of the next."""
    w = Around(notes).all
    if w.sum() <= 0:
        return None
    fit = [sum(w[(k + s) % 12] for s in SCALE) / w.sum() for k in range(12)]
    o = np.argsort(fit)[::-1]
    return int(o[0]) if fit[o[0]] >= 0.92 and fit[o[0]] - fit[o[1]] >= 0.03 else None
