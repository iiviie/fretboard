"""
From what a listener hears (hear.py) to a tab: notes off its maps, then a string and a fret for each, the cheapest way a hand could play them.

A note: t, off (seconds), midi, conf (0 to 1), string (0 = low E), fret, sure (how clearly that string was heard, 0 to 1; None for a listener that hears none).
"""
import itertools

import numpy as np

OPEN = (40, 45, 50, 55, 59, 64)
FRETS, FPS = 22, 22050 / 256
TOGETHER = .05  # s: struck at once


def heard(onset, note, bar=.4, rings=.3, tail=4):
    """Notes: a start is a peak of `onset` of at least `bar`; it sounds until `note` says otherwise or its pitch starts again."""
    T, out = len(onset), []
    for p in range(OPEN[0] - 21, min(88, OPEN[5] + FRETS - 21 + 1)):
        x = onset[:, p]
        peaks = [i for i in np.flatnonzero(x >= bar) if x[i] >= x[max(0, i - 3):i + 4].max() and (i == 0 or x[i] > x[i - 1])]
        for i, nxt in zip(peaks, peaks[1:] + [T]):
            e = i + 3
            while e < nxt and note[e:e + tail, p].max(initial=0) > rings:
                e += 1
            out.append(dict(t=i / FPS, off=min(e, nxt) / FPS, midi=p + 21, conf=float(x[i])))
    return sorted(out, key=lambda n: (n['t'], n['midi']))


def chords(notes):
    groups = []
    for n in notes:
        if groups and n['t'] - groups[-1][0]['t'] < TOGETHER and len(groups[-1]) < 6 and all(n['midi'] != m['midi'] for m in groups[-1]):
            groups[-1].append(n)
        else:
            groups.append([n])
    return groups


def voice(group, string):
    """[notes, 6]: how clearly each string took each pitch just after it was struck. `string`: [frames, 6 from the high e, 24], class 0 silent, f + 1 fret f"""
    v = np.zeros((len(group), 6))
    for i, n in enumerate(group):
        a = int(n['t'] * FPS) + 1
        b = min(len(string), max(a + 2, min(a + 12, int(n['off'] * FPS) + 1)))
        for s in range(6):
            f = n['midi'] - OPEN[s]
            if 0 <= f <= FRETS:
                v[i, s] = string[a:b, 5 - s, f + 1].mean() if b > a else 0
    return v


def place(notes, string=None, capo=0, trust=1.0, keep=40):
    """Strings and frets for all notes: Viterbi over where the index finger stands. What no string can take is left out."""
    groups = chords(notes)
    best, back = {1 + capo: (0., None)}, []
    for k, g in enumerate(groups):
        v = voice(g, string) if string is not None else np.full((len(g), 6), .5)
        g = sorted(zip(g, v), key=lambda x: x[0]['midi'])
        ways = []
        for strings in itertools.combinations(range(6), len(g)):  # (strings rise with the pitch, as in nearly all playing)
            f = [n['midi'] - OPEN[s] for (n, _), s in zip(g, strings)]
            if min(f) >= capo and max(f) <= FRETS:
                held = [x for x in f if x > capo]
                if not held or max(held) - min(held) <= 4:
                    say = -trust * sum(np.log(.02 + w[s]) for (_, w), s in zip(g, strings)) if string is not None else 0.
                    ways.append((say + .02 * sum(f) + .2 * (strings[-1] - strings[0] + 1 - len(g)), strings, f, held))
        if not ways:  # too far apart for one hand, or crossed: each note where it is heard best
            used, s_, f_ = set(), [], []
            for n, w in g:
                can = [s for s in range(6) if s not in used and capo <= n['midi'] - OPEN[s] <= FRETS]
                s = max(can, key=lambda s: w[s] - .001 * (n['midi'] - OPEN[s])) if can else None
                used.add(s)
                s_.append(s)
                f_.append(None if s is None else n['midi'] - OPEN[s])
            ways = [(5., tuple(s_), f_, [])]
        gap = g[0][0]['t'] - groups[k - 1][0]['t'] if k else 1.
        now, here = {}, sorted(best.items(), key=lambda x: x[1][0])[:keep]
        for w, (say, _, _, held) in enumerate(ways):
            hands = range(max(1 + capo, max(held) - 4), min(held) + 1) if held else [h for h, _ in here]
            for h in hands:
                cost = say + sum(.3 for x in held if x - h == 4)
                c, was = min((b[0] + (.3 * abs(h - p) + .3 * (h != p)) * min(1.5, .35 / max(gap, .1)), p) for p, b in here)
                if h not in now or c + cost < now[h][0]:
                    now[h] = (c + cost, (was, w))
        back.append((g, ways, {h: x[1] for h, x in now.items()}))
        best = now
    out = []
    if not back:
        return out
    h = min(best, key=lambda h: best[h][0])
    for g, ways, came in reversed(back):
        h, w = came[h]
        for (n, v), s, f in zip(g, ways[w][1], ways[w][2]):
            if s is not None:
                out.append({**n, 'string': s, 'fret': f, 'sure': float(v[s]) if string is not None else None})
    return sorted(out, key=lambda n: (n['t'], n['string']))


def match(ref, est, tol=.08, tab=False):
    """Pairs of the same pitch (tab: and string) at most `tol` apart, nearest first."""
    pairs = sorted((abs(r['t'] - e['t']), i, j) for i, r in enumerate(ref) for j, e in enumerate(est)
                   if abs(r['t'] - e['t']) <= tol and r['midi'] == e['midi'] and (not tab or r['string'] == e['string']))
    a, b = {}, set()
    for _, i, j in pairs:
        if i not in a and j not in b:
            a[i] = j
            b.add(j)
    return a


def f1(hit, ref, est):
    return 2 * hit / (ref + est) if ref + est else 0.
