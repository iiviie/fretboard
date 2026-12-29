"""
Which weights? On open songs only: the share of time with root and major/minor right (score.py's ~root+mm), a set at a time.

    python tune.py E HEARD WHAT...      WHAT: ears | sweep | out NAME

Nothing here is read by the listener itself; it holds what was tried.
"""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import decide as D  # noqa: E402
import score as R  # noqa: E402

NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
INT = {D.MAJ: (0, 4, 7), D.MIN: (0, 3, 7), D.SUS: (0, 5, 7), D.DIM: (0, 3, 6)}


def chord(c):
    return None if c >= 48 else (c % 12, INT[c // 12 * 12], c % 12)


def load(E, heard):
    truths = R.load(E, 'open')
    out = {n: dict(np.load(f'{heard}/{n}.npz')) for n in truths if os.path.exists(f'{heard}/{n}.npz')}
    beats = os.environ.get('BEATS')  # a folder of beat logits; without it librosa's beats
    if beats:
        from pulse import pulse
        for n, d in out.items():
            if os.path.exists(f'{beats}/{n}.npy'):
                d['pulse'] = pulse(np.load(f'{beats}/{n}.npy'), float(d['seconds']))
    return truths, out


def known(t):
    """(from, to, chord) where a time is known; None for the songs whose sheet has no good times."""
    if t['set'] != 'real':
        return [(c['t'], c['end'], R.told(c)) for c in t['chords']]
    return R.sheet_on_recording(t) if t['sheetGoes'] and t['timesGood'] else None


def said(path, edges):
    out = []
    for i, c in enumerate(path):
        if out and out[-1][2] == chord(c):
            out[-1] = (out[-1][0], edges[i + 1], out[-1][2])
        else:
            out.append((edges[i], edges[i + 1], chord(c)))
    return out


def means(truths, rows, m='~root+mm'):
    """Mean over songs of a set (a GuitarSet piece's six players together), in points."""
    out = {}
    for s in ('made', 'guitarset', 'real'):
        g = {}
        for n, r in rows.items():
            if truths[n]['set'] == s and r:
                g.setdefault(truths[n]['group'], []).append(r[m])
        if g:
            out[s] = 100 * np.mean([np.mean(v) for v in g.values()])
    return out


def line(truths, rows):
    return '  '.join(f'{s} {means(truths, rows)[s]:5.1f} (root {means(truths, rows, "root")[s]:.0f} hit {means(truths, rows, "hit")[s]:.0f} extra {means(truths, rows, "extra")[s]:.0f})' for s in means(truths, rows))


def simple(d, w, cost):
    edges, _ = D.grid(d['beats'], float(d['seconds']))
    E = D.per_beat(D.join(d, w), edges)
    long = np.diff(edges) / np.median(np.diff(edges))
    p, _ = D.path(E, np.zeros(49), np.full(len(E), cost), long)
    return said(p, edges)


def ears(truths, heard):
    """Each ear alone, at the cost that suits it best."""
    names = [f'{m}_{v}_{k}' for m in ('btc', 'two') for v in 'wh' for k in ('0', 'n', 'flat')] + [f'lvc_{v}_{k}' for v in 'wh' for k in '0n'] + ['chroma_w', 'chroma_h']
    for e in names + ['ALL']:
        best = None
        for cost in (0.7, 1.5, 3):
            w = {e: 1.0} if e != 'ALL' else {f'{m}_{v}_n': 1.0 for m in ('btc', 'two') for v in 'wh'} | {'lvc_w_0': 2.0, 'lvc_h_0': 2.0}
            rows = {n: R.by_time(known(truths[n]), simple(d, w, cost)) for n, d in heard.items() if known(truths[n])}
            v = means(truths, rows)
            if best is None or sum(v.values()) > best[0]:
                best = (sum(v.values()), cost, line(truths, rows))
        print(f'{e:11s} cost {best[1]}: {best[2]}', flush=True)


def full(truths, heard, P):
    """The whole listener with settings P: a row a song, `lay` and the key with it."""
    rows = {}
    for n, d in heard.items():
        t = truths[n]
        r = D.listen(d, P)
        parts = said(r['path'], r['edges'])
        row = dict(R.by_time(known(t), parts)) if known(t) else {}
        if t['set'] == 'real':
            row['lay'] = R.lay([R.order_of(t)], R.runs(parts), t['duration'], 3)[0][t['shift']][0] if t['sheetGoes'] else None
        if t.get('key'):
            row.update(R.key_right(t['key'], (r['key'] % 12, r['key'] >= 12)))
        rows[n] = row
    return rows


def brief(truths, rows):
    out = []
    for s in ('made', 'guitarset', 'real'):
        g = {m: {} for m in ('~root+mm', 'root+mm', 'hit', 'close', 'extra', 'key', 'key~', 'lay')}
        for n, r in rows.items():
            if truths[n]['set'] == s:
                for m in g:
                    if r.get(m) is not None:
                        g[m].setdefault(truths[n]['group'], []).append(r[m])
        v = {m: 100 * np.mean([np.mean(x) for x in y.values()]) if y else None for m, y in g.items()}
        out.append(f"{s} {v['~root+mm']:.1f} (strict {v['root+mm']:.0f} hit {v['hit']:.0f} close {v['close']:.0f} extra {v['extra']:.0f} key {v['key']:.0f}/{v['key~']:.0f}" + (f" lay {v['lay']:.1f})" if v['lay'] else ')'))
    return '  '.join(out)


def change(P, **new):
    P = {**P, 'weights': dict(P['weights'])}
    if 'span' in new:
        new['span'] = int(new['span'])
    for k, v in new.items():
        if k in P:
            P[k] = v
        else:
            P['weights'][k] = v
    return P


def tries(truths, heard, *say):
    """tries 'none=1,key=1' 'bass=3' …: each beside the settings as they are."""
    print('as it is'.ljust(28), brief(truths, full(truths, heard, D.PARAMS)), flush=True)
    for s in say:
        new = {k: float(v) for k, v in (x.split('=') for x in s.split(','))}
        print(s.ljust(28), brief(truths, full(truths, heard, change(D.PARAMS, **new))), flush=True)


def names(truths, heard, *say):
    """What is added to a triad: of the time it is said, how often it is so; of the time it is so, how often said. Only where the root is right."""
    from tidy import spell, SHARPS
    kinds = {'b7': lambda r, iv, b: 10 in iv, 'maj7': lambda r, iv, b: 11 in iv, '9 or 6': lambda r, iv, b: len(iv) > 3 and not {10, 11} & set(iv), 'sus': lambda r, iv, b: R.C.third(iv) == '' and len(iv) > 2,
             'slash': lambda r, iv, b: b != r, 'dim': lambda r, iv, b: 6 in iv and 3 in iv}
    for s in ('', *say):
        P = change(D.PARAMS)
        for k, v in (x.split('=') for x in s.split(',') if x):
            P['marks'] = {**P['marks'], k: float(v)}
        for part in ('made', 'guitarset', 'real'):
            n = {k: np.zeros(3) for k in kinds}
            for name, d in heard.items():
                t = truths[name]
                if t['set'] != part or not known(t):
                    continue
                w = D.words(d, D.listen(d, P), P)
                mine = [(o['t'], o['end'], R.freeze(R.C.parse(spell(o['chord'], SHARPS)))) for o in w]
                i = j = 0
                k = [(c['t'], c['end'], R.told(c)) for c in t['played']] if 'played' in t else known(t)  # GuitarSet: what the player's notes make, not what was asked
                for x in np.arange(k[0][0], k[-1][1], 0.1):
                    while i < len(k) - 1 and k[i][1] <= x: i += 1
                    while j < len(mine) - 1 and mine[j][1] <= x: j += 1
                    a, b = k[i][2], mine[j][2]
                    if a is None or b is None or a[0] != b[0]:
                        continue
                    for m, f in kinds.items():
                        u, v = f(*a), f(*b)
                        n[m] += (u and v, v, u)
            print((s or 'as it is').ljust(18), part.ljust(10), '  '.join(f'{m}: right {100 * a / max(b, 1):.0f}% of {b / 600:.1f} min said, found {100 * a / max(c, 1):.0f}% of {c / 600:.1f}' for m, (a, b, c) in n.items()), flush=True)


def turns(truths, heard):
    """
    A song left out in turn (a GuitarSet piece with all its players): the settings are chosen on the others, and it is scored with those. What
    is chosen is what gives the best mean of the three sets; the real songs count by the mean of time and order.
    """
    import itertools
    grid = [dict(zip(('own', 'chroma_h', 'push', 'cost'), v)) for v in itertools.product((1, 2), (0.1, 1), (0.4, 0.8), (1, 1.5, 2.2))]
    rows = [full(truths, heard, change(D.PARAMS, **g)) for g in grid]
    group = lambda n: (truths[n]['set'], truths[n]['group'])
    value = lambda r: np.mean([r[m] for m in ('~root+mm', 'lay') if r.get(m) is not None]) if any(r.get(m) is not None for m in ('~root+mm', 'lay')) else None
    groups = sorted({group(n) for n in heard})
    V = np.full((len(grid), len(groups)), np.nan)
    for a, r in enumerate(rows):
        for b, g in enumerate(groups):
            v = [value(r[n]) for n in r if group(n) == g and value(r[n]) is not None]
            V[a, b] = np.mean(v) if v else np.nan
    sets = np.array([g[0] for g in groups])
    out, chosen = {}, {}
    for b, g in enumerate(groups):
        left = np.arange(len(groups)) != b
        best = int(np.argmax([np.mean([np.nanmean(v[left & (sets == s)]) for s in ('made', 'guitarset', 'real')]) for v in V]))
        chosen[best] = chosen.get(best, 0) + 1
        out.update({n: rows[best][n] for n in heard if group(n) == g})
    print('left out in turn'.ljust(28), brief(truths, out))
    print('chosen:', [(grid[k], n) for k, n in sorted(chosen.items(), key=lambda x: -x[1])])
    print('as they are now'.ljust(28), brief(truths, full(truths, heard, D.PARAMS)))


def sure(truths, heard):
    """How often a stretch said with so much sureness is right: the two numbers of decide.SURE, fitted on made-up songs and GuitarSet; the real songs only looked at."""
    got = {}
    for n, d in heard.items():
        t, k = truths[n], known(truths[n])
        if not k:
            continue
        r = D.listen(d)
        prob = np.exp(r['E'] - r['E'].max(1, keepdims=True))
        prob /= prob.sum(1, keepdims=True)
        for i, j, c in D.stretches(r['path']):
            if c >= 48:
                continue
            a, b, ok, all_ = r['edges'][i], r['edges'][j], 0.0, 0.0
            for x, y, z in k:
                over = min(b, y) - max(a, x)
                if over > 0:
                    all_ += over
                    ok += over * R.match(z, chord(c))[3]
            if all_ > 0:
                raw = float(prob[i:j, c].mean())
                got.setdefault(t['set'], []).append((np.log((raw + 1e-3) / (1 - raw + 1e-3)), ok / all_, all_, t['group']))
    from scipy.optimize import minimize
    fit = [np.array([g[:3] for g in got[s]]) for s in ('made', 'guitarset')]
    def loss(v):
        out = 0
        for x, y, w in (f.T for f in fit):
            p = 1 / (1 + np.exp(-(v[0] + v[1] * x)))
            out -= (w / w.sum() * (y * np.log(p + 1e-9) + (1 - y) * np.log(1 - p + 1e-9))).sum()
        return out
    v = minimize(loss, [0.0, 0.5], method='Nelder-Mead').x
    print('SURE =', tuple(np.round(v, 2)))
    for s, g in got.items():
        x, y, w = np.array([q[:3] for q in g]).T
        p = 1 / (1 + np.exp(-(v[0] + v[1] * x)))
        cut = [0, 0.5, 0.7, 0.8, 0.9, 1.01]
        print(s.ljust(10), '  '.join(f'said {a:.1f}-{min(b, 1):.1f}: {100 * (y * w)[m].sum() / w[m].sum():.0f}% right ({100 * w[m].sum() / w.sum():.0f}% of the time)' for a, b in zip(cut, cut[1:]) for m in [(p >= a) & (p < b)] if m.any()))


if __name__ == '__main__':
    truths, heard = load(*sys.argv[1:3])
    print(len(heard), 'of', len(truths), 'heard')
    {'ears': ears, 'tries': tries, 'names': names, 'sure': sure, 'turns': turns}[sys.argv[3]](truths, heard, *sys.argv[4:])
