"""Chord names, read the way the app reads them (src/lib/music.ts), and Harte's ("Eb:min7/G", "Eb:min7/b3") too."""
import re

LETTER = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
NONE = {'', 'N', 'NC', 'N.C.', 'N.C', 'X', 'NONE', '-'}
HARTE = {
    'maj': [0, 4, 7], 'min': [0, 3, 7], 'dim': [0, 3, 6], 'aug': [0, 4, 8], '5': [0, 7], '1': [0],
    'maj7': [0, 4, 7, 11], 'min7': [0, 3, 7, 10], '7': [0, 4, 7, 10], 'dim7': [0, 3, 6, 9], 'hdim7': [0, 3, 6, 10], 'minmaj7': [0, 3, 7, 11],
    'maj6': [0, 4, 7, 9], '6': [0, 4, 7, 9], 'min6': [0, 3, 7, 9], '9': [0, 4, 7, 10, 2], 'maj9': [0, 4, 7, 11, 2], 'min9': [0, 3, 7, 10, 2],
    '11': [0, 4, 7, 10, 2, 5], 'min11': [0, 3, 7, 10, 2, 5], 'maj11': [0, 4, 7, 11, 2, 5], '13': [0, 4, 7, 10, 2, 5, 9], 'min13': [0, 3, 7, 10, 2, 5, 9], 'maj13': [0, 4, 7, 11, 2, 5, 9],
    'sus2': [0, 2, 7], 'sus4': [0, 5, 7], 'sus4(b7)': [0, 5, 7, 10], '7sus4': [0, 5, 7, 10],
}
DEGREE = {1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11, 9: 2, 10: 4, 11: 5, 13: 9}


def note(s):
    m = re.fullmatch(r'([A-G])([#b]*)', s)
    return None if not m else (LETTER[m[1]] + m[2].count('#') - m[2].count('b')) % 12


def degree(s):
    m = re.fullmatch(r'([#b]*)(\d+)', s)
    return None if not m or int(m[2]) not in DEGREE else (DEGREE[int(m[2])] + m[1].count('#') - m[1].count('b')) % 12


def quality(q):
    """Intervals of an app-style quality ("m7", "sus4", "add9"): src/lib/music.ts qualityIntervals."""
    rest = re.sub(r'[()]', '', q)
    third, fifth, add = 4, 7, []

    def take(p):
        nonlocal rest
        m = re.match(p, rest)
        if m:
            rest = rest[m.end():]
        return m

    if take(r'(maj|M|Δ)(?=7|9|11|13)'):
        n = int(take(r'(7|9|11|13)')[0])
        add += [11] + ([2] if n >= 9 else []) + ([5] if n >= 11 else []) + ([9] if n >= 13 else [])
    elif take(r'(m(?!aj)|min|-)'):
        third = 3
    elif take(r'(dim|°|o)(?!\w)') or take(r'dim'):
        third, fifth = 3, 6
        if take(r'7'):
            add.append(9)
    elif take(r'(aug|\+)'):
        fifth = 8
    elif take(r'5'):
        return [0, 7]
    elif take(r'(maj|M)$'):
        pass
    if third == 3 and take(r'(maj|M|Δ)7'):
        add.append(11)
    m = take(r'(13|11|9|7|6)')
    if m:
        n = int(m[0])
        if n == 6:
            add.append(9)
            if take(r'/?9'):
                add.append(2)
        else:
            if 11 not in add and not (third == 3 and fifth == 6 and 9 in add):
                add.append(10)
            add += ([2] if n >= 9 else []) + ([5] if n >= 11 else []) + ([9] if n >= 13 else [])
    for _ in range(10):
        if not rest:
            break
        if take(r'sus4|sus(?!2)'): third = 5
        elif take(r'sus2'): third = 2
        elif take(r'(add|/)?(9|2)'): add.append(2)
        elif take(r'(add)?11'): add.append(5)
        elif take(r'(add)?13'): add.append(9)
        elif take(r'b5|-5'): fifth = 6
        elif take(r'#5|\+5'): fifth = 8
        elif take(r'b9|-9'): add.append(1)
        elif take(r'#9'): add.append(3)
        elif take(r'#11'): add.append(6)
        elif take(r'b13'): add.append(8)
        elif take(r'm7b5|ø7?'): third, fifth = 3, 6; add.append(10)
        elif take(r'maj|M'): pass
        elif take(r'7'): add.append(10)
        else: return None
    return list(dict.fromkeys(x % 12 for x in [0, third, fifth, *add]))


def parse(name):
    """(root, intervals, bass) of a chord's name; None where no chord is named ("N", "N.C."). ValueError for what isn't one."""
    s = name.strip().replace('♯', '#').replace('♭', 'b')
    if s.upper() in NONE:
        return None
    if ':' in s:
        head, tail = s.split(':', 1)
        root = note(head)
        q, _, b = tail.partition('/')
        m = re.fullmatch(r'([^()]*)(?:\((.*)\))?', q)
        if root is None or not m or (m[1] and m[1] not in HARTE):
            raise ValueError(f'not a chord: {name!r}')
        iv = list(HARTE[m[1]]) if m[1] else [0]
        for x in filter(None, (m[2] or '').split(',')):
            d = degree(x.strip().lstrip('*'))
            if d is None:
                raise ValueError(f'not a chord: {name!r}')
            if x.strip().startswith('*'):
                iv = [i for i in iv if i != d]
            elif d not in iv:
                iv.append(d)
        bass = root
        if b:
            bass = note(b) if note(b) is not None else (root + degree(b)) % 12
        return root, iv, bass
    m = re.fullmatch(r'([A-G])(#|b)?([^/\s]*)(?:/([A-G])(#|b)?)?', s)
    iv = quality(m[3] or '') if m else None
    if iv is None:
        raise ValueError(f'not a chord: {name!r}')
    root = note(m[1] + (m[2] or ''))
    return root, iv, note(m[4] + (m[5] or '')) if m[4] else root


def third(intervals):
    """'M', 'm', or '' where the chord has neither third (sus, power chords)."""
    return 'M' if 4 in intervals else 'm' if 3 in intervals else ''


def key_of(name):
    """'Eb:major', 'F#:min', 'Ebm', 'Eb' as (tonic, minor)."""
    m = re.fullmatch(r'([A-G][#b]?)[:\s]*(.*)', name.strip())
    if not m:
        raise ValueError(f'not a key: {name!r}')
    return note(m[1]), m[2].lower().startswith('min') or m[2] == 'm'
