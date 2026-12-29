"""
Chords in words, spelled for the key, and the capo that makes them easiest to play: the app's own rules (src/lib/music.ts: prefersFlats, transposeChord,
capoSuggestions; SongPage.tsx: a capo only when a quarter more of the chords become open shapes).
"""
import re

SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
FLAT_MAJOR = {5, 10, 3, 8, 1, 6}
OPEN_FRIENDLY = {'C', 'A', 'G', 'E', 'D', 'Am', 'Em', 'Dm', 'A7', 'E7', 'D7', 'G7', 'C7', 'B7', 'Am7', 'Em7', 'Dm7', 'Cmaj7', 'Fmaj7', 'Asus2', 'Asus4', 'Dsus2', 'Dsus4', 'Esus4', 'Cadd9'}
WORTH = 0.25


def flats(tonic, minor):
    return ((tonic + 3) % 12 if minor else tonic) in FLAT_MAJOR


def spell(pc, flat):
    return (FLATS if flat else SHARPS)[pc % 12]


SCALE = {False: (0, 2, 4, 5, 7, 9, 11), True: (0, 2, 3, 5, 7, 8, 10)}


def write(pc, tonic, minor, dim=False):
    """A chord's root the way it is read in this key: the key's own notes in its spelling, the lowered third, sixth and seventh as flats."""
    pc %= 12
    if flats(tonic, minor) or (pc - tonic) % 12 in SCALE[minor] or dim or (pc - tonic) % 12 in (4, 6, 9, 11):
        return spell(pc, flats(tonic, minor))
    return FLATS[pc]


def key_name(tonic, minor):
    return spell(tonic, flats(tonic, minor)) + ('m' if minor else '')


def pitch(note):
    return ({'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}[note[0]] + note.count('#') - note[1:].count('b')) % 12


def moved(name, semitones, flat):
    m = re.fullmatch(r'([A-G][#b]?)([^/]*)(?:/([A-G][#b]?))?', name)
    if not m or not semitones:
        return name
    return spell(pitch(m[1]) + semitones, flat) + m[2] + ('/' + spell(pitch(m[3]) + semitones, flat) if m[3] else '')


def usual(name):
    """The spelling the open shapes are listed under."""
    return re.sub(r'^G#', 'Ab', re.sub(r'^D#', 'Eb', re.sub(r'^A#', 'Bb', name)))


def capos(names):
    """[(capo, the shapes, share of them that are open)], easiest first, the lowest first among equals."""
    once = list(dict.fromkeys(names))
    out = []
    for capo in range(8):
        shapes = [usual(moved(n, -capo, False)) for n in once]
        out.append((capo, shapes, sum(s in OPEN_FRIENDLY for s in shapes) / max(1, len(shapes))))
    return sorted(out, key=lambda o: (-o[2], o[0]))


def best_capo(names):
    all_ = capos(names)
    none = next(o for o in all_ if o[0] == 0)
    return all_[0] if all_[0][2] - none[2] >= WORTH else none
