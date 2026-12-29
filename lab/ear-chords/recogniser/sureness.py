"""
How likely is each chord told to be right? From what the listener itself knows: how clearly the recognisers say it and whether they say the same, whether a
second, plainer way of listening (the notes' loudness and the bass's line, no network) comes to it, whether the bass plays its root, how long it lasts,
how plainly its third is heard; and how all that stands in the song as a whole: a song that is hard all through is less to be trusted anywhere.

The weights (sureness.npz) are taught by teach_sureness.py on songs whose chords are known exactly, never on a person's sheet.
"""
import os

import numpy as np

import decide as D

HERE = os.path.dirname(os.path.abspath(__file__))
VOICES = ('btc_h_n', 'two_h_n', 'btc_w_n', 'two_w_n')
WHOLE = ('raw', 'least', 'plain', 'second', 'second raw', 'clear', 'ahead')  # of these the song's mean counts too


def odds(p):
    return float(np.log((p + 1e-3) / (1 - p + 1e-3)))


def likely(E):
    p = np.exp(E - E.max(1, keepdims=True))
    return p / p.sum(1, keepdims=True)


def plain_way(d, r):
    """The song heard without the recognisers: chord templates on the twelve notes and the bass's line, one path. (class a beat)"""
    J = D.classes_of_chroma(d['chroma_h' if 'chroma_h' in d else 'chroma_w'].astype(float))
    if 'line' in d:
        J = J + D.fitted(D.classes_of_line(d['line'], len(J)), len(J))
    E = r['S'] @ D.per_beat(J, r['grid'])
    E[:, D.NONE] -= 2.0
    k = r['key']
    return D.path(E, 0.2 * (D.KEYS[k] - D.KEYS[k].max()), 1.5 * (1 + 0.4 * (1 - 2 * r['place'])), r['long'])[0]


def second_way(d, r):
    """The song as the second opinion (second.py) hears it, one path. (class a beat, how likely each class is a beat), or None."""
    if 'ear_c' not in d:
        return None, None
    J = D.per_beat(D.classes_of_ear(d['ear_c'].astype(float)), r['grid'])
    E = r['S'] @ J
    E[:, D.NONE] -= 2.0
    k = r['key']
    return D.path(E, 0.2 * (D.KEYS[k] - D.KEYS[k].max()), 1.5 * (1 + 0.4 * (1 - 2 * r['place'])), r['long'])[0], likely(E)


def share(p, root, family, power):
    """How much of a beat's likelihood is with a chord: over a power chord, major and minor alike."""
    return p[:, root] + p[:, 12 + root] if power else p[:, family + root]


def known(d, r, words):
    """
    [one row of numbers a chord told] for `words` (decide.words) that have a chord; how long each lasts; what the numbers are called. NaN: not known of a
    song that an older listener kept.
    """
    e = r['grid']
    voices = [likely(D.per_beat(D.classes_of_170(d[v].astype(float)), e)) for v in VOICES if v in d]
    joined, other = likely(r['E']), plain_way(d, r)
    second, by_second = second_way(d, r)
    line = d.get('line')
    at = lambda t: int(round(t * 2 * D.FPS))
    rows, long = [], []
    for o in words:
        if not o['chord']:
            continue
        i, j, root, power = o['from'], o['to'], o['chord'][0], o['chord'][1] == '5'
        family = o['class'] // 12 * 12
        v = [odds(share(p[i:j], root, family, power).mean()) for p in voices]
        there = lambda q: (q < 48) & (q % 12 == root)
        fits = lambda q: there(q) & (power | (q // 12 * 12 == family) | (q // 12 * 12 == D.SUS) | (family == D.SUS))
        whole = joined[i:j].mean(0)
        roots = whole[:48].reshape(4, 12).sum(0)
        third = o['third']
        told = 0 if power or family >= 24 else 1 if family == D.MIN else 2
        x = {
            'raw': odds(share(joined[i:j], root, family, power).mean()), 'least': min(v), 'mean': float(np.mean(v)), 'apart': float(np.std(v)),
            'ahead': float(np.clip(np.log((roots[root] + 1e-3) / (np.delete(roots, root).max() + 1e-3)), -3, 5)),
            'plain': float(fits(other[i:j]).mean()), 'root': float(there(other[i:j]).mean()),
            'second': np.nan if second is None else float(fits(second[i:j]).mean()), 'second root': np.nan if second is None else float(there(second[i:j]).mean()),
            'second raw': np.nan if second is None else odds(share(by_second[i:j], root, family, power).mean()),
            'clear': np.nan if 'wide' not in d else 0.0 if third is None else float(third.max()), 'against': 0.0 if third is None or not told else float(np.log((third[3 - told] + 1e-2) / (third[told] + 0.5 * third[0] + 1e-2))),
            'power': float(power), 'guess': float(o['guess']),
            'beats': float(np.log2(np.clip(r['long'][i:j].sum(), 0.5, 16))), 'seconds': float(np.log2(np.clip(o['end'] - o['t'], 0.25, 8))),
            'usual': float(max(-5, (D.KEYS[r['key']][[root, 12 + root]].max() if power else D.KEYS[r['key']][family + root]) - D.KEYS[r['key']].max())),
            'bass': 0.0, 'rests': 1.0, 'low': 0.5, 'tone': 0.5,
        }
        if line is not None:
            n = line[at(o['t']):max(at(o['end']), at(o['t']) + 1), 0].astype(int)
            on = n[n > 0]
            x['bass'], x['rests'] = 1.0, 1 - len(on) / max(1, len(n))
            if len(on):
                x['low'], x['tone'] = float((on % 12 == root).mean()), float(np.isin((on - root) % 12, D.TONES[family]).mean())
        rows.append(x)
        long.append(o['end'] - o['t'])
    if not rows:
        return np.zeros((0, 1)), np.zeros(0), []
    names = list(rows[0])
    X, long = np.array([[x[n] for n in names] for x in rows]), np.array(long)
    mean = (X * long[:, None]).sum(0) / long.sum()
    song = np.tile(mean[[names.index(n) for n in WHOLE]], (len(X), 1))
    return np.concatenate([X, song], 1), long, names + ['song ' + n for n in WHOLE]


def weights():
    p = f'{HERE}/sureness.npz'
    return dict(np.load(p)) if os.path.exists(p) else None


def of(d, r, words):
    """0 to 1 for each of `words`; where no chord is told, how clearly none is heard."""
    w = weights()
    x, _, _ = known(d, r, words)
    x = np.where(np.isnan(x), w['mean'], x) if len(x) else x
    p = iter(1 / (1 + np.exp(-(np.clip((x - w['mean']) / w['spread'], -4, 4) @ w['by'] + w['at'])))) if len(x) else iter(())
    return [float(next(p)) if o['chord'] else D.sure(o['raw']) for o in words]


SOUNDS, ROOTS, SURE = 0.6, 2, 0.75


def show(words, sure):
    """
    May the song's chords be shown? {'ok', 'why' (what speaks against it), 'sounds' (the share of the time with a chord), 'sure' (over that time)}
    Not where most of it has none (speech, drums, a voice alone), where all is one chord, or where they are unsure on the whole (a tune alone, a song that is
    too hard).
    """
    chords = [(o['end'] - o['t'], p, o['chord'][0]) for o, p in zip(words, sure) if o['chord']]
    long, whole = sum(c[0] for c in chords), sum(o['end'] - o['t'] for o in words)
    mean = sum(t * p for t, p, _ in chords) / long if chords else 0.0
    held = {root: sum(t for t, _, q in chords if q == root) for root in {c[2] for c in chords}}
    why = []
    if long < SOUNDS * whole:
        why.append('no chords in most of it')
    if sum(t >= 0.05 * long for t in held.values()) < ROOTS:
        why.append('too few different chords')
    if mean < SURE:
        why.append('unsure on the whole')
    return {'ok': not why, 'why': why, 'sounds': round(long / whole, 2) if whole else 0.0, 'sure': round(mean, 2)}
