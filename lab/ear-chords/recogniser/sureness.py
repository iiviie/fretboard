"""
How likely is each chord told to be right, and how much of the song? The first from what is known of the chord: how clearly the reader says it, its root and its third
each for itself; whether the recognisers, who learnt apart from it, the second opinion and the plain twelve notes come to the same; what the bass plays; how long it
lasts. The second from how all that stands in the song: a chord heard well in a song that goes badly is worth less than it says, and the song's worst
stretches say more of it than its best.

The weights (sureness.npz) are taught by teach_sureness.py on songs whose chords are known exactly, never on a person's sheet, each song told by networks that
never met it. How far the networks are apart (`apart`) isn't among the numbers: it grows with how many of them listen, and fewer did where this was taught.
"""
import os

import numpy as np

import decide as D

HERE = os.path.dirname(os.path.abspath(__file__))
QUALS = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7', 'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4']  # the recognisers' own
MINOR = [i for i, q in enumerate(QUALS) if q[:3] == 'min' or 'dim' in q]
VOICES = ('btc_h_n', 'two_h_n', 'btc_w_n', 'two_w_n')


def odds(p):
    return np.log((p + 1e-3) / (1 - p + 1e-3))


def templates():
    """[73, 12]: what of the twelve notes each class sounds, less what it doesn't."""
    T = np.zeros((D.ROW, 12))
    for f, tones in D.TONES.items():
        for r in range(12):
            T[f + r, [(r + i) % 12 for i in tones]] = 1
    T -= T.mean(1, keepdims=True)
    return T / (np.linalg.norm(T, axis=1, keepdims=True) + 1e-9)


SHAPES = templates()


def known(d, said, r, words):
    """[one row of numbers a chord told] for `words` (decide.words) that have a chord; how long each lasts; the numbers' names."""
    e = r['edges']
    recog = np.mean([np.exp(D.per_beat(d[v].astype(float), e)) for v in VOICES if v in d], 0)
    recog /= recog.sum(1, keepdims=True)
    by_root, by_minor = recog[:, :168].reshape(-1, 12, 14).sum(2), recog[:, :168].reshape(-1, 12, 14)[:, :, MINOR].sum(2)
    ear = D.per_beat(d['ear_c'].astype(float), e)
    ear = np.exp(ear - ear.max(1, keepdims=True))
    ear = (ear / ear.sum(1, keepdims=True)).reshape(-1, 5, 12).sum(1)
    c = D.per_beat(d['chroma_h' if 'chroma_h' in d else 'chroma_w'].astype(float), e)
    c -= c.mean(1, keepdims=True)
    c /= np.linalg.norm(c, axis=1, keepdims=True) + 1e-6
    p, line = r['p'], d.get('line')
    raw = D.likely(D.per_beat(said['say'].astype(float), e))  # before the places that go alike were asked
    rows, long = [], []
    for o in words:
        if not o['chord']:
            continue
        i, j, root, kind = o['from'], o['to'], o['class'] % 12, o['class'] // 12 * 12
        w = r['long'][i:j] / r['long'][i:j].sum()
        of = lambda x: float(w @ x[i:j])
        roots = w @ p[i:j, :D.NONE].reshape(j - i, 6, 12).sum(1)
        x = {
            'told': odds(of(p[:, o['class']])), 'raw': odds(of(raw[:, o['class']])), 'least': odds(float(p[i:j, o['class']].min())), 'root': odds(float(roots[root])),
            'ahead': float(np.clip(np.log((roots[root] + 1e-3) / (np.delete(roots, root).max() + 1e-3)), -3, 6)),
            'recognisers': odds(of(by_root[:, root])), 'ear': odds(of(ear[:, root])), 'notes': of(c @ SHAPES[o['class']]),
            'third': 0.0 if kind not in (D.MIN, D.MAJ) else odds(of(by_minor[:, root] if kind == D.MIN else by_root[:, root] - by_minor[:, root]) / (of(by_root[:, root]) + 1e-3)),
            'bare': float(kind == D.BARE), 'odd': float(kind in (D.SUS, D.SUS2, D.DIM)), 'a third in it': float(np.log(w @ p[i:j, [D.MIN + root, D.MAJ + root]].max(1) + 1e-2)) if kind == D.BARE else 0.0,
            'seconds': float(np.log2(np.clip(o['end'] - o['t'], 0.2, 8))), 'beats': float(np.log2(np.clip(r['long'][i:j].sum(), 0.25, 16))),
            'usual': float(max(-5, D.KEYS[r['key']][o['class']] - D.KEYS[r['key']].max())), 'low': 0.5, 'rests': 1.0,
        }
        if line is not None:
            at = lambda t: int(round(t * 2 * D.FPS))
            n = line[at(o['t']):max(at(o['end']), at(o['t']) + 1), 0].astype(int)
            on = n[n > 0]
            x['rests'] = 1 - len(on) / max(1, len(n))
            if len(on):
                x['low'] = float((on % 12 == root).mean())
        rows.append(x)
        long.append(o['end'] - o['t'])
    names = list(rows[0]) if rows else []
    return np.array([[x[n] for n in names] for x in rows]).reshape(len(rows), len(names)), np.array(long), names


def moments(d, said, r):
    """
    What the song's moments say of it, apart from the chords told: how clear the reader's root is, and the recognisers'; whether chords were told to change where the reader
    hears a change, and how many it hears where none was told; how much of what sounds the chords account for.
    """
    e, way = r['edges'], r['path']
    w, at = r['long'] / r['long'].sum(), np.arange(len(way))
    raw, turn = D.likely(D.per_beat(said['say'].astype(float), e)), said['turn'].astype(float)
    recog = np.mean([np.exp(D.per_beat(d[v].astype(float), e)) for v in VOICES if v in d], 0)
    recog = np.concatenate([recog[:, :168].reshape(-1, 12, 14).sum(2), recog[:, 168:].sum(1, keepdims=True)], 1)
    roots = np.concatenate([raw[:, :D.NONE].reshape(-1, 6, 12).sum(1), raw[:, D.NONE:]], 1)
    blur = lambda q: float(w @ -(q * np.log(q + 1e-9)).sum(1))
    new = [int(t * D.FPS) for t in e[:-1][np.r_[False, way[1:] != way[:-1]]]]
    told = np.zeros(len(turn), bool)
    for i in new:
        told[max(0, i - 3):i + 4] = True
    c = D.per_beat(d['chroma_h' if 'chroma_h' in d else 'chroma_w'].astype(float), e)
    c /= c.sum(1, keepdims=True) + 1e-9
    root, bare = np.where(way < D.NONE, way % 12, 12), way < 12
    third = np.maximum(raw[at, np.where(bare, way, 0) + D.MIN], raw[at, np.where(bare, way, 0) + D.MAJ])
    return {
        'clear root': float(w @ roots[at, root]), 'blur': blur(roots), 'blur of recognisers': blur(recog / recog.sum(1, keepdims=True)),
        'change heard': float(np.mean([turn[max(0, i - 2):i + 3].max() for i in new if i - 2 < len(turn)])) if new else 0.0, 'change missed': float((turn * ~told).sum() / len(turn) * D.FPS),
        'accounted': float(w @ (c * (SHAPES > 0)[way]).sum(1)), 'third not told': float((w * bare) @ third), 'kinds': float(len(set(way.tolist()))),
        'comes back': float((r['S'].sum() - np.trace(r['S'])) / len(r['S'])),
    }


def whole(d, said, r, X, names, q, long):
    """One row of numbers for the song, from its chords' (`X`, how sure each is: `q`) and its moments."""
    w = long / long.sum()
    order = np.argsort(q)
    at = np.cumsum(w[order])
    worst = lambda s: float(q[order][min(len(q) - 1, int(np.searchsorted(at, s)))])
    mean = w @ X
    pick = ('told', 'raw', 'least', 'root', 'recognisers', 'ear', 'notes', 'third', 'bare', 'odd', 'usual', 'low', 'rests')
    x = {'mean': float(w @ q), 'odds': float(w @ odds(q)), 'worst 10': worst(.1), 'worst 25': worst(.25), 'half': worst(.5), 'poor': float(w @ (q < .6)),
         'quick': float(np.log2(len(long) / long.sum())), 'none': 1 - float(long.sum() / float(d['seconds'])), 'pulse': float(d['pulse']['sure']) if d.get('pulse') else 0.0, 'key': float(np.sort(r['fit'])[-1]),
         'bare and a third': float(w @ (X[:, names.index('bare')] * X[:, names.index('a third in it')]))}
    x.update({'of ' + n: float(mean[names.index(n)]) for n in pick})
    x.update(moments(d, said, r))
    return np.array(list(x.values())), list(x)


def weights():
    p = f'{HERE}/sureness.npz'
    return dict(np.load(p)) if os.path.exists(p) else None


def score(w, x, of):
    z = np.clip((x - w[of + 'mean']) / w[of + 'spread'], -4, 4)
    return 1 / (1 + np.exp(-(z @ w[of + 'by'] + w[of + 'at'])))


def of(d, said, r, words, w=None):
    """(0 to 1 for each of `words`, how much of the song's chords is right)"""
    w = w or weights()
    X, long, names = known(d, said, r, words)
    if not len(X):
        return [float(r['p'][o['from']:o['to'], D.NONE].mean()) for o in words], 0.0
    q = score(w, X, 'chord ')
    p = iter(q)
    return [float(next(p)) if o['chord'] else float(r['p'][o['from']:o['to'], D.NONE].mean()) for o in words], float(score(w, whole(d, said, r, X, names, q, long)[0], 'song '))


SOUNDS, ROOTS, RIGHT, SECONDS = 0.6, 2, 0.76, 10.0  # RIGHT was chosen by turns for the count of ear-exam's exam4; it isn't a share: read trust as an order


def show(words, sure, right):
    """
    May the song's chords be shown? (yes or no, {'sounds': the share of the time with a chord, 'sure': over that time, 'right': how much of it is thought to
    be right, 'why': what speaks against it}). Not where most of it has none (speech, drums, a voice alone), where all is one chord, where too much is thought to be
    wrong (a tune alone, a song that is too hard), or where there is hardly anything to go by.
    """
    chords = [(o['end'] - o['t'], p, o['chord'][0]) for o, p in zip(words, sure) if o['chord']]
    long, all_ = sum(c[0] for c in chords), sum(o['end'] - o['t'] for o in words)
    mean = sum(t * p for t, p, _ in chords) / long if chords else 0.0
    held = {root: sum(t for t, _, q in chords if q == root) for root in {c[2] for c in chords}}
    why = []
    if all_ < SECONDS:
        why.append('too short')
    if long < SOUNDS * all_:
        why.append('no chords in most of it')
    if sum(t >= 0.05 * long for t in held.values()) < ROOTS:
        why.append('too few different chords')
    if right < RIGHT:
        why.append('unsure on the whole')
    return not why, {'sounds': round(long / all_, 2) if all_ else 0.0, 'sure': round(mean, 2), 'right': round(right, 2), 'why': why}
