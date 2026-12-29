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


if __name__ == '__main__':
    truths, heard = load(*sys.argv[1:3])
    print(len(heard), 'of', len(truths), 'heard')
    {'ears': ears, 'tries': tries}[sys.argv[3]](truths, heard, *sys.argv[4:])
