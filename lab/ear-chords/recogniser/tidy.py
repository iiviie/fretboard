"""
What a musician does with the chords once heard: a name a guitarist reads, bars, sections that come back shown once, the capo.
The spelling, the easy shapes and the choice of capo follow the app (src/lib/music.ts); test_listen.py holds the two side by side.
"""
import numpy as np

SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
FLAT_MAJOR = {5, 10, 3, 8, 1, 6}
OPEN_FRIENDLY = set('C A G E D Am Em Dm A7 E7 D7 G7 C7 B7 Am7 Em7 Dm7 Cmaj7 Fmaj7 Asus2 Asus4 Dsus2 Dsus4 Esus4 Cadd9'.split())


def flats_in(tonic, minor):
    return ((tonic + 3) % 12 if minor else tonic) in FLAT_MAJOR


def key_name(tonic, minor):
    return (FLATS if flats_in(tonic, minor) else SHARPS)[tonic] + ('m' if minor else '')


SHARPS_OF = {7: 1, 2: 2, 9: 3, 4: 4, 11: 5}  # G D A E B, and how many sharps each has


def names_in(tonic=None, minor=False):
    """
    Twelve names for the notes of a key: flats where the app writes flats; in the sharp keys sharps, but for the notes outside the key
    that guitarists know as Bb, Eb and Ab (the app's normalizeSymbol).
    """
    if tonic is None:
        return SHARPS
    if flats_in(tonic, minor):
        return FLATS
    n = SHARPS_OF.get((tonic + 3) % 12 if minor else tonic, 0)
    out = list(SHARPS)
    for pc, order in ((8, 3), (3, 4), (10, 5)):  # G#, D#, A# belong to a key with that many sharps
        if n < order:
            out[pc] = FLATS[pc]
    return out


def spell(chord, names):
    """(root, quality, bass) as words: "F#m7", "G/B"."""
    if chord is None:
        return 'N'
    root, q, bass = chord
    return names[root] + q + ('' if bass == root else '/' + names[bass])


WORTH = 0.25  # a capo is offered only where a quarter more of the chords become open shapes (src/components/SongPage.tsx)


def capo(chords):
    """
    The app's own choice: capoSuggestions (src/lib/music.ts) ranks the frets 0 to 7 by the share of the song's different chords that become open
    shapes, the lowest of equals first; its page offers the first only when that is a quarter more than without a capo. `chords`: (root, quality,
    bass) as they sound, every one that is told. fret 0: none is offered.
    """
    seen = list(dict.fromkeys(c for c in chords if c is not None))
    if not seen:
        return None
    ways = []
    for at in range(8):
        shapes = []
        for root, q, bass in seen:
            s = spell(((root - at) % 12, q, (bass - at) % 12), SHARPS)
            for a, b in (('A#', 'Bb'), ('D#', 'Eb'), ('G#', 'Ab')):  # normalizeSymbol
                if s.startswith(a):
                    s = b + s[2:]
            shapes.append(s)
        ways.append((sum(s in OPEN_FRIENDLY for s in shapes) / len(shapes), -at, shapes))
    best = max(ways, key=lambda w: w[:2])
    if best[0] - ways[0][0] < WORTH:
        best = ways[0]
    return {'capo': -best[1], 'easy': round(best[0], 3), 'shapes': dict(zip(seen, best[2]))}


# ---------------------------------------------------------------- sections

def same(a, b):
    """Two bars' chords, (root, minor?) with how much of the bar each fills: the share that agrees."""
    return sum(min(a.get(k, 0), b.get(k, 0)) for k in a)


def phrases(S, silent, size=4, near=0.75):
    """
    The song cut into phrases of four bars, with a bar left over here and there, so that as many phrases as can be go like another one in the
    song. Least cost: 1 for a phrase that is like no other, 0.35 for one that is, 0.45 for a bar left over (nothing for a silent one).
    → [(kind, first bar)]
    """
    n = len(S)
    m = n - size + 1
    if m < 1:
        return []
    like = np.array([[np.mean([S[i + k, j + k] for k in range(size)]) for j in range(m)] for i in range(m)])
    others = [int(sum(like[i, j] >= near for j in range(m) if abs(i - j) >= size)) for i in range(m)]
    cost = np.zeros(n + 1)
    took = np.zeros(n + 1, int)
    for i in range(n - 1, -1, -1):
        cost[i], took[i] = (0.02 if silent[i] else 0.45) + cost[i + 1], 1
        if i < m:
            c = (0.35 - 0.01 * min(others[i], 5) if others[i] else 1.0) + cost[i + size]
            if c <= cost[i]:
                cost[i], took[i] = c, size
    out, seen, i = [], [], 0
    while i < n:
        if took[i] == size:
            k = max(range(len(seen)), key=lambda x: like[seen[x], i], default=None)
            if k is None or like[seen[k], i] < near:
                k = len(seen)
                seen.append(i)
            out.append((k, i))
        i += int(took[i])
    return out


def grouped(units, most=4):
    """
    Phrases that come back in the same order become one longer part (up to four phrases, 16 bars), as long as that makes the song shorter to
    write down: a line for each section, half a line for each phrase shown. `units`: [((kinds), first bar, bars)].
    """
    def length(u):
        kinds = dict.fromkeys(x[0] for x in u)
        rows = sum(i == 0 or u[i - 1][0] != x[0] or u[i - 1][1] + u[i - 1][2] != x[1] for i, x in enumerate(u))
        return rows + 0.5 * sum(len(k) for k in kinds)

    def joined(u, of):
        out, i, n = [], 0, len(of)
        while i < len(u):
            part = u[i:i + n]
            if tuple(x[0] for x in part) == of and all(p[1] + p[2] == q[1] for p, q in zip(part, part[1:])):
                out.append((sum(of, ()), part[0][1], sum(x[2] for x in part)))
                i += n
            else:
                out.append(u[i])
                i += 1
        return out

    while True:
        best, now = None, length(units)
        for n in range(2, most + 1):
            for of in dict.fromkeys(tuple(x[0] for x in units[i:i + n]) for i in range(len(units) - n + 1)):
                if any(x == y for x, y in zip(of, of[1:])) or sum(len(k) for k in of) > most:  # (a part twice over is said better as twice)
                    continue
                new = joined(units, of)
                if len(units) - len(new) >= 2 * (n - 1) and length(new) < now - 1e-9 and (best is None or length(new) < best[0] - 1e-9):
                    best = (length(new), new)
        if best is None:
            return units
        units = best[1]


def sections(fill, size=4):
    """
    `fill`: for each bar {(root, family): share of it}, None for no chord. The parts of the song that come back: phrases of four bars, those
    that go together made one part, the same part again at once one section so many times round. Bars left over go with the part before
    them (at the start: after).
    → [{'kind': 'A', 'from': bar, 'to': bar after the last, 'bar': where its first round begins, 'size': bars a round, 'times': 4}]
    """
    n = len(fill)
    if not n:
        return []
    S = np.array([[same(a, b) for b in fill] for a in fill])
    units = grouped([((k,), i, size) for k, i in phrases(S, [f.get(None, 0) > 0.5 for f in fill], size)])
    if not units:
        return [{'kind': 'A', 'from': 0, 'to': n, 'bar': 0, 'size': n, 'times': 1}]
    out, letters = [], {}
    for kinds, at, bars in units:
        if out and out[-1]['k'] == kinds and out[-1]['bar'] + out[-1]['size'] * out[-1]['times'] == at:
            out[-1]['times'] += 1
        else:
            letters.setdefault(kinds, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[min(len(letters), 25)])
            out.append({'k': kinds, 'kind': letters[kinds], 'from': at, 'to': 0, 'bar': at, 'size': bars, 'times': 1})
    out[0]['from'] = 0
    for a, b in zip(out, out[1:] + [{'from': n}]):
        a['to'] = b['from']
    for s in out:
        del s['k']
    return out


def shown(found, names):
    """Each kind of section once: its bars' chords, in each bar what is said there most often. `names`: every bar's chords."""
    out = {}
    for s in found:
        of = out.setdefault(s['kind'], [[] for _ in range(s['size'])])
        for t in range(s['times']):
            for k in range(s['size']):
                b = s['bar'] + t * s['size'] + k
                if b < len(names):
                    of[k].append(tuple(names[b]))
    return {k: [list(max(dict.fromkeys(v), key=v.count)) if v else [] for v in of] for k, of in out.items()}
