"""
How near the rhythm of an arrangement (scripts/ear/tab.py, pattern) is to what was played. It folds the strikes heard in a part of the song onto one
bar: one may be missed or made up here and there; what comes back in most bars is the pattern.

    python rhythm.py MIX HEARD      measures it, for each listener of hear.py, on GuitarSet's chord takes (the beats are the data set's own): is a place struck that the guitarist strikes?
"""
import json
import os
import sys
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/ear'))
import notes as N
from tab import pattern, slots_of


def truth_beats(name):
    with zipfile.ZipFile(Path(os.environ['ANYTAB_DATA']) / 'guitarset/annotation.zip') as z:
        j = json.loads(z.read(next(n for n in z.namelist() if n.endswith(name[3:] + '.jams') and 'MACOSX' not in n)))
    a = next(a for a in j['annotations'] if a['namespace'] == 'beat_position')
    return [d['time'] for d in a['data']], [int(d['value']['position']) for d in a['data']], int(a['data'][0]['value']['num_beats'])


def main(mix, heard):
    rows = {}
    for kind in ('clean', 'split'):
        for f in sorted((heard / kind).glob('gs_*_comp.npz')):
            beats, pos, per = truth_beats(f.stem)
            first = pos.index(1)
            ref = [dict(t=a, midi=m) for a, _, _, m in json.loads((mix / f.stem / 'truth.json').read_text())]
            played = [g[0]['t'] for g in N.chords(ref)]
            z = np.load(f)
            for who, bar in (('basic', .6), ('tab', .4)):
                got = [g[0]['t'] for g in N.chords(N.heard(z[f'{who}_onset'].astype(float), z[f'{who}_note'].astype(float), bar))]
                p = pattern(got, beats, beats[first::per], per)
                grid = p[0] if p else 2
                bars = (len(beats) - first - 1) // per
                k, _ = slots_of(np.array([t for t in played if t >= beats[first] - .05]).clip(beats[first]), np.array(beats[first:]), grid)
                true = np.zeros(bars * per * grid, bool)
                true[[i for i in k if 0 <= i < len(true)]] = True
                true = true.reshape(bars, -1)
                n = per * grid
                base = {f'heard by {who}': np.isin(np.arange(n), p[1]) if p else np.arange(n) % grid == 0}
                if who == 'tab':
                    base |= {'every beat': np.arange(n) % grid == 0, 'every eighth': np.arange(n) % max(1, grid // 2) == 0,
                             'D DU UDU': np.isin(np.arange(n), [int(x * grid) for x in (0, 1, 1.5, 2.5, 3, 3.5)])}
                for w, b in base.items():
                    hit = (true & b).sum()
                    rows.setdefault((kind, w), []).append(2 * hit / (true.sum() + b.sum() * bars))
    for (kind, w), v in rows.items():
        print(f'{kind:6} {w:14} {np.mean(v):.2f}   {" ".join(f"{x:.2f}" for x in v)}')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:3]))
