"""
Which settings? The whole listener told anew over songs already heard, scored by score.py. Nothing here is read by the listener itself.

    python tune.py LIST.json [WEIGHTS] tries 'follow=0' 'cost=2,line=2' ...
    python tune.py LIST.json [WEIGHTS] turns      each song left out in turn: settings chosen on the others
    python tune.py LIST.json [WEIGHTS] sure       how often what is told with so much sureness is right

LIST.json as for teach.py, and with "key": [tonic, minor] where it is known. WEIGHTS: what `teach.py --left-out` wrote; without it songs are told by weights that may have met them.
"""
import itertools
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import decide as D  # noqa: E402
import listen as L  # noqa: E402
import score as R  # noqa: E402
import sureness as S  # noqa: E402
import teach  # noqa: E402
import thirds as Th  # noqa: E402

SCALE = ({0, 2, 4, 5, 7, 9, 11}, {0, 2, 3, 5, 7, 8, 10, 11})


def load(path, weights):
    songs = json.load(open(path))
    for s in songs.values():
        s['d'] = teach.heard(s)
        s['known'] = [(a, b, None if c is None else (c[0], tuple(c[1]), c[2])) for a, b, c in s.get('asked', s['truth'])]
    if weights:
        for s in songs.values():
            s['w'] = [dict(np.load(f'{weights}/{n}-{teach.fold(s["group"])}.npz')) for n in ('thirds', 'sureness')]
    return songs


def change(P, new):
    P = {**P, 'weights': dict(P['weights'])}
    for k, v in new.items():
        (P if k in P else P['weights'])[k] = int(v) if k == 'span' else v
    return P


def one(s, P=D.PARAMS):
    if 'w' in s:
        Th.weights, S.weights = lambda: s['w'][0], lambda: s['w'][1]
    o = L.tell(s['d'], P)
    parts = [(c['t'], c['end'], R.freeze(R.C.parse(c['chord']))) for c in o['chords']]
    row = dict(R.by_time(s['known'], parts))
    if s.get('key'):
        row.update(R.key_right({'tonic': s['key'][0], 'minor': bool(s['key'][1])}, R.C.key_of(o['key'])))
    bare = np.zeros(4)  # time with a power chord told by its root; of it told as one, with a third of the key, with another
    for a, b, c in parts:
        for x, y, t in s['known']:
            long = min(b, y) - max(a, x)
            if long > 0 and c and t and set(t[1]) == {0, 7} and c[0] == t[0]:
                third = {'M': 4, 'm': 3}.get(R.C.third(c[1]))
                key = s.get('key') or [0, 0]
                bare += long * np.array([1, len(c[1]) == 2, third is not None and (c[0] + third - key[0]) % 12 in SCALE[int(key[1])], third is not None and (c[0] + third - key[0]) % 12 not in SCALE[int(key[1])]])
    return {**row, 'set': s['set'], 'group': s['group'], 'bare': bare, 'told': o}


def brief(rows):
    out = []
    for s in sorted({r['set'] for r in rows}):
        g = {}
        for r in rows:
            for m in ('~root+mm', 'root+mm', 'hit', 'close', 'extra', 'key~'):
                if r['set'] == s and r.get(m) is not None:
                    g.setdefault(m, {}).setdefault(r['group'], []).append(r[m])
        v = {m: 100 * np.mean([np.mean(x) for x in y.values()]) for m, y in g.items()}
        b = sum(r['bare'] for r in rows if r['set'] == s)
        out.append(f"{s} {v['~root+mm']:.1f} (strict {v['root+mm']:.1f} hit {v['hit']:.0f} close {v['close']:.0f} extra {v['extra']:.0f}" + (f" key {v['key~']:.0f}" if 'key~' in v else '')
                   + (f"; {b[0]:.0f} s of power chords: {100 * b[1] / b[0]:.0f}% told so, {100 * b[3] / b[0]:.0f}% with a third outside the key" if b[0] else '') + ')')
    return ' | '.join(out)


def tries(songs, *say):
    for s in ('', *say):
        P = change(D.PARAMS, {k: float(v) for k, v in (x.split('=') for x in s.split(',') if x)})
        print((s or 'as it is').ljust(28), brief([one(x, P) for x in songs.values()]), flush=True)


def turns(songs):
    """The settings that make a song come out best are not known when it is new. Chosen on the other pieces, by the mean of the sets' `close`, `hit` and right time."""
    grid = [dict(zip(('follow', 'line', 'slow', 'cost'), v)) for v in itertools.product((0, 0.8), (0, 1), (0.65, 9), (1.5, 2.0))]
    rows = []
    for g in grid:
        rows.append([one(s, change(D.PARAMS, g)) for s in songs.values()])
        print(g, brief(rows[-1]), flush=True)
    value = lambda r: np.mean([r[m] for m in ('~root+mm', 'hit', 'close') if r.get(m) is not None])
    groups = np.array([f"{r['set']} {r['group']}" for r in rows[0]])
    sets, V = np.array([r['set'] for r in rows[0]]), np.array([[value(r) for r in q] for q in rows])
    out, chosen = [], {}
    for g in dict.fromkeys(groups):
        rest = groups != g
        best = int(np.argmax([np.mean([v[rest & (sets == s)].mean() for s in set(sets)]) for v in V]))
        chosen[best] = chosen.get(best, 0) + 1
        out += [rows[best][i] for i in np.where(~rest)[0]]
    print('left out in turn'.ljust(28), brief(out))
    print('chosen:', [(grid[k], n) for k, n in sorted(chosen.items(), key=lambda x: -x[1])])
    print('as they are now'.ljust(28), brief([one(s) for s in songs.values()]))


def sure(songs):
    got = {}
    for s in songs.values():
        for c in one(s)['told']['chords']:
            p = R.freeze(R.C.parse(c['chord']))
            if p is None:
                continue
            all_ = good = 0.0
            for x, y, t in s['known']:
                long = min(c['end'], y) - max(c['t'], x)
                if long > 0:
                    all_, good = all_ + long, good + long * R.match(t, p)[3]
            if all_:
                got.setdefault(s['set'], []).append((c['sure'], good / all_, all_))
    cut = [0, 0.5, 0.7, 0.8, 0.9, 1.01]
    for s, g in got.items():
        p, y, w = np.array(g).T
        print(s.ljust(10), ' '.join(f'told {a:.1f}-{min(b, 1):.1f}: {100 * (y * w)[m].sum() / w[m].sum():.0f}% right ({100 * w[m].sum() / w.sum():.0f}% of the time)' for a, b in zip(cut, cut[1:]) for m in [(p >= a) & (p < b)] if m.any()))


if __name__ == '__main__':
    a = sys.argv[2:]
    songs = load(sys.argv[1], a.pop(0) if os.path.isdir(a[0]) else None)
    print(len(songs), 'songs')
    {'tries': tries, 'turns': turns, 'sure': sure}[a[0]](songs, *a[1:])
