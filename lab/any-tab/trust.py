"""
Does the program know which passages it heard well?     python trust.py MIX HEARD OUT.json [REAL]

For a passage of 4 s of a split-out guitar, twelve things the program can know without the truth (SIGNS), weighed by a logistic sum: the chance that the
passage is good, which means a string-and-fret F1 of at least GOOD. The weights are learned from GuitarSet only (CC BY 4.0) and tried on EGDB, which the
listeners never heard either; GuitarSet itself is tried with each take left out in turn. Then the share of passages that clear each bar in real songs
(cm_*, and the folder REAL), where no truth is known. OUT.json: the weights, for make.py. (The band laid over GuitarSet here is for education only: before
anything ships they are to be learned again over an openly licensed one.)
"""
import json
import sys
from pathlib import Path

import numpy as np

import notes as N
from score import GOOD, WINDOW, read

SIGNS = ('the two listeners agree', 'starts are sure', 'strings are sure', 'share of unsure strings', 'share of unsure starts', 'half-heard starts a note',
         'notes at once', 'strikes, log', 'some string is clear', 'share of time none is', 'loudness, log', 'length of a note')


def near(x):
    return np.max([np.roll(x, d, 0) for d in (-2, -1, 0, 1, 2)], 0)


class Ears:
    """What is read off one recording's maps (hear.py): `notes`, as they would be shown, and the signs of any stretch of it"""

    def __init__(self, z, capo=0):
        f = lambda k: z[k].astype(float)
        self.on = .6 * f('tab_onset') + .4 * near(f('small_onset'))
        self.string = f('tab_string')
        self.notes = N.place(N.heard(self.on, .6 * f('tab_note') + .4 * f('small_note'), .4), self.string, capo)
        self.small, self.tab = N.heard(f('small_onset'), f('small_note'), .6), N.heard(f('tab_onset'), f('tab_note'), .4)
        self.loud, self.seconds = f('loud'), float(z['seconds'])
        self.peak = (self.on >= np.roll(self.on, 1, 0)) & (self.on >= np.roll(self.on, -1, 0)) & (self.on > .15) & (self.on < .5)

    def part(self, a, b):
        return [n for n in self.notes if a <= n['t'] < b]

    def signs(self, a, b):
        """None where hardly a note is heard"""
        cut = lambda ns: [n for n in ns if a <= n['t'] < b]
        e, s, t = cut(self.notes), cut(self.small), cut(self.tab)
        if len(e) < 3:
            return None
        i, j = int(a * N.FPS), int(b * N.FPS)
        sure, conf = np.array([n['sure'] for n in e]), np.array([n['conf'] for n in e])
        clear = self.string[i:j].max(-1)
        g = N.chords(e)
        return np.array([N.f1(len(N.match(s, t)), len(s), len(t)), conf.mean(), sure.mean(), (sure < .5).mean(), (conf < .6).mean(), self.peak[i:j].sum() / len(e),
                         len(e) / len(g), np.log(len(g) * WINDOW / (b - a)), clear.mean(), (clear < .7).mean(),
                         np.log(self.loud[int(a * 100):int(b * 100)].mean() / (np.percentile(self.loud, 95) + 1e-6) + .01), np.mean([n['off'] - n['t'] for n in e])])


def learn(X, y, ridge=1.):
    m, s = X.mean(0), X.std(0) + 1e-9
    A = np.c_[(X - m) / s, np.ones(len(X))]
    w, R = np.zeros(A.shape[1]), np.diag([ridge] * X.shape[1] + [0.])
    for _ in range(30):
        p = 1 / (1 + np.exp(-A @ w))
        w -= np.linalg.solve((A.T * (p * (1 - p))) @ A + R, A.T @ (p - y) + R @ w)
    return dict(mean=m.tolist(), spread=s.tolist(), weights=w.tolist())


def chance(k, X):
    X = np.atleast_2d(X)
    return 1 / (1 + np.exp(-np.c_[(X - np.array(k['mean'])) / np.array(k['spread']), np.ones(len(X))] @ np.array(k['weights'])))


def auc(x, y):
    a, b = np.asarray(x)[np.asarray(y, bool)], np.asarray(x)[~np.asarray(y, bool)]
    return float(np.mean((a[:, None] > b) + .5 * (a[:, None] == b))) if len(a) and len(b) else float('nan')


def rows(files, mix=None):
    for f in files:
        ears = Ears(read(f))
        ref = [dict(t=a, string=s, midi=m) for a, _, s, m in json.loads((mix / f.stem / 'truth.json').read_text())] if mix else None
        for a in np.arange(0, ears.seconds - WINDOW / 2, WINDOW):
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
