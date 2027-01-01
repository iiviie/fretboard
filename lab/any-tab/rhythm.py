"""
The rhythm of an arrangement: in which places of the bar the guitar is struck, read off the strikes heard in its part.

pattern() folds the strikes of a part of the song onto one bar. A strike may be missed or made up here and there; what comes back in most bars is the
pattern. It is fixed rules, no network, and the same in every bar of the part, which is what makes it an arrangement and not what was played.

    python rhythm.py MIX HEARD      measures it on GuitarSet's chord takes (the beats are the data set's own): is a place struck that the guitarist strikes?
"""
import json
import os
import sys
import zipfile
from pathlib import Path

import numpy as np

import notes as N

OFTEN, PLAIN = .5, 1.0


def slots_of(times, beats, grid):
    """Each time as its nearest slot (beat index * grid + place), and how far from it that is in slots."""
    b = np.interp(times, beats, np.arange(len(beats)), left=-1, right=-1)
    x = np.asarray(b) * grid
    return np.round(x).astype(int), np.abs(x - np.round(x))


def pattern(strikes, beats, first, per_bar, grids=(2, 4, 3)):
    """strikes: seconds. beats: seconds, `first` the index of the first bar's beat. → (grid, [share of bars struck, per slot], sure) or None when there is hardly a strike."""
    beats = np.asarray(beats)[first:]
    bars = (len(beats) - 1) // per_bar
    s = np.array([t for t in strikes if beats[0] - .05 <= t < beats[bars * per_bar] - .05]) if bars else np.array([])
    if bars < 1 or len(s) < PLAIN * bars:
        return None
    best = None
    for g in grids:
        k, off = slots_of(np.maximum(s, beats[0]), beats, g)
        # a finer grid is nearer to anything: it has to be so by more than that
        miss = off.mean() / g + {2: 0, 4: .012, 3: .03}[g]
        n = per_bar * g
        hit = np.zeros((bars, n))
        for i, o in zip(k, off):
            if 0 <= i < bars * n:
                hit[i // n, i % n] = 1
        if best is None or miss < best[0]:
            best = miss, g, hit
    _, g, hit = best
    share = hit.mean(0)
    agree = np.mean([np.mean(h == (share >= OFTEN)) for h in hit])
    return g, share, float(agree)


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
            with np.load(f) as z:
                got = [g[0]['t'] for g in N.chords(N.heard(z['tab_onset'].astype(float), z['tab_note'].astype(float)))]
            p = pattern(got, beats, first, per)
            grid = p[0] if p else 2
            bars = (len(beats) - first - 1) // per
            k, _ = slots_of(np.array([t for t in played if t >= beats[first] - .05]).clip(beats[first]), np.array(beats[first:]), grid)
            true = np.zeros(bars * per * grid, bool)
            true[[i for i in k if 0 <= i < len(true)]] = True
            true = true.reshape(bars, -1)
            n = per * grid
            base = {'heard pattern': (p[1] >= OFTEN) if p else np.arange(n) % grid == 0, 'every beat': np.arange(n) % grid == 0,
                    'every eighth': np.arange(n) % max(1, grid // 2) == 0,
                    'D DU UDU': np.isin(np.arange(n), [int(x * grid) for x in (0, 1, 1.5, 2.5, 3, 3.5)])}
            for w, b in base.items():
                hit = (true & b).sum()
                rows.setdefault((kind, w), []).append(2 * hit / (true.sum() + b.sum() * bars))
            rows.setdefault((kind, 'agree'), []).append(p[2] if p else 0)
    for (kind, w), v in rows.items():
        print(f'{kind:6} {w:14} {np.mean(v):.2f}   {" ".join(f"{x:.2f}" for x in v)}')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:3]))
