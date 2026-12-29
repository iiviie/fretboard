"""
Teach what a chord's name adds to its root and type (7, maj7, m7, add9, a missing third, ...), from the same data as teach.py: one line of numbers for each, over
what was heard all the while the chord lasted. Added to the ear's weights.

    python teach_names.py DATA-FOLDER EAR.npz [--leave GROUP,...] [--songs 1200]
"""
import argparse
import glob

import numpy as np
from sklearn.linear_model import LogisticRegression

import ear
from teach_songs import KINDS, NAMES

BASE = {'': 0, 'm': 1, '7': 0, 'maj7': 0, 'm7': 1, 'sus4': 4, 'sus2': 4, 'add9': 0, '6': 0, 'm6': 1, 'dim': 2, 'dim7': 2, 'm7b5': 2, 'aug': 3, '9': 0, 'm9': 1, '7sus4': 4, '5': 5}
#        name: (type it is told on, the names it is right for)
ASK = {'7': (0, ('7', '9')), 'maj7': (0, ('maj7',)), 'add9': (0, ('add9',)), 'm7': (1, ('m7', 'm9')), 'm7b5': (2, ('m7b5',)), 'dim7': (2, ('dim7',)), 'sus2': (4, ('sus2',)), '5': (5, ('5',))}


def lasting(x, y, song, w, most=24):
    """[(root, kind, what was heard over it)] of every chord held."""
    over = np.concatenate([ear.look(w, ear.shape_in(x[a:a + 4000], song[a:a + 4000]))[1] for a in range(0, len(x), 4000)])
    key = np.stack([song, *y.T], 1)
    cut = np.flatnonzero((np.diff(key, axis=0) != 0).any(1)) + 1
    out = []
    for a, b in zip([0, *cut], [*cut, len(x)]):
        root, kind, _ = y[a]
        if root >= 0:
            out.append((int(kind), ear.over_it(x[a:b], over[a:b, root], root), song[a]))
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('data'); ap.add_argument('ear'); ap.add_argument('--leave', default=''); ap.add_argument('--songs', type=int, default=1200)
    a = ap.parse_args()
    w = {k: v for k, v in np.load(a.ear).items() if not k.startswith('name')}
    left = set(filter(None, a.leave.split(',')))
    got, test = [], []
    files = [f for f in sorted(glob.glob(f'{a.data}/teach/*.npz')) if '.part' not in f]
    for f in files[::max(1, len(files) * 20 // a.songs)]:
        d = np.load(f)
        for k, v, s in lasting(d['x'].astype(np.float32), d['y'], d['song'], w):
            (test if s % 10 == 0 else got).append((k, v, 1.0))
    d = np.load(f'{a.data}/guitarset.npz')
    piece = np.unique(d['piece'], return_inverse=True)[1]
    away = np.isin(d['group'], list(left))
    for k, v, s in lasting(d['x'][~away].astype(np.float32), d['y'][~away], piece[~away], w):
        got.append((k, v, 3.0))
    d = np.load(f'{a.data}/techs.npz')
    n = np.cumsum(np.concatenate([[0], (np.diff(d['y'].astype(int), axis=0) != 0).any(1)]))
    for k, v, s in lasting(d['x'].astype(np.float32), d['y'], n, w):
        got.append((k, v, 1.0))
    kind, X, W = np.array([g[0] for g in got]), np.stack([g[1] for g in got]), np.array([g[2] for g in got])
    tk, tX = np.array([g[0] for g in test]), np.stack([g[1] for g in test])
    base = np.array([BASE[n] for n in NAMES])
    out = {}
    for name, (on, right) in ASK.items():
        among = (lambda b: b <= 1) if on == 5 else (lambda b: b == on)
        good = np.isin(np.arange(len(NAMES)), [NAMES.index(r) for r in right])
        k = among(base[kind]) | good[kind]
        m = LogisticRegression(C=.3, max_iter=2000).fit(X[k], good[kind[k]], W[k])
        out[f'name_{name}'] = np.concatenate([m.coef_[0], m.intercept_]).astype(np.float32)
        t = among(base[tk]) | good[tk]
        s = tX[t] @ m.coef_[0] + m.intercept_[0]
        g = good[tk[t]]
        line = [f'{th}: said {100 * (s > th).mean():.0f}% right {100 * g[s > th].mean():.0f}%' for th in (0, 1, 2, 3) if (s > th).any()]
        print(name.ljust(5), k.sum(), f'chords; made-up ones held out: there {100 * g.mean():.0f}%', ' | '.join(line), flush=True)
    np.savez(a.ear, **w, **out)
