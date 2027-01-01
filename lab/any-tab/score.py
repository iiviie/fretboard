"""
How right the listeners are, and whether they know it.     python score.py MIX HEARD      (after hear.py; prints tables)

Every sum is over passages of WINDOW seconds too: a passage is good when at least GOOD of its notes are right, string and fret included (F1 within 80 ms).
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/ear'))
import notes as N  # noqa: E402

WINDOW, GOOD = 4.0, .8


def listeners(z, string):
    o = {k[:-6]: (z[k].astype(float), z[k[:-6] + '_note'].astype(float)) for k in z if k.endswith('_onset')}
    near = lambda x: np.max([np.roll(x, d, 0) for d in (-2, -1, 0, 1, 2)], 0)
    T = min(len(x[0]) for x in o.values())
    both = lambda a, b, w: tuple(w * (o[a][i][:T] if i else o[a][i][:T]) + (1 - w) * (o[b][i][:T] if i else near(o[b][i][:T])) for i in (0, 1))
    return {'basic': (*o['basic'], .5, None), 'small': (*o['small'], .6, None), 'tab, no strings': (*o['tab'], .4, None), 'tab': (*o['tab'], .4, string),
            'tab+small': (*both('tab', 'small', .6), .4, string), 'tab+small+basic': (*[.8 * a + .2 * b for a, b in zip(both('tab', 'small', .6), (near(o['basic'][0][:T]), o['basic'][1][:T]))], .4, string)}


def part(notes, a):
    return [n for n in notes if a <= n['t'] < a + WINDOW]


def passages(name, est, ref, other, z):
    """one row a passage: what it is worth, and what the program can know of that"""
    out = []
    for a in np.arange(0, float(z['seconds']) - WINDOW / 2, WINDOW):
        e, r, o = part(est, a), part(ref, a) if ref is not None else None, part(other, a)
        if len(e) < 3 and (r is None or len(r) < 3):
            continue
        row = dict(name=name, a=a, n=len(e), agree=N.f1(len(N.match(o, e)), len(o), len(e)), conf=np.mean([n['conf'] for n in e] or [0]),
                   sure=np.mean([n.get('sure') or 0 for n in e] or [0]), low=np.mean([n['conf'] < .6 for n in e] or [1]),
                   rate=len(N.chords(e)) / WINDOW, many=len(e) / max(1, len(N.chords(e))))
        if r is not None:
            row |= dict(note=N.f1(len(N.match(r, e)), len(r), len(e)), tab=N.f1(len(N.match(r, e, tab=True)), len(r), len(e)), nref=len(r))
        out.append(row)
    return out


def read(f):
    with np.load(f) as z:
        return {k: z[k] for k in z.files}


def main(mix, heard):
    for kind in ('clean', 'split'):
        sums, good = {}, {}
        for f in sorted((heard / kind).glob('*.npz')):
            t = mix / f.stem / 'truth.json'
            if not t.exists():
                continue
            ref = [dict(t=a, off=b, string=s, midi=m) for a, b, s, m in json.loads(t.read_text())]
            group = 'gs ' + f.stem[-4:] if f.stem.startswith('gs') else 'eg clean' if f.stem.endswith(('Ftwin', 'JCjazz')) else 'eg driven'
            z = read(f)
            for who, (on, fr, bar, st) in listeners(z, z['tab_string'].astype(float)).items():
                est = N.place(N.heard(on, fr, bar), st)
                a = np.array([len(N.match(ref, est)), len(N.match(ref, est, tab=True)), len(ref), len(est)])
                for g in (group, 'all'):
                    sums[who, g] = sums.get((who, g), 0) + a
                    good.setdefault((who, g), []).extend(p['tab'] for p in passages(f.stem, est, ref, est, z))
        if not sums:
            continue
        groups = sorted({g for _, g in sums} - {'all'}) + ['all']
        print(f'\n{kind}: notes F1 / string and fret F1 / right string of right notes / share of passages good')
        print(f'{"":18}' + ''.join(f'{g:>26}' for g in groups))
        for who in dict.fromkeys(w for w, _ in sums):
            print(f'{who:18}' + ''.join('{:>26}'.format('{:.2f} {:.2f} {:.2f} {:3.0%}'.format(N.f1(a[0], a[2], a[3]), N.f1(a[1], a[2], a[3]), a[1] / max(a[0], 1), np.mean(np.array(good[who, g]) >= GOOD)))
                                        for g in groups for a in [sums[who, g]]))


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:3]))
