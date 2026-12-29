"""
Teaches what the listener learnt itself: whether a third sounds and which (thirds.npz), and how sure a chord is (sureness.npz).

    python teach.py SONGS.json OUT [--left-out]

SONGS.json: {"name": {"set": "made", "group": "a piece", "heard": [what listen.py --keep wrote, …], "truth": [[from, to, [root, [intervals], bass] or null], …],
             "asked": the same for the chords the player was given, where he played his own version of them: what sureness is measured against}}
Only songs whose chords are known exactly: made-up ones and people's own takes noted down while they were played. Never a sheet.
Every set counts the same however long it is. --left-out also writes six pairs of weights, OUT/thirds-K.npz and OUT/sureness-K.npz, each taught without
the pieces whose name's crc32 is K modulo 6: only with those is a song told by weights that never met it, and only that may be scored.
"""
import json
import os
import sys
import warnings
import zlib

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier

import decide as D
import sureness as S
import thirds as Th
from pulse import pulse

FOLDS = 6
f32 = lambda v: np.asarray(v, np.float32)


def fold(group):
    return zlib.crc32(group.encode()) % FOLDS


def third(chord):
    """0 none, 1 minor, 2 major."""
    return 1 if 3 in chord[1] and 4 not in chord[1] else 2 if 4 in chord[1] else 0


def even(w, sets):
    """Every set with the same say."""
    w = np.asarray(w, float).copy()
    for s in set(sets):
        w[sets == s] /= w[sets == s].sum()
    return w * len(w) / w.sum()


def heard(song):
    d = {}
    for f in song['heard']:
        d.update({k: v for k, v in np.load(f).items() if not k.startswith('lvc') and (k != 'tune' or 'tune' not in d)})
    if 'beat' in d:
        d['pulse'] = pulse(d['beat'].astype(float), float(d['seconds']))
    return d


def windows(song, d, r, many=2):
    """Each chord as long as it lasts, and `many` shorter looks into it."""
    wide, line = d['wide'].astype(np.float32), d.get('line')
    loud = Th.level(wide)
    for a, b, c in song['truth']:
        if c is None or b - a < 0.25:
            continue
        for n in range(many + 1):
            long = min(b - a, float(r.uniform(0.3, 1.6))) if n else b - a
            s = a + r.random() * (b - a - long)
            i, j = int(round((s + 0.03) * Th.FPS2)), int(round((s + long - 0.02) * Th.FPS2))
            if i < j and i < len(wide):
                yield Th.seen(wide, loud, line, i, j, c[0]), third(c), min(2, long)


def small(x, y, w, sets):
    """The network of thirds.look: every set counts the same, and in it every answer."""
    w = np.asarray(w, float).copy()
    for s in set(sets):
        for k in range(3):
            m = (sets == s) & (y == k)
            if m.any():
                w[m] /= w[m].sum() / min(1, m.sum() / 200)
    w *= len(w) / w.sum()
    mean, spread = x.mean(0), x.std(0) + 0.02
    c = MLPClassifier((16,), alpha=0.1, max_iter=40, random_state=0, learning_rate_init=2e-3).fit((x - mean) / spread, y, sample_weight=w)
    return {'mean': f32(mean), 'spread': f32(spread), 'a': f32(c.coefs_[0]), 'a0': f32(c.intercepts_[0]), 'b': f32(c.coefs_[1]), 'b0': f32(c.intercepts_[1])}


def most(truth, a, b, kind, n):
    """Which of `n` kinds the truth has for most of a stretch (kind(chord) → 0…n, n: none of them), or None."""
    held = np.zeros(n + 1)
    for u, v, c in truth:
        o = min(b, v) - max(a, u)
        if o > 0:
            held[n if c is None else kind(c)] += o
    return int(held[:n].argmax()) if held[:n].sum() > 0.5 * held.sum() else None


def told_third(chord):
    """The same of a chord's name as decide.words has it: (root, quality, bass)."""
    q = chord[1]
    return 0 if q == '5' or 'sus' in q else 1 if 'dim' in q or (q[:1] == 'm' and q[:3] != 'maj') else 2


def right(song, a, b, chord, step=0.1, around=10.0):
    """
    The share of a stretch where its root is right and its third too: none where none is played, the right one where one is; one told over a power chord counts
    only if the song plays that note within `around` seconds. NaN where the truth says nothing.
    """
    asked, played, mine = song.get('asked', song['truth']), song['truth'], told_third(chord)
    at = lambda parts, t: next((c for u, v, c in parts if u <= t < v), 0)
    near = {(c[0] + i) % 12 for u, v, c in played if c and v > a - around and u < b + around for i in c[1]}
    good = []
    for t in np.arange(a + step / 2, b, step):
        x, y = at(asked, t), at(played, t)
        if x == 0:
            continue
        if x is None or x[0] != chord[0]:
            good.append(0)
        elif not mine:
            good.append(not (y and y[0] == chord[0] and third(y)))
        elif third(x) and not (y and y[0] == chord[0] and not third(y)):
            good.append(third(x) == mine)
        else:
            good.append((not third(x) or third(x) == mine) and (chord[0] + (3 if mine == 1 else 4)) % 12 in near)
    return float(np.mean(good)) if good else np.nan


def without(k, groups):
    return np.array([fold(g) != k for g in groups])


def main():
    warnings.filterwarnings('ignore')
    songs = json.load(open(sys.argv[1]))
    out, ks = sys.argv[2], range(FOLDS)
    os.makedirs(out, exist_ok=True)
    say = lambda *a: print(*a, flush=True)
    ears = {n: heard(s) for n, s in songs.items()}
    r = np.random.default_rng(3)
    use = lambda w: setattr(Th, 'weights', lambda: w)

    # 1. A third or none, from the notes' loudness over a root that is known.
    x, y, w, sets, groups = [], [], [], [], []
    for n, s in songs.items():
        for a, b, c in windows(s, ears[n], r):
            x.append(a), y.append(b), w.append(c), sets.append(s['set']), groups.append(s['group'])
    x, y, w, sets = np.array(x, np.float32), np.array(y), np.array(w), np.array(sets)
    songs = {n: s for n, s in songs.items() if 'beat' in ears[n]}  # of the others only the notes' loudness was kept: they teach this step alone
    whole = small(x, y, w, sets)
    part = [small(*(v[without(k, groups)] for v in (x, y, w, sets))) for k in ks]
    say('looks', len(y), np.bincount(y))

    # 2. What a stretch's own sound, its repeats, the recognisers and the key each count, on what networks say that never met the song. The chords of a
    # song are laid with these very weights: once with plain ones to begin with, once with what that gave.
    begin = {'join': f32(np.eye(3)[:, [0, 1, 2] * 3 + [0] * 4] / 3 * ([1] * 9 + [0] * 4)), 'join0': f32(np.zeros(3))}
    [q.update(begin) for q in part]
    for _ in range(2):
        rows, went = [], {}
        for n, s in songs.items():
            use(part[fold(s['group'])])
            r_ = went[n] = D.listen(ears[n])
            spans = [z for z in D.stretches(r_['path']) if z[2] < D.SUS]
            if not spans:
                continue
            keys = [int(r_['local'][i:j][(j - i) // 2]) for i, j, _ in spans]
            for (i, j, c), v in zip(spans, Th.gathered(Th.weights(), ears[n]['wide'], ears[n].get('line'), r_['edges'], r_['grid'], r_['S'], r_['told'], spans, keys)):
                a, b = r_['edges'][i], r_['edges'][j]
                is_ = most(s['truth'], a, b, lambda t: third(t) if t[0] == c % 12 else 3, 3)
                if is_ is not None:
                    rows.append((v, is_, min(4, b - a), s['set'], s['group']))
        x, y, w, sets, groups = (np.array([q[i] for q in rows]) for i in range(5))
        w = even(w, sets)

        def join(m):
            c = LogisticRegression(C=1, max_iter=1000).fit(x[m], y[m], sample_weight=w[m])
            return {'join': f32(c.coef_), 'join0': f32(c.intercept_)}

        [part[k].update(join(without(k, groups))) for k in ks]
    whole.update(join(np.ones(len(y), bool)))
    say('stretches', len(y), np.bincount(y))

    # 3. Sevenths.
    rows = []
    for n, s in songs.items():
        use(part[fold(s['group'])])
        r_ = went[n] = D.listen(ears[n])
        words = [o for o in D.words(ears[n], r_) if o['chord'] and o['class'] < D.SUS and o['chord'][1] != '5']
        if not words:
            continue
        q = r_['S'] @ D.per_beat(D.details(ears[n])[0], r_['grid'])
        h, _ = Th.higher(ears[n]['wide'], ears[n].get('line'), r_['edges'], r_['grid'], r_['S'], [(o['from'], o['to'], o['class']) for o in words], q)
        for o, v in zip(words, h):
            is_ = most(s['truth'], o['t'], o['end'], lambda t: 3 if t[0] != o['chord'][0] else 1 if 10 in t[1] else 2 if 11 in t[1] else 0, 3)
            if is_ is not None:
                rows.append((v, is_, min(4, o['end'] - o['t']), s['set'], s['group']))
    x7, y7, w7, s7, g7 = (np.array([q[i] for q in rows]) for i in range(5))
    w7 = even(w7, s7)

    def seven(m):
        mean, spread = x7[m].mean(0), x7[m].std(0) + 0.02
        c = LogisticRegression(C=0.05, max_iter=1000).fit((x7[m] - mean) / spread, y7[m], sample_weight=w7[m])
        return {'higher': f32(mean), 'higher_by': f32(spread), 'seven': f32(c.coef_), 'seven0': f32(c.intercept_)}

    whole.update(seven(np.ones(len(y7), bool)))
    [part[k].update(seven(without(k, g7))) for k in ks]
    say('sevenths', len(y7), np.bincount(y7))

    # 4. How sure: what is known of each chord told, and the share of it that is right.
    rows = []
    for n, s in songs.items():
        use(part[fold(s['group'])])
        words = D.words(ears[n], went[n])
        x, long, names = S.known(ears[n], went[n], words)
        for v, d, o in zip(x, long, [o for o in words if o['chord']]):
            good = right(s, o['t'], o['end'], o['chord'])
            if not np.isnan(good):
                rows.append((v, good, d, s['set'], s['group']))
    x8, y8, w8, s8, g8 = (np.array([q[i] for q in rows]) for i in range(5))
    w8 = even(w8, s8)

    def sure(m):
        mean, spread = x8[m].mean(0), x8[m].std(0) + 1e-3
        z = np.clip((x8[m] - mean) / spread, -4, 4)
        c = LogisticRegression(C=0.02, max_iter=2000).fit(np.r_[z, z], np.r_[np.ones(len(z)), np.zeros(len(z))], sample_weight=np.r_[w8[m] * y8[m], w8[m] * (1 - y8[m])] + 1e-9)
        return {'mean': f32(mean), 'spread': f32(spread), 'by': f32(c.coef_[0]), 'at': f32(c.intercept_[0])}

    np.savez(f'{out}/thirds.npz', **whole)
    np.savez(f'{out}/sureness.npz', **sure(np.ones(len(y8), bool)))
    if '--left-out' in sys.argv:
        for k in ks:
            np.savez(f'{out}/thirds-{k}.npz', **part[k])
            np.savez(f'{out}/sureness-{k}.npz', **sure(without(k, g8)))
    say('chords', len(y8), 'right', round(float((w8 * y8).sum() / w8.sum()), 3))
    say(*(f'{a} {b:+.2f}' for a, b in sorted(zip(names, np.load(f'{out}/sureness.npz')['by']), key=lambda q: -abs(q[1]))))


if __name__ == '__main__':
    main()
