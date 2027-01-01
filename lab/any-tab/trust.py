"""
Does the program know which passages it heard well?     python trust.py MIX HEARD OUT.json [REAL]

For a passage of 4 s of a split-out guitar, eleven things the program can know without the truth (Passages.SIGNS in scripts/ear/tab.py), weighed by a
logistic sum: the chance that the passage is good, which means a string-and-fret F1 of at least GOOD. The weights are learned from GuitarSet only
(CC BY 4.0) and tried on EGDB, which the listener never heard either; GuitarSet itself is tried with each take left out in turn. Then the share of passages
that clear each bar in real songs (cm_*, and the folder REAL), where no truth is known. OUT.json: the weights, for scripts/ear/tab.py --trust. (The band laid
over GuitarSet here is for education only: before anything ships they are to be learned again over an openly licensed one.)
"""
import json
import sys
from pathlib import Path

import numpy as np

from score import GOOD, WINDOW, read  # (and the way to scripts/ear)
import notes as N
from tab import Passages, chance


def learn(X, y, ridge=1.):
    m, s = X.mean(0), X.std(0) + 1e-9
    A = np.c_[(X - m) / s, np.ones(len(X))]
    w, R = np.zeros(A.shape[1]), np.diag([ridge] * X.shape[1] + [0.])
    for _ in range(30):
        p = 1 / (1 + np.exp(-A @ w))
        w -= np.linalg.solve((A.T * (p * (1 - p))) @ A + R, A.T @ (p - y) + R @ w)
    return dict(mean=m.tolist(), spread=s.tolist(), weights=w.tolist())


def auc(x, y):
    a, b = np.asarray(x)[np.asarray(y, bool)], np.asarray(x)[~np.asarray(y, bool)]
    return float(np.mean((a[:, None] > b) + .5 * (a[:, None] == b))) if len(a) and len(b) else float('nan')


def rows(files, mix=None):
    for f in files:
        z = read(f)
        ears, seconds = Passages({**{k: z[f'tab_{k}'].astype(float) for k in ('onset', 'note', 'string')}, 'bar': .4}, z['loud'].astype(float)), float(z['seconds'])
        ref = [dict(t=a, string=s, midi=m) for a, _, s, m in json.loads((mix / f.stem / 'truth.json').read_text())] if mix else None
        for a in np.arange(0, seconds - WINDOW / 2, WINDOW):
            x = ears.signs(a, a + WINDOW)
            if x is not None:
                e, r = ears.part(a, a + WINDOW), [n for n in ref or [] if a <= n['t'] < a + WINDOW]
                yield f.stem, x, N.f1(len(N.match(r, e, tab=True)), len(r), len(e)), N.f1(len(N.match(r, e)), len(r), len(e))


def main(mix, heard, out, real=None):
    R = list(rows([f for f in sorted((heard / 'split').glob('*.npz')) if (mix / f.stem / 'truth.json').exists()], mix))
    name, X, tab, note = (np.array(x) for x in zip(*R))
    gs, y = np.array([n[:2] == 'gs' for n in name]), tab >= GOOD
    model = learn(X[gs], y[gs].astype(float))
    Path(out).write_text(json.dumps(model))
    P = chance(model, X)
    for n in set(name[gs]):
        q = name == n
        P[q] = chance(learn(X[gs & ~q], y[gs & ~q].astype(float)), X[q])
    bars = (.5, .6, .7, .8, .9)
    rng = np.random.default_rng(0)
    for label, m in (('EGDB, never seen', ~gs), ('GuitarSet, take left out', gs)):
        print(f'{label}: {m.sum()} passages, good {y[m].mean():.0%}, right notes {np.mean(note[m] >= GOOD):.0%}, AUC {auc(P[m], y[m]):.2f}')
        names = np.array(sorted(set(name[m])))
        for b in bars:
            k = m & (P >= b)
            draws = []
            for _ in range(1000):  # whole takes drawn again: passages of one take are alike
                i = np.concatenate([np.flatnonzero(k & (name == n)) for n in rng.choice(names, len(names))])
                draws += [y[i].mean()] if len(i) else []
            if k.any():
                print(f'   from {b}: shown {k.sum() / m.sum():4.0%}, good of those {y[k].mean():4.0%} [{np.percentile(draws, 2.5):.0%} to {np.percentile(draws, 97.5):.0%}], F1 string and fret {tab[k].mean():.2f}, notes {note[k].mean():.2f}')
    for label, files in (('Cambridge songs', sorted((heard / 'split').glob('cm_*.npz'))), ('real songs', sorted((real / 'split').glob('*.npz')) if real else [])):
        r = [(f.stem, [float(chance(model, x)[0]) for _, x, *_ in rows([f])], read(f)['seconds']) for f in files]
        every = np.array([p for _, q, _ in r for p in q])
        if len(every):
            whole = sum(float(s) // WINDOW for *_, s in r)  # silence counts as not shown
            print(f'\n{label}: {len(r)} songs; of all their passages shown from ' + ', '.join(f'{b}: {(every >= b).sum() / whole:.0%} ({sum(any(p >= b for p in q) for _, q, _ in r)} songs)' for b in bars))
            for n, q, _ in r:
                print(f'   {n[:40]:40} ' + ' '.join(f'{p:.1f}' for p in q))


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:5]))
