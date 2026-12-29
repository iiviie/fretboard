"""
How the song is put together: stretches of bars that come back. Written down once each, the way a player would write them: "A, four bars, played three times".
What comes back is judged by its chords and by its sound together.
"""
import numpy as np


def bars_of(place):
    """[(slot from, slot to)] of every bar: from one place 0 to the next; what comes before the first and after the last is a bar too."""
    ones = [i for i, p in enumerate(place) if p == 0 and (i == 0 or place[i - 1] != 0)]
    if not ones:
        return [(0, len(place))]
    if ones[0] > 0:
        ones = [0] + ones
    return [(a, b) for a, b in zip(ones, ones[1:] + [len(place)]) if b > a]


def likeness(bars, chord, sound, slots):
    """[bars, bars]: 1 where two bars have the same chords at the same places (and nearly the same sound), down to 0."""
    n = len(bars)
    row = np.full((n, slots), -1)
    vec = np.zeros((n, slots, sound.shape[1]))
    for i, (a, b) in enumerate(bars):
        k = min(slots, b - a)
        # An early first bar is lined up by its end.
        at = slots - k if i == 0 else 0
        row[i, at:at + k] = chord[a:a + k]
        vec[i, at:at + k] = sound[a:a + k]
    same = np.zeros((n, n)); near = np.zeros((n, n)); both = np.zeros((n, n))
    for s in range(slots):
        ok = (row[:, s] >= 0)[:, None] & (row[:, s] >= 0)[None]
        same += ok & (row[:, s][:, None] == row[:, s][None])
        near += ok * (vec[:, s] @ vec[:, s].T)
        both += ok
    both = np.maximum(both, 1)
    return same / both, near / both


def kinds(same, near, sizes=(4, 8, 2, 6, 12, 3, 5, 7, 16), good=0.8):
    """
    -> [(first bar, bars, kind)] covering the song in order. Takes, again and again, the stretch whose writing once saves most;
    sixteen bars only when they save plainly more than what they are made of.
    """
    n = len(same)
    like = 0.75 * same + 0.25 * np.clip((near - 0.3) / 0.6, 0, 1)
    free = np.ones(n, bool)
    blocks, kind = [], 0
    # How like p bars from i and p bars from j are: means along the slants, all at once.
    slant = np.zeros((n + 1, n + 1))
    for i in range(n):
        slant[i + 1, 1:] = slant[i, :-1] + like[i]
    mean = {p: np.pad((slant[p:, p:] - slant[:n + 1 - p, :n + 1 - p]) / p, ((0, p - 1), (0, p - 1))) for p in sizes if p <= n}
    shift = {(p, q): (slant[p - q:n + 1 - q, p:] - slant[:n + 1 - p, q:n + 1 - p + q]).diagonal() / (p - q) for p in mean for q in (1, 2, 4, 8) if q < p and p % q == 0}
    while free.any():
        best = None
        for p in mean:
            open_ = np.array([free[j:j + p].all() for j in range(n - p + 1)] + [False] * (p - 1))
            for i in np.flatnonzero(open_):
                # Wherever these p bars come back, in order, from the song's start.
                run = mean[p][i] * open_
                if (run >= good).sum() < 2:
                    continue
                hits, j = [], 0
                while j < n:
                    if j == i or run[j] >= good:
                        if j != i and j < i < j + p:
                            j = i
                            continue
                        hits.append(j); j += p
                    else:
                        j += 1
                inside = max((shift[p, q][i] for q in (1, 2, 4, 8) if (p, q) in shift), default=0)
                save = (len(hits) - 1) * p - 1.0 - (2.0 * p if inside >= good + .05 else 0) + 0.02 * p - 0.001 * i
                save *= .87 if p == 16 else 1
                if len(hits) > 1 and (best is None or save > best[0] + 1e-9):
                    best = (save, p, i, hits)
        if best is None or best[0] <= 0:
            break
        _, p, i, hits = best
        for j in hits:
            blocks.append((j, p, kind)); free[j:j + p] = False
        kind += 1
    # What never comes back: each stretch a kind of its own.
    i = 0
    while i < n:
        if free[i]:
            j = i
            while j < n and free[j]:
                j += 1
            blocks.append((i, j - i, kind)); kind += 1
            i = j
        else:
            i += 1
    blocks.sort()
    names = {}
    return [(a, p, names.setdefault(k, len(names))) for a, p, k in blocks]


def together(E, bars, blocks, much):
    """Each bar of a stretch that comes back is heard with the same bar of its other rounds."""
    out = E.copy()
    rounds = {}
    for a, p, k in blocks:
        rounds.setdefault((k, p), []).append(a)
    for (k, p), firsts in rounds.items():
        if len(firsts) < 2:
            continue
        for q in range(p):
            spans = [bars[a + q] for a in firsts]
            long = max(b - a for a, b in spans)
            for s in range(long):
                at = [a + s for a, b in spans if a + s < b]
                if len(at) > 1:
                    m = E[at].mean(0)
                    out[at] = (E[at] + much * m) / (1 + much) * min(1.3, len(at) ** .15)
    return out


def written(blocks, bars, t, chords):
    """
    'sections': the song in order, [{t, end, kind, times}], a kind played over and over told once with how many times;
    'kinds': each kind once, bar by bar, [[chord, ...], ...], as it was heard most.
    """
    # A moment before the first whole bar is no stretch of the song.
    if len(blocks) > 1 and blocks[0][1] == 1 and bars[0][1] - bars[0][0] <= (bars[1][1] - bars[1][0]) / 2:
        order = list(dict.fromkeys(k for _, _, k in blocks[1:]))
        blocks = [(a, p, order.index(k)) for a, p, k in blocks[1:]]
    letters = lambda k: chr(65 + k % 26) + (str(k // 26 + 1) if k >= 26 else '')
    sections = []
    for a, p, k in blocks:
        start, end = float(t[bars[a][0]]), float(t[bars[a + p - 1][1]])
        if sections and sections[-1]['kind'] == letters(k):
            sections[-1]['end'] = round(end, 3); sections[-1]['times'] += 1
        else:
            sections.append({'t': round(start, 3), 'end': round(end, 3), 'kind': letters(k), 'times': 1})
    begin = np.array([c['t'] for c in chords])
    name = lambda x: chords[max(0, int(np.searchsorted(begin, x + 1e-3, 'right')) - 1)]['chord']
    rows = {}
    for a, p, k in blocks:
        row = []
        for q in range(p):
            u, v = bars[a + q]
            bar = []
            for s in range(u, v):
                n = name(float(t[s]))
                if not bar or bar[-1] != n:
                    bar.append(n)
            row.append(tuple(bar))
        rows.setdefault(letters(k), []).append(tuple(row))
    kinds = {}
    for k, many in rows.items():
        kinds[k] = [list(b) for b in max(many, key=lambda m: (many.count(m), -many.index(m)))]
    return {'sections': sections, 'kinds': kinds}
