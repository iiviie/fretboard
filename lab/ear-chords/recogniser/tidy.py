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


def capo(chords):
    """
    The app's capoSuggestions (src/lib/music.ts): of capo 0 to 7, the one that leaves most of the song's different chords in open
    shapes, the lowest of equals. `chords`: (root, quality, bass) as they sound.
    """
    seen = list(dict.fromkeys(c for c in chords if c is not None))
    best = None
    for at in range(8):
        shapes = []
        for root, q, bass in seen:
            s = spell(((root - at) % 12, q, (bass - at) % 12), SHARPS)
            for a, b in (('A#', 'Bb'), ('D#', 'Eb'), ('G#', 'Ab')):  # normalizeSymbol
                if s.startswith(a):
                    s = b + s[2:]
            shapes.append(s)
        easy = sum(s in OPEN_FRIENDLY for s in shapes) / max(1, len(shapes))
        if best is None or easy > best['easy'] + 1e-12:
            best = {'capo': at, 'easy': round(easy, 3), 'shapes': shapes}
    if best:
        best['shapes'] = dict(zip([None if c is None else c for c in seen], best['shapes']))
    return best


# ---------------------------------------------------------------- sections

def same(a, b):
    """Two bars' chords, (root, minor?) with how much of the bar each fills: the share that agrees."""
    return sum(min(a.get(k, 0), b.get(k, 0)) for k in a)


def pairs(of):
    """Two kinds that never come apart are one, twice as long: verse lines of eight bars. → [[kinds of each section]]"""
    units = [(k,) for k in of]
    while True:
        found = None
        for x, y in dict.fromkeys(zip(units, units[1:])):
            if x == y:
                continue
            n = sum(p == (x, y) for p in zip(units, units[1:]))
            if n >= 2 and units.count(x) == n and units.count(y) == n and len(x + y) <= 4:
                found = (x, y)
                break
        if not found:
            return units
        out, i = [], 0
        while i < len(units):
            if i + 1 < len(units) and (units[i], units[i + 1]) == found:
                out.append(units[i] + units[i + 1])
                i += 2
            else:
                out.append(units[i])
                i += 1
        units = out


def sections(fill, phrase=4, near=0.8):
    """
    `fill`: for each bar {(root, family): share of it}, None for no chord. The song as phrases of four bars, each of a kind heard before or
    new; kinds that always come together are one; the same kind again at once is one section, so many times round. The first bar of a
    phrase is the one that makes most phrases alike. A bar or three before the first phrase and after the last go with them.
    → [{'kind': 'A', 'from': bar, 'to': bar after the last, 'bar': where its first round begins, 'size': bars a round, 'times': 4}]
    """
    n = len(fill)
    if not n:
        return []
    S = np.array([[same(a, b) for b in fill] for a in fill])
    alike = lambda i, j: float(np.mean([S[i + k, j + k] for k in range(phrase)])) >= near
    best = None
    for start in range(min(phrase, n)):
        at = list(range(start, n - phrase + 1, phrase)) or [start]
        if len(at) == 1 and at[0] + phrase > n:
            return [{'kind': 'A', 'from': 0, 'to': n, 'bar': 0, 'size': n, 'times': 1}]
        kinds, of = [], []
        for a in at:
            k = next((i for i, x in enumerate(kinds) if alike(x, a)), None)
            if k is None:
                k = len(kinds)
                kinds.append(a)
            of.append(k)
        # A song with few kinds, that change seldom; a silent bar before the music is no part of a phrase.
        cost = len(kinds) / len(at) + 0.25 * sum(x != y for x, y in zip(of, of[1:])) / len(at) + 0.01 * start - 0.05 * all(set(f) <= {None} for f in fill[:start])
        if best is None or cost < best[0] - 1e-9:
            best = (cost, at, of)
    _, at, of = best
    out, i, letters = [], 0, {}
    for u in pairs(of):
        size = phrase * len(u)
        if out and out[-1]['u'] == u:
            out[-1]['times'] += 1
            out[-1]['to'] += size
        else:
            letters.setdefault(u, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[min(len(letters), 25)])
            out.append({'u': u, 'kind': letters[u], 'from': at[i], 'to': at[i] + size, 'bar': at[i], 'size': size, 'times': 1})
        i += len(u)
    out[0]['from'], out[-1]['to'] = 0, n
    for s in out:
        del s['u']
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
