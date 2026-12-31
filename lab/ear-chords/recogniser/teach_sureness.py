"""
Teaches how sure a chord is, and how much of a song is right (sureness.npz).

    python teach_sureness.py SONGS.json OUT [--left-out] [--count EXAM4]

SONGS.json: {"name": {"set": "made", "group": "a piece", "heard": [what listen.py --keep wrote, …], "said": what the reader says of it, by networks that never met
the song (teach_reader.py), "truth": [[from, to, [root, [intervals], bass] or null], …]}}. Places the truth leaves open are not in it.
Only songs whose played notes are known: made-up ones and people's own takes noted down while they were played. Never a sheet, never the exam's guitarist (EGDB has no licence). SAY says how much each set counts.
--count EXAM4: the folder of score4.py (branch ear-exam, lab/ear-chords/exam4): right is then what that count says, and a song has "notes" (its truth file as the exam has it)
in place of "truth". So the sureness.npz here was taught. Without it: `right` below, the second exam's count.
--left-out also writes OUT/sureness-K.npz, each taught without the pieces whose name's crc32 is K modulo 4: only with those may a song of the list be told and scored.
"""
import json
import os
import sys
import warnings
import zlib

import numpy as np
from sklearn.linear_model import LogisticRegression

import decide as D
import sureness as S
from pulse import pulse

FOLDS = 4
EDGE, SHARP = 0.72, 15.0  # a song is asked "well heard?" about here, and this sharply: whether 85 or 95 % are right matters less than on which side of 70 it lies
SAY = {'made': 0.3, 'guitarset': 0.3}   # how much a set counts beside real songs' notes, which count 1
STEPS = {'5': (0, 7), '': (0, 4, 7), 'm': (0, 3, 7), '7': (0, 4, 7, 10), 'maj7': (0, 4, 7, 11), 'm7': (0, 3, 7, 10), 'sus4': (0, 5, 7), 'sus2': (0, 2, 7), 'dim': (0, 3, 6), 'm7b5': (0, 3, 6, 10)}


def fold(group):
    return zlib.crc32(group.encode()) % FOLDS


def third(intervals):
    return 1 if 3 in intervals and 4 not in intervals else 2 if 4 in intervals else 0


def told_third(chord):
    """The third in a chord's name as decide.words has it: 0 none, 1 minor, 2 major."""
    q = chord[1]
    return 0 if q == '5' or 'sus' in q else 1 if 'dim' in q or (q[:1] == 'm' and q[:3] != 'maj') else 2


def right(truth, a, b, chord, around=10.0):
    """
    (seconds of a stretch that are right, seconds that are asked). Right: its root, and its third too: none where none is played, the right one where one is; one told over
    a power chord counts only if the song plays that note within `around` seconds. The very same notes under another name are right, and so is C where Am7 is played.
    """
    mine = told_third(chord)
    his = {(chord[0] + i) % 12 for i in STEPS[chord[1]]}
    near = None
    good = asked = 0.0
    for u, v, c in truth:
        o = min(b, v) - max(a, u)
        if o <= 0:
            continue
        asked += o
        if c is None:
            continue
        own = {(c[0] + i) % 12 for i in c[1]}
        if third(c[1]) and (own | {c[2]} == his | {chord[2]} and len(his) > 2 or len(his) == 3 and len(own | {c[2]}) == 4 and his < own):
            good += o
            continue
        if c[0] != chord[0]:
            continue
        if third(c[1]) or not mine:
            good += o * (third(c[1]) == mine)
        else:
            if near is None:
                near = {(x[0] + i) % 12 for p, q, x in truth if x and q > a - around and p < b + around for i in x[1]}
            good += o * ((chord[0] + (3 if mine == 1 else 4)) % 12 in near)
    return good, asked


def by_count(folder):
    """→ (truth file → (the exam's song, [[from, to, chord or None]]), (song, from, to, chord) → (seconds right, seconds asked)), as score4 counts."""
    sys.path.insert(0, folder)
    import score4 as E

    def truth(path):
        t = json.load(open(path))
        t['chords'] = [{**c, 'end': min(c['end'], t['duration'])} for c in t['chords'] if c['t'] < t['duration'] - 0.05]
        t['_around'], t['_played'] = E.T.Around(t['notes']), E.S.Played([x for x in t['notes'] if x[3] != 'lead'])
        E.ready(t)
        return t, [[c['t'], c['end'], None if c['name'] == 'N' else c] for c in t['chords'] if c['name'] != '?']

    def ask(t, a, b, chord):
        s = E.R.freeze(E.C.parse(E.C.NAMES[chord[0]] + chord[1] + ('/' + E.C.NAMES[chord[2]] if chord[2] != chord[0] else '')))
        got = [(v - u, float(E.place(c, s, t['_around'])[0])) for u, v, c, x, *_ in E.S.walk(t['chords'], [(a, b, s, 1.0)]) if x is not None and u >= a - 1e-9 and v <= b + 1e-9]
        return sum(w * ok for w, ok in got), sum(w for w, _ in got)
    return truth, ask


def heard(song):
    d = {}
    for f in song['heard']:
        d.update({k: v for k, v in np.load(f).items() if k not in ('wide', 'wide_w', 'lows')})
    d['pulse'] = pulse(d['beat'].astype(float), float(d['seconds']))
    return d, dict(np.load(song['said']))


def even(w, sets):
    """Every set with the same say, but for SAY."""
    w, sets = np.asarray(w, float).copy(), np.array(sets)
    for s in set(sets):
        w[sets == s] *= SAY.get(str(s), 1.0) / w[sets == s].sum()
    return w * len(w) / w.sum()


def fitted(x, y, w, of, C):
    """A logistic curve through shares: every row counts as right for its share and as wrong for the rest."""
    mean, spread = x.mean(0), x.std(0) + 1e-3
    z = np.clip((x - mean) / spread, -4, 4)
    c = LogisticRegression(C=C, max_iter=3000).fit(np.r_[z, z], np.r_[np.ones(len(z)), np.zeros(len(z))], sample_weight=np.r_[w * y, w * (1 - y)] + 1e-9)
    return {of + k: np.asarray(v, np.float32) for k, v in (('mean', mean), ('spread', spread), ('by', c.coef_[0]), ('at', c.intercept_[0]))}


def rows_of(songs, count=None):
    """What is known of every chord of every song: [(name, d, r, X, names, long, seconds right, seconds asked)]"""
    out = []
    for n, s in songs.items():
        d, said = heard(s)
        truth, ask = s.get('truth'), right
        if count:
            t, truth = count[0](s['notes'])
            ask = lambda _, a, b, chord, t=t: count[1](t, a, b, chord)
        r = D.listen(d, said)
        words = D.words(d, said, r)
        X, long, names = S.known(d, said, r, words)
        if len(X):
            y = np.array([ask(truth, o['t'], o['end'], o['chord']) for o in words if o['chord']])
            asked = sum(v - u for u, v, _ in truth)
            out.append((n, (d, said), r, X, names, long, y[:, 0], y[:, 1], max(asked, 1e-6), sum(min(v, o['end']) - max(u, o['t']) for u, v, c in truth if c is None for o in words if not o['chord'] and min(v, o['end']) > max(u, o['t']))))
    return out


def teach(songs, R, use):
    """Weights from the songs `use` says yes to. The song's own numbers are read with chords' weights that never met it."""
    rows = [q for q in R if use(q[0])]
    sets = lambda q: songs[q[0]]['set']

    def chords(of):
        ok = [q[7] > 0.1 for q in of]
        X = np.concatenate([q[3][m] for q, m in zip(of, ok)])
        y = np.concatenate([(q[6] / np.maximum(q[7], 1e-9))[m] for q, m in zip(of, ok)])
        w = np.concatenate([np.minimum(4, q[7][m]) for q, m in zip(of, ok)])
        return fitted(X, np.clip(y, 0, 1), even(w, np.concatenate([[sets(q)] * m.sum() for q, m in zip(of, ok)])), 'chord ', 0.02)
    all_ = chords(rows)
    k_of = lambda q: fold('sure' + songs[q[0]]['group'])
    part = {k: chords([q for q in rows if k_of(q) != k]) for k in range(FOLDS)}
    X, y = [], []
    for q in rows:
        x, names = S.whole(*q[1], q[2], q[3], q[4], S.score(part[k_of(q)], q[3], 'chord '), q[5])
        X.append(x), y.append(1 / (1 + np.exp(-SHARP * (np.clip((q[6].sum() + q[9]) / q[8], 0, 1) - EDGE))))
    return {**all_, **fitted(np.array(X), np.array(y), even(np.ones(len(y)), [sets(q) for q in rows]), 'song ', 0.02)}, names


def main():
    warnings.filterwarnings('ignore')
    songs, out = json.load(open(sys.argv[1])), sys.argv[2]
    os.makedirs(out, exist_ok=True)
    R = rows_of(songs, by_count(sys.argv[sys.argv.index('--count') + 1]) if '--count' in sys.argv else None)
    w, names = teach(songs, R, lambda n: True)
    np.savez(f'{out}/sureness.npz', **w)
    print(len(R), 'songs;', *(f'{a} {b:+.2f}' for a, b in sorted(zip(R[0][4], w['chord by']), key=lambda q: -abs(q[1]))))
    print('a song:', *(f'{a} {b:+.2f}' for a, b in sorted(zip(names, w['song by']), key=lambda q: -abs(q[1]))))
    if '--left-out' in sys.argv:
        for k in range(FOLDS):
            np.savez(f'{out}/sureness-{k}.npz', **teach(songs, R, lambda n: fold(songs[n]['group']) != k)[0])


if __name__ == '__main__':
    main()
