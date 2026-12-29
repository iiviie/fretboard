"""
Is the truth made from notes any good? Against somebody else's: AAM (CC BY 4.0, zenodo.org/records/5794629), 1000 songs written by a
program that says beat by beat which chord it was writing. Its notes in, our chords out, compared with its own. No sound is used.

    python check_notes.py AAM_FOLDER [HOW_MANY]
"""
import csv
import glob
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import chords as C  # noqa: E402
import notes as T  # noqa: E402
import smf  # noqa: E402

BASS = ('OrganBass', 'ElectricBass', 'DoubleBassArco', 'DoubleBassPizz', 'SynthBass')
HARM = ('Piano', 'BrightPiano', 'ElectricPiano', 'AcousticGuitar', 'ElectricGuitarClean', 'ElectricGuitarCrunch', 'Ukulele', 'Balalaika', 'Sitar')
WORD = {'maj': '', 'min': 'm', 'dim': 'dim', 'aug': 'aug', '7': '7', 'maj7': 'maj7', 'min7': 'm7'}


def main():
    folder, many = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 200
    ids = sorted({os.path.basename(f)[:4] for f in glob.glob(f'{folder}/*_beatinfo.arff')})[:many]
    tot = np.zeros(6)
    each, bare, wrong = [], {}, {}
    for n in ids:
        notes = []
        for f in glob.glob(f'{folder}/{n}_*.mid'):
            part = os.path.basename(f)[5:-4]
            role = 'bass' if part in BASS else 'harm' if part in HARM else None if part in ('Drums', 'Demo') else 'lead'
            if role:
                notes += [(a, b, m, role) for p in smf.read(f)['parts'] for a, b, m, _ in p['notes']]
        rows = [r for r in csv.reader((l for l in open(f'{folder}/{n}_beatinfo.arff') if l[:1].isdigit()), quotechar="'")]
        end = max(b for _, b, *_ in notes)
        at = [float(r[0]) for r in rows] + [end]
        told = []
        for a, b, r in zip(at, at[1:], rows):
            root, q = (r[3][:2], r[3][2:]) if r[3][1:2] in ('#', 'b') else (r[3][:1], r[3][1:])
            told.append((a, b, C.note(root), WORD[q]) if root in ('A', 'B', 'C', 'D', 'E', 'F', 'G') or len(root) == 2 else (a, b, None, ''))
        got = T.chords_of(sorted(notes), 0.0, end)
        has = lambda a, b: any(x < b and y > a for x, y, _, r in notes if r == 'harm')
        g, one = 0, np.zeros(2)
        for a, b, r, q in told:
            if r is None or not has(a, b):  # bass and drums only: AAM knows what it means, nobody can hear it
                continue
            iv = C.quality(q)
            while g and got[g]['t'] > a:
                g -= 1
            for c in got:
                d = min(b, c['end']) - max(a, c['t'])
                if d <= 0:
                    continue
                tot[0] += d
                if c['name'] in ('?', 'N'):
                    tot[1 if c['name'] == '?' else 2] += d
                    continue
                ok = c['root'] == r and C.third(c['intervals']) in ('', C.third(iv)) or not T.clash(T.index(r, iv), T.index(c['root'], c['intervals']))
                tot[3] += d
                tot[4] += d * ok
                tot[5] += d * (C.third(c['intervals']) == '')
                one += [d, d * ok]
                if not ok:
                    k = (q, c['name'][len(C.NAMES[c['root']]):], (c['root'] - r) % 12)
                    wrong[k] = wrong.get(k, 0) + d
        if one[0]:
            each.append(one[1] / one[0])
    print(f'{len(ids)} songs, {tot[0] / 60:.0f} minutes with something that plays chords')
    print(f'not settled by the notes, so not counted: {100 * tot[1] / tot[0]:.1f}%   called no chord: {100 * tot[2] / tot[0]:.1f}%')
    print(f'of the rest, the same chord as the one who wrote the notes: {100 * tot[4] / tot[3]:.1f}%   (no third heard in {100 * tot[5] / tot[3]:.1f}%)')
    print('the least of the songs', np.round(100 * np.sort(each)[:10]).astype(int).tolist())
    print('where they part (theirs, ours, how far up the root):', sorted(((round(v), k) for k, v in wrong.items()), reverse=True)[:10], 'seconds')



if __name__ == '__main__':
    main()
