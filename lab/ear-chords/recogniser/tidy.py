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


def spell(chord, flats):
    """(root, quality, bass) as words: "F#m7", "G/B"."""
    if chord is None:
        return 'N'
    names = FLATS if flats else SHARPS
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
            s = spell(((root - at) % 12, q, (bass - at) % 12), False)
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


# ---------------------------------------------------------------- bars

def bars(changes, accents, bass_moves):
    """
    Beats a bar and which beat is the first, from where chords change (most), where the bass moves and where it is loud. Each input: one
    number a beat. → {'beats': 4, 'first': 2, 'sure': 0..1}; `sure` is how far the best answer is ahead of the next.
    """
    n = len(changes)
    if n < 12:
        return None
    z = lambda x: (np.asarray(x, float) - np.mean(x)) / (np.std(x) + 1e-9)
    s = 1.0 * z(changes) + 0.5 * z(bass_moves) + 0.35 * z(accents)
    found = []
    for size, bonus in ((4, 0.04), (3, 0.0)):  # most songs go in four
        for first in range(size):
            on = s[first::size]
            found.append((on.mean() * np.sqrt(len(on) / n) + bonus, size, first))
    found.sort(reverse=True)
    top, size, first = found[0]
    return {'beats': size, 'first': first, 'sure': round(float(np.clip((top - found[1][0]) / (abs(top) + 1e-9), 0, 1)), 2)}


# ---------------------------------------------------------------- sections

def same(a, b):
    """Two bars' chords, (root, minor?) with how much of the bar each fills: the share that agrees."""
    return sum(min(a.get(k, 0), b.get(k, 0)) for k in a)


def sections(fill, phrase=4, near=0.8):
    """
    `fill`: for each bar {(root, family): share of it}. The song as phrases of four bars, each a kind (A, B, …) heard before or new;
    a phrase or two that go round make one section. The first bar of a phrase is the one that makes most phrases alike.
    → [{'kind': 'A', 'bar': 0, 'bars': 16, 'times': 4}], and for each kind the bar where it is first heard and its length.
    """
    n = len(fill)
    if n < 2 * phrase:
        return [{'kind': 'A', 'bar': 0, 'bars': n, 'times': 1}] if n else []
    S = np.array([[same(a, b) for b in fill] for a in fill])
    alike = lambda i, j, m: m > 0 and float(np.mean([S[i + k, j + k] for k in range(m)])) >= near
    best = None
    for start in range(phrase):
        at = ([0] if start else []) + list(range(start, n, phrase))
        ends = at[1:] + [n]
        kinds, of = [], []
        for a, b in zip(at, ends):
            m = b - a
            k = next((i for i, (x, y) in enumerate(kinds) if y - x >= m and m >= phrase and alike(x, a, m)), None)
            if k is None and m < phrase:  # a stray end: it goes with what it begins like
                k = next((i for i, (x, y) in enumerate(kinds) if y - x >= m and alike(x, a, m)), None)
            if k is None:
                k = len(kinds)
                kinds.append((a, b))
            of.append(k)
        cost = len(kinds) + 0.25 * sum(x != y for x, y in zip(of, of[1:])) + 0.1 * bool(start)
        if best is None or cost < best[0]:
            best = (cost, at, ends, of)
    _, at, ends, of = best
    # The same phrase again and again is one section, so many times round.
    out = []
    for a, b, k in zip(at, ends, of):
        if out and out[-1]['k'] == k:
            out[-1]['bars'] += b - a
            out[-1]['times'] += 1
        else:
            out.append({'k': k, 'bar': a, 'bars': b - a, 'times': 1})
    letters = {}
    for s in out:
        letters.setdefault(s['k'], 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[len(letters) % 26])
        s['kind'] = letters[s.pop('k')]
    return out
