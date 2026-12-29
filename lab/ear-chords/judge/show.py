"""
May a song's chords, heard by a program, be shown? From the program's own answer alone: no sheet, no truth.

    python show.py WAY SONG.json ...       WAY: a or b

The numbers were set on the open songs and on odd.py's "try" recordings, before a sealed song was heard.
"""
import json
import sys

SOUNDS, SURE, UNSURE, MOST = 0.60, 0.80, 0.70, 0.30
ROOTS = {'a': 3, 'b': 2}  # way a tells a chord or two, firmly, of drums and noise
FLAT = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def root(name):
    return (FLAT[name[0]] + name[1:3].count('#') - (name[1:2] == 'b')) % 12


def look(d):
    c = [(x['end'] - x['t'], x['sure'], root(x['chord'])) for x in d['chords'] if x['chord'] != 'N']
    whole = sum(x['end'] - x['t'] for x in d['chords'])
    long = sum(t for t, *_ in c)
    if not long:
        return {'sounds': 0.0, 'sure': 0.0, 'unsure': 1.0, 'roots': 0}
    held = {}
    for t, _, r in c:
        held[r] = held.get(r, 0) + t
    return {'sounds': long / whole, 'sure': sum(t * s for t, s, _ in c) / long, 'unsure': sum(t for t, s, _ in c if s < UNSURE) / long, 'roots': sum(v >= .05 * long for v in held.values())}


def why_not(d, way):
    """[] where the chords may be shown, else the reasons."""
    x = look(d)
    out = []
    if x['sounds'] < SOUNDS:
        out.append('no chords in most of it')
    if x['roots'] < ROOTS[way[0]]:
        out.append('too few different chords')
    if x['sure'] < SURE:
        out.append('unsure on the whole')
    if x['unsure'] > MOST:
        out.append('unsure in too many places')
    return out


if __name__ == '__main__':
    for p in sys.argv[2:]:
        d = json.load(open(p))
        no = why_not(d, sys.argv[1])
        print(p.split('/')[-1][:-5].ljust(40), 'show' if not no else 'hide: ' + ', '.join(no), {k: round(v, 2) for k, v in look(d).items()})
