"""
What score.py doesn't say: the show-or-not rule against the truth, how sure, names, thirds over power chords, the listeners side by side.

    python weigh.py FOLDER open|sealed WAY=OUTPUTS ... [--songs]       WAY: a, b, b-chordmini

On the sealed songs only after score.py has been told its marks (it is noted in sealed/opened.log).
"""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import chords as C  # noqa: E402
import score as R  # noqa: E402
import show  # noqa: E402

SCALE = {False: {0, 2, 4, 5, 7, 9, 11}, True: {0, 2, 3, 5, 7, 8, 10, 11}}


def truth_of(t):
    return R.sheet_on_recording(t) if t['set'] == 'real' else [(c['t'], c['end'], R.told(c)) for c in t['chords']]


def both(one, two):
    """[(seconds, chord, chord, start)] of everything two tracks tell."""
    edge = np.unique([x for a, b, *_ in one + two for x in (a, b)])
    i = j = 0
    out = []
    for a, b in zip(edge, edge[1:]):
        while i < len(one) and one[i][1] <= a + 1e-9: i += 1
        while j < len(two) and two[j][1] <= a + 1e-9: j += 1
        if i < len(one) and j < len(two) and one[i][0] <= a + 1e-9 and two[j][0] <= a + 1e-9:
            out.append((b - a, one[i], two[j]))
    return out


def same(p, q):
    return R.match(p, q)[3] or R.match(q, p)[3]


def main():
    folder, side = sys.argv[1:3]
    ways = dict(x.split('=') for x in sys.argv[3:] if '=' in x)
    if side == 'sealed' and not os.path.exists(f'{folder}/sealed/opened.log'):
        sys.exit('score.py --sealed --marks first')
    T = R.load(folder, side)
    rows = {k: R.score(T, lambda t: R.output(f'{o}/{t["id"]}.json')) for k, o in ways.items()}
    raw = {k: {n: json.load(open(f'{o}/{n}.json')) for n in T} for k, o in ways.items()}
    val = lambda k, n: (rows[k][n]['time'] if T[n]['set'] == 'real' else rows[k][n])['~root+mm']
    dice = np.random.default_rng(1)

    def drawn(x):
        lo, hi = np.percentile(x[dice.integers(0, len(x), (4000, len(x)))].mean(1), [2.5, 97.5])
        return f'{100 * x.mean():+.1f} ({100 * lo:+.1f} to {100 * hi:+.1f})'

    for k in ways:
        print(f'\n{k}')
        hid = {n: show.why_not(raw[k][n], k) for n in T}
        for s in ('made', 'guitarset', 'real'):
            of = [n for n in T if T[n]['set'] == s and (s != 'real' or T[n]['sheetGoes'])]
            yes = [n for n in of if not hid[n]]
            v, w = np.array([val(k, n) for n in yes]), np.array([val(k, n) for n in of if hid[n]])
            if len(v):
                print(f'  {s}: shown {len(yes)} of {len(of)}, right {100 * v.mean():.0f} on the mean, least {100 * v.min():.0f}, under 60: {(v < .6).sum()}, under 70: {(v < .7).sum()}' + (f'; hidden: right {100 * w.mean():.0f}, of them {(w >= .8).sum()} right 80 and more' if len(w) else ''))
        # How sure.
        for s in ('made', 'guitarset', 'real'):
            got = []
            for n, t in T.items():
                if t['set'] != s or (s == 'real' and not (t['sheetGoes'] and t['timesGood'])): continue
                said = [(c['t'], c['end'], R.freeze(C.parse(c['chord'])), c['sure']) for c in raw[k][n]['chords']]
                got += [(d, q[3], R.match(p[2], q[2])[3]) for d, p, q in both(truth_of(t), said) if q[2] is not None]
            d, u, ok = np.array(got, float).T
            print(f'  how sure, {s}: ' + '  '.join(f'told {lo:.1f}–{hi:.1f} {100 * d[m].sum() / d.sum():.0f}% of the time, right {100 * (d * ok)[m].sum() / d[m].sum():.0f}' for lo, hi in ((0, .7), (.7, .8), (.8, .9), (.9, 1.01)) for m in [(u >= lo) & (u < hi)] if m.any()) + f'  mean told {100 * (d * u).sum() / d.sum():.0f}, right {100 * (d * ok).sum() / d.sum():.0f}')
        # Names: a 7th or a slash bass that is told, is it there?
        for s in ('made', 'guitarset'):
            x = {'7th': [0, 0, 0], 'slash': [0, 0, 0]}
            for n, t in T.items():
                if t['set'] != s: continue
                said = [(c['t'], c['end'], R.freeze(C.parse(c['chord']))) for c in raw[k][n]['chords']]
                # GuitarSet: the notes the player really played, not the plain chord he was asked for.
                heard = [(c['t'], c['end'], R.told(c)) for c in t['played']] if s == 'guitarset' else truth_of(t)
                for d, p, q in both(heard, said):
                    p, q = p[2], q[2]
                    if p is None or q is None: continue
                    sev = lambda c: {10, 11} & set(c[1])
                    x['7th'][0] += d * bool(sev(q)); x['7th'][1] += d * (bool(sev(q)) and p[0] == q[0] and sev(p) == sev(q)); x['7th'][2] += d * bool(sev(p))
                    x['slash'][0] += d * (q[2] != q[0]); x['slash'][1] += d * (q[2] != q[0] and p[2] == q[2]); x['slash'][2] += d * (p[2] != p[0])
            print(f'  names, {s}: ' + '; '.join(f'{w} told for {a:.0f} s, there in {100 * b / max(a, 1e-9):.0f}%; there are {c:.0f} s' for w, (a, b, c) in x.items()))
        # Thirds over power chords.
        tot = bad = 0
        for n, t in T.items():
            if t['set'] != 'made': continue
            for d, p, q in both(truth_of(t), [(c['t'], c['end'], R.freeze(C.parse(c['chord']))) for c in raw[k][n]['chords']]):
                p, q = p[2], q[2]
                if p and q and set(p[1]) == {0, 7} and p[0] == q[0] and C.third(q[1]):
                    tot += d
                    bad += d * ((q[0] + (4 if 4 in q[1] else 3) - t['key']['tonic']) % 12 not in SCALE[t['key']['minor']])
        print(f'  over power chords ({tot:.0f} s): third from outside the key {100 * bad / max(tot, 1e-9):.0f}%')
    # Side by side.
    names = list(ways)
    print()
    for i, k in enumerate(names):
        for m in names[i + 1:]:
            line, sets = [], []
            for s in ('made', 'guitarset', 'real'):
                g = {}
                for n, t in T.items():
                    if t['set'] == s and (s != 'real' or (t['sheetGoes'] and t['timesGood'])):
                        g.setdefault(t['group'], []).append(val(k, n) - val(m, n))
                x = np.array([np.mean(v) for v in g.values()])
                sets.append(x)
                line.append(f'{s} {drawn(x)}')
            all_ = np.mean([x[dice.integers(0, len(x), (4000, len(x)))].mean(1) for x in sets], 0)
            lo, hi = np.percentile(all_, [2.5, 97.5])
            print(f'{k} over {m}, points: ' + '; '.join(line) + f'; the three together {100 * np.mean([x.mean() for x in sets]):+.1f} ({100 * lo:+.1f} to {100 * hi:+.1f})')
    if '--songs' in sys.argv:
        print()
        for n, t in T.items():
            if t['set'] == 'guitarset': continue
            line = n[:36].ljust(37) + ('' if t['set'] == 'made' else ('' if t['sheetGoes'] else 'sheet? ') + ('' if t['timesGood'] else 'times? '))
            for k in ways:
                x = show.look(raw[k][n])
                line += f"| {k[:5]} {100 * val(k, n):3.0f}" + (f" order {100 * rows[k][n]['loose']['lay']:.0f} wrong {100 * rows[k][n]['loose']['wrongBest']:.0f}" if t['set'] == 'real' else '') + f" sure {x['sure']:.2f} {'HIDE' if show.why_not(raw[k][n], k) else 'show'} {raw[k][n]['key']} "
            if len(ways) > 1:
                p, q = [[(c['t'], c['end'], R.freeze(C.parse(c['chord']))) for c in raw[k][n]['chords']] for k in (names[0], names[1])]
                x = both(p, q)
                line += f"| {names[0]}={names[1]} {100 * sum(d for d, a, b in x if same(a[2], b[2])) / sum(d for d, *_ in x):.0f}"
            print(line)


if __name__ == '__main__':
    main()
