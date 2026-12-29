"""
How right a listener's chords are. One program for every listener; under a minute.

    uv run --no-project --python 3.11 --with numpy==2.4.6 python score.py FOLDER OUTPUTS [--songs]
    ... score.py FOLDER OUTPUTS --against OTHERS       is one better than the other? song by song
    ... score.py FOLDER --guess                        what simple guessers get
    ... score.py FOLDER OUTPUTS --sealed --marks M     the sealed songs, once, against marks written before

OUTPUTS holds NAME.json for every NAME of FOLDER/open/songs.json:
    {"key": "Ebm", "chords": [{"t": 0.0, "end": 2.1, "chord": "Ebm7/Gb"}, ...]}      ("N": no chord; "Eb:min7/b3" is read too)
A song without a file counts as nothing right.

What is counted, a song at a time, then the mean over songs (a GuitarSet piece's players together), with the
range that 95 of 100 draws of the songs, with putting back, stay in:
    root, root+mm   share of the time with the right root; and with major/minor right as well (neither is a kind of its own: sus4, power chords)
    ~root, ~root+mm the same, forgiving what a sheet leaves out or puts its own way: sus and power chords go with major and minor;
                    added notes, 7ths and slash basses don't matter; the same notes under another name are right (Dsus4, Gsus2);
                    a plain triad is right inside a four-note chord (C for Am7), never the other way round, or sevenths would pay
    changes         true changes with one of the listener's within half a second (hit), without (missed), and the listener's own that are
                    nowhere near one (extra, as a share of the true ones); how far the hit ones are off
    key             the key itself, or its relative (the same notes)

Real songs have a person's sheet: the order of its chords, no times. Two ways, both told:
    by order   the sheet is laid along the listener's own output, keeping its order; what is counted is the share of the RECORDING's
               time where the two agree, and the share of the sheet's chords that found their place. The mean of the two is the best any
               laying can do (`lay`). A loose measure: so every output is laid along every OTHER song's sheet too, in all twelve keys, and
               the best of those is told beside it. And along its own sheet with the chords shuffled (ten times, the mean): what
               the right chords in no order get. Only what is above both says anything.
    by time    where the pipeline's old aligner put the sheet on the recording (it knew the sheet and heard the recording, not the
               listener): then as with any song with known times, inside the sheet's span. Those times are good to about half a beat.
"""
import argparse
import hashlib
import json
import os
import sys
import time

import numpy as np

import chords as C

NEAR = 0.5
CLOSE = 0.2
MEASURES = ('root', 'root+mm', '~root', '~root+mm')


# ---------------------------------------------------------------- one chord against another

def right(truth, said):
    """(root, root+mm, ~root, ~root+mm) for chords as (root, intervals, bass), None for no chord."""
    if truth is None or said is None:
        return (truth is said,) * 4
    (r, iv, b), (s, jv, c) = truth, said
    t, u = C.third(iv), C.third(jv)
    root, mm = r == s, r == s and t == u
    loose = r == s and (t == u or not t or not u)
    if not loose:
        own = frozenset({(r + i) % 12 for i in iv} | {b})
        his = frozenset({(s + i) % 12 for i in jv} | {c})
        plain = frozenset((s + i) % 12 for i in jv)
        loose = own == his and len(own) > 2 or (len(plain) == 3 and his == plain and len(own) == 4 and plain < own)
    return root, mm, root or loose, loose


class Match:
    """`right`, remembered."""
    def __init__(self):
        self.seen = {}

    def __call__(self, a, b):
        k = (a, b)
        if k not in self.seen:
            self.seen[k] = right(a, b)
        return self.seen[k]


match = Match()


def freeze(p):
    return None if p is None else (p[0], tuple(p[1]), p[2])


def told(one):
    """A truth file's chord."""
    return None if one.get('root') is None else (one['root'], tuple(one['intervals']), one['bass'])


def runs(parts):
    """[(from, to, chord)] with neighbours of one root, and no clash of major and minor, made one: what counts as a change."""
    out = []
    for a, b, c in parts:
        if out and (out[-1][2] is None) == (c is None) and (c is None or (out[-1][2][0] == c[0] and (C.third(out[-1][2][1]) in ('', C.third(c[1])) or not C.third(c[1])))):
            last = out[-1]
            keep = last[2] if c is None or C.third(last[2][1]) else c
            out[-1] = (last[0], b, keep)
        else:
            out.append((a, b, c))
    return out


# ---------------------------------------------------------------- what a listener said

def output(path):
    if not os.path.exists(path):
        return None
    d = json.load(open(path))
    parts = [(float(c['t']), float(c['end']), freeze(C.parse(c['chord']))) for c in d['chords']]
    parts = sorted((p for p in parts if p[1] > p[0]), key=lambda p: p[0])
    for a, b in zip(parts, parts[1:]):
        if b[0] < a[1] - 0.02:
            raise ValueError(f'{path}: two chords at once at {b[0]:.2f}')
    return {'key': C.key_of(d['key']) if d.get('key') else None, 'chords': parts}


# ---------------------------------------------------------------- known times

def by_time(truth, said):
    """Shares of the time truth covers, and the changes."""
    edges = np.unique([x for a, b, _ in truth for x in (a, b)] + [x for a, b, _ in said for x in (a, b)])
    lo, hi = truth[0][0], truth[-1][1]
    total, got = 0.0, np.zeros(4)
    i = j = 0
    for a, b in zip(edges[:-1], edges[1:]):
        if a < lo - 1e-9 or b > hi + 1e-9:
            continue
        while i < len(truth) and truth[i][1] <= a + 1e-9:
            i += 1
        while j < len(said) and said[j][1] <= a + 1e-9:
            j += 1
        if i == len(truth) or truth[i][0] > a + 1e-9:
            continue
        s = said[j][2] if j < len(said) and said[j][0] <= a + 1e-9 else None
        got += (b - a) * np.array(match(truth[i][2], s))
        total += b - a
    want = [r[0] for r in runs(truth)[1:]]
    his = [r[0] for r in runs(said)[1:] if lo + 0.3 < r[0] < hi - 0.3]
    pairs = sorted((abs(x - y), p, q) for p, x in enumerate(want) for q, y in enumerate(his) if abs(x - y) <= NEAR)
    used, off = (set(), set()), []
    for d, p, q in pairs:
        if p not in used[0] and q not in used[1]:
            used[0].add(p), used[1].add(q), off.append(d)
    n = max(1, len(want))
    return {**dict(zip(MEASURES, (got / max(total, 1e-9)).tolist())), 'hit': len(off) / n, 'missed': 1 - len(off) / n, 'extra': (len(his) - len(off)) / n,
            'close': sum(d <= CLOSE for d in off) / n, 'off': float(np.median(off)) if off else None, 'n': len(want) + 1}


# ---------------------------------------------------------------- a sheet, by its order

def lay(sheets, said, seconds, which):
    """
    Lay each sheet (its runs: a list of chords) along the listener's runs, in every one of the twelve keys.
    Each of the listener's runs is given to one chord of the sheet, never going back; a chord of the sheet that is
    passed over found no place. Best over all layings of (time that agrees / seconds + chords placed / chords) / 2.
    → for each sheet, twelve (lay, time, placed).
    """
    vocab = sorted({r[2] for r in said if r[2] is not None})
    said = [(b - a, vocab.index(c)) for a, b, c in said if c is not None]
    K = max(len(s) for s in sheets)
    S = len(sheets)
    if not said:
        return [[(0.0, 0.0, 0.0)] * 12 for _ in sheets]
    # ok[v][sheet, key, k]: the listener's chord v is the sheet's k-th, moved up by key.
    ok = np.zeros((len(vocab), S, 12, K), bool)
    for x, sheet in enumerate(sheets):
        for k, c in enumerate(sheet):
            for key in range(12):
                up = ((c[0] + key) % 12, c[1], (c[2] + key) % 12)
                for v, w in enumerate(vocab):
                    ok[v, x, key, k] = match(up, w)[which]
    one = np.array([1 / len(s) for s in sheets])[:, None, None]
    NO = -1e9
    best = np.full((S, 12, K + 1), NO)  # k = 0: nothing placed yet
    best[:, :, 0] = 0
    held = np.zeros((S, 12, K + 1))  # the time part of `best`
    for d, v in said:
        d = d / seconds
        fits = ok[v]
        # From the best of everything before k, onto k.
        flat = best[:, :, :-1]
        top = np.maximum.accumulate(flat, axis=2)
        at = np.where(flat == top, np.arange(K)[None, None, :], 0)
        at = np.maximum.accumulate(at, axis=2)
        onto = np.where(fits, top + d + one, NO)
        onto_held = np.take_along_axis(held, at, axis=2) + d
        stay = best.copy()
        stay[:, :, 1:] += d * fits
        stay_held = held.copy()
        stay_held[:, :, 1:] += d * fits
        better = onto > stay[:, :, 1:]
        best = stay
        best[:, :, 1:] = np.where(better, onto, stay[:, :, 1:])
        held = stay_held
        held[:, :, 1:] = np.where(better, onto_held, stay_held[:, :, 1:])
    k = best.argmax(2)[..., None]
    total, t = np.take_along_axis(best, k, 2)[..., 0], np.take_along_axis(held, k, 2)[..., 0]
    return [[(float(total[x, key] / 2), float(t[x, key]), float(total[x, key] - t[x, key])) for key in range(12)] for x in range(S)]


def order_of(truth):
    return [r[2] for r in runs([(i, i + 1, told(c)) for i, c in enumerate(truth['order']) if c['root'] is not None])]


def sheet_on_recording(truth):
    """The sheet's chords at the old aligner's times, as they sound."""
    k = truth['shift']
    at = [(t, c) for t, c in zip(truth['times'], truth['order']) if t is not None]
    long = float(np.median(np.diff([t for t, _ in at])))
    ends = [t for t, _ in at[1:]] + [min(truth['duration'], at[-1][0] + long)]
    return [(t, e, None if c['root'] is None else ((c['root'] + k) % 12, tuple(c['intervals']), (c['bass'] + k) % 12)) for (t, c), e in zip(at, ends) if e > t]


# ---------------------------------------------------------------- a whole set

def key_right(true, said):
    if said is None or true is None:
        return {'key': 0.0, 'key~': 0.0}
    sig = lambda t, m: (t + 3) % 12 if m else t
    a, b = (true['tonic'], true['minor']), said
    return {'key': float(a == tuple(b)), 'key~': float(sig(*a) == sig(*b))}


def score(truths, said):
    """One row a song."""
    rows = {}
    sheets = {n: order_of(t) for n, t in truths.items() if t['set'] == 'real'}
    for n, t in truths.items():
        out = said(t)
        parts = out['chords'] if out else []
        row = {'set': t['set'], 'group': t['group'], **key_right(t.get('key'), out and out['key'])}
        if t['set'] != 'real':
            row.update(by_time([(c['t'], c['end'], told(c)) for c in t['chords']], parts))
        else:
            row['goes'], row['timed'] = t['sheetGoes'], t['timesGood']
            others = [m for m in sheets if m != n]
            mine = runs(parts)
            dice = np.random.default_rng(7)
            mixed = [[sheets[n][i] for i in dice.permutation(len(sheets[n]))] for _ in range(10)]
            for which, name in ((1, 'strict'), (3, 'loose')):
                laid = lay([sheets[n], *mixed] + [sheets[m] for m in others], mine, t['duration'], which)
                own = laid[0][t['shift']]
                wrong = [max(x[0] for x in keys) for keys in laid[11:]]
                row[name] = {'lay': own[0], 'time': own[1], 'placed': own[2], 'bestKey': max(range(12), key=lambda k: laid[0][k][0]), 'wrongBest': max(wrong), 'wrongMean': float(np.mean(wrong)), 'shuffled': float(np.mean([keys[t['shift']][0] for keys in laid[1:11]])), 'wrongSong': others[int(np.argmax(wrong))]}
            row['n'] = len(sheets[n])
            row['time'] = by_time(sheet_on_recording(t), parts)
        rows[n] = row
    return rows


def spread(rows, get, draws=2000):
    """Mean over groups of songs, and where 95 of 100 draws of the groups fall."""
    groups = {}
    for r in rows:
        v = get(r)
        if v is not None:
            groups.setdefault(r['group'], []).append(v)
    if not groups:
        return None
    x = np.array([np.mean(v) for v in groups.values()])
    r = np.random.default_rng(1)
    lo, hi = np.percentile(x[r.integers(0, len(x), (draws, len(x)))].mean(1), [2.5, 97.5])
    return float(x.mean()), float(lo), float(hi)


def table(rows):
    """{set: {measure: (mean, low, high)}}"""
    out = {}
    for s in ('made', 'guitarset'):
        of = [r for r in rows.values() if r['set'] == s]
        if of:
            out[s] = {'songs': len(of), 'pieces': len({r['group'] for r in of}), 'chords': sum(r['n'] for r in of), **{m: spread(of, lambda r: r.get(m)) for m in (*MEASURES, 'hit', 'close', 'missed', 'extra', 'off', 'key', 'key~')}}
    real = [r for r in rows.values() if r['set'] == 'real' and r['goes']]
    if real:
        timed = [r for r in real if r['timed']]
        out['real'] = {'songs': len(real), 'chords': sum(r['n'] for r in real), 'key~': spread(real, lambda r: r['key~'])}
        for name in ('strict', 'loose'):
            out['real'].update({f'{name} {m}': spread(real, lambda r: r[name][m]) for m in ('lay', 'time', 'placed', 'wrongBest', 'wrongMean', 'shuffled')})
            out['real'][f'{name} above'] = spread(real, lambda r: r[name]['lay'] - r[name]['wrongBest'])
            out['real'][f'{name} first'] = sum(r[name]['lay'] > r[name]['wrongBest'] for r in real) / len(real)
        out['real by time'] = {'songs': len(timed), 'chords': sum(r['time']['n'] for r in timed), **{m: spread(timed, lambda r: r['time'][m]) for m in (*MEASURES, 'hit', 'close', 'missed', 'extra', 'off')}}
    return out


def against(rows, others):
    """How much better, in points, the same songs taken together: a range that keeps clear of 0 is a difference."""
    print('\nbetter by, in points (and where 95 of 100 draws of the songs fall)')
    for s, of in (('made', lambda r: r), ('guitarset', lambda r: r), ('real', lambda r: r['time'] if r['goes'] and r['timed'] else {})):
        pairs = [{'group': r['group'], 'a': of(r), 'b': of(others[n])} for n, r in rows.items() if r['set'] == s]
        line = []
        for m in ('root', '~root+mm', 'hit', 'close', 'extra'):
            v = spread(pairs, lambda p: p['a'][m] - p['b'][m] if m in p['a'] else None)
            if v:
                line.append(f'{m} {100 * v[0]:+.0f} ({100 * v[1]:+.0f} to {100 * v[2]:+.0f})')
        if line:
            print(f"  {(s + (' by time' if s == 'real' else '')).ljust(13)}" + '  '.join(line))
    v = spread([{'group': r['group'], 'd': r['loose']['lay'] - others[n]['loose']['lay']} for n, r in rows.items() if r['set'] == 'real' and r['goes']], lambda p: p['d'])
    if v:
        print(f'  real by order lay {100 * v[0]:+.0f} ({100 * v[1]:+.0f} to {100 * v[2]:+.0f})')


def show(name, t):
    pc = lambda v: '   –         ' if v is None else f'{100 * v[0]:3.0f} ({100 * v[1]:.0f}–{100 * v[2]:.0f})'.ljust(13)
    print(f'\n{name}')
    for s in ('made', 'guitarset', 'real by time'):
        if s in t:
            x = t[s]
            print(f"  {s}: {x['songs']} recordings" + (f" of {x['pieces']} pieces" if x.get('pieces', x['songs']) != x['songs'] else '') + f", {x['chords']} chords")
            print('    time right %   ' + '  '.join(f'{m} {pc(x[m])}' for m in MEASURES))
            print('    changes %      ' + '  '.join(f'{m} {pc(x[m])}' for m in ('hit', 'missed', 'extra')) + f"  within {CLOSE} s {pc(x['close'])}" + (f"  off by {x['off'][0]:.2f} s" if x['off'] else ''))
            if x.get('key'):
                print(f"    key %          itself {pc(x['key'])}  or its relative {pc(x['key~'])}")
    if 'real' in t:
        x = t['real']
        print(f"  real, by the sheet's order: {x['songs']} songs, {x['chords']} chords in their sheets")
        for k in ('strict', 'loose'):
            print(f"    {k.ljust(7)} lay {pc(x[k + ' lay'])} (time {pc(x[k + ' time'])} placed {pc(x[k + ' placed'])})  best wrong song {pc(x[k + ' wrongBest'])} own, shuffled {pc(x[k + ' shuffled'])} own sheet first in {100 * x[k + ' first']:.0f}%")
        print(f"    key, as the sheet's chords suggest it, or its relative: {pc(x['key~'])}")


# ---------------------------------------------------------------- guessers: they know the key, and nothing else

FOUR = {False: [(0, ''), (7, ''), (9, 'm'), (5, '')], True: [(0, 'm'), (8, ''), (3, ''), (10, '')]}


def guess(kind, seed=0):
    def said(t):
        k = t.get('key')
        if not k:
            return None
        name = lambda c: freeze(C.parse(C.NAMES[(k['tonic'] + c[0]) % 12] + c[1]))
        four = [name(c) for c in FOUR[k['minor']]]
        end = t['duration']
        if kind == 'key':
            parts = [(0.0, end, four[0])]
        else:
            at = np.arange(0, end, 2.0)
            r = np.random.default_rng(seed)
            pick = [i % 4 if kind == 'turn' else int(r.integers(4)) for i in range(len(at))]
            parts = [(float(a), float(min(a + 2, end)), four[p]) for a, p in zip(at, pick)]
        return {'key': (k['tonic'], k['minor']), 'chords': parts}
    return said


def ceiling(truths):
    """The most of the time anyone could get right who only ever says one of the key's four commonest chords."""
    out = {}
    for s in ('made', 'guitarset', 'real by time'):
        rows = []
        for t in truths.values():
            if s == 'real by time' and t['set'] == 'real' and t['sheetGoes'] and t['timesGood']:
                parts = sheet_on_recording(t)
            elif t['set'] == s:
                parts = [(c['t'], c['end'], told(c)) for c in t['chords']]
            else:
                continue
            k = t['key']
            four = [freeze(C.parse(C.NAMES[(k['tonic'] + a) % 12] + q)) for a, q in FOUR[k['minor']]]
            total = sum(b - a for a, b, _ in parts)
            rows.append({'group': t['group'], **{m: sum((b - a) * any(match(c, f)[i] for f in four) for a, b, c in parts) / total for i, m in enumerate(MEASURES)}})
        if rows:
            out[s] = {m: spread(rows, lambda r: r[m]) for m in MEASURES}
    return out


def check(truths, outputs):
    """
    Is the laying by order any good? Two looks at it.
    1. The real sheets themselves at the old aligner's times, as if a listener had said just that; then with more and more of the chords
       swapped for another of the song's. What it reads must fall with them, and other songs' sheets must stay below.
    2. The made-up songs, whose times are known, laid by order as if they weren't: does the laying put songs and listeners in the
       order the times do?
    """
    real = {n: t for n, t in truths.items() if t['set'] == 'real'}
    dice = np.random.default_rng(0)
    print("\nreal songs: the sheet itself as the listener, some of its chords swapped for others of the song's")
    for p in (0, 0.2, 0.4, 0.6):
        def said(t):
            parts = sheet_on_recording(t)
            all_ = [c for _, _, c in parts if c]
            return {'key': None, 'chords': [(a, b, all_[dice.integers(len(all_))] if dice.random() < p else c) for a, b, c in parts]}
        rows = [r for r in score(real, said).values() if r['goes']]
        mean = lambda k: 100 * np.mean([r['loose'][k] for r in rows])
        print(f"  {100 * p:3.0f}% swapped: by time {100 * np.mean([r['time']['~root+mm'] for r in rows]):3.0f}  by order {mean('lay'):.0f}  best wrong song {mean('wrongBest'):.0f}  own, shuffled {mean('shuffled'):.0f}  own first in {sum(r['loose']['lay'] > r['loose']['wrongBest'] for r in rows)} of {len(rows)}")
    made = {n: t for n, t in truths.items() if t['set'] == 'made'}
    sheets = {n: [r[2] for r in runs([(c['t'], c['end'], told(c)) for c in t['chords']]) if r[2] is not None] for n, t in made.items()}
    points = []
    print('\nmade-up songs, their chords laid by order only')
    for o in outputs:
        own, wrong, true = [], [], []
        for n, t in made.items():
            out = output(f'{o}/{n}.json')
            others = [m for m in made if m != n]
            laid = lay([sheets[n]] + [sheets[m] for m in others], runs(out['chords']), t['duration'], 3)
            own.append(laid[0][0][0]), wrong.append(max(max(x[0] for x in k) for k in laid[1:]))
            true.append(by_time([(c['t'], c['end'], told(c)) for c in t['chords']], out['chords'])['~root+mm'])
            points.append((own[-1], true[-1]))
        print(f'  {os.path.basename(o).ljust(16)} by time {100 * np.mean(true):.0f}  by order {100 * np.mean(own):.0f}  best wrong song {100 * np.mean(wrong):.0f}  own first in {sum(a > b for a, b in zip(own, wrong))} of {len(own)}')
    x, y = np.array(points).T
    rank = lambda v: np.argsort(np.argsort(v))
    print(f'  over {len(points)} songs and listeners the two go together: {np.corrcoef(x, y)[0, 1]:.2f} (their orders: {np.corrcoef(rank(x), rank(y))[0, 1]:.2f})')


def load(folder, side):
    d = f'{folder}/{side}/truth'
    names = json.load(open(f'{folder}/{side}/songs.json'))
    return {n: json.load(open(f'{d}/{n}.json')) for n in names}


def main():
    p = argparse.ArgumentParser()
    p.add_argument('folder')
    p.add_argument('outputs', nargs='?')
    p.add_argument('--songs', action='store_true', help='a line for every song')
    p.add_argument('--against', metavar='OTHERS', help="another listener's outputs, to compare with")
    p.add_argument('--guess', action='store_true')
    p.add_argument('--check', nargs='+', metavar='OUTPUTS', help='is the laying by order any good? on these listeners')
    p.add_argument('--sealed', action='store_true')
    p.add_argument('--marks', help='{"made/~root+mm": 0.8, "real/loose above": 0.1, ...}: what must be reached, written before')
    p.add_argument('--json', help='write every number here')
    a = p.parse_args()
    t0 = time.time()
    side = 'sealed' if a.sealed else 'open'
    marks = json.load(open(a.marks)) if a.marks else {}
    if a.sealed:
        if a.against or a.guess or a.check or a.songs:
            sys.exit('With --sealed only the totals are told, of one listener, against its marks.')
        if not marks or not a.outputs:
            sys.exit('The sealed songs are scored against marks written before (--marks FILE), and only a listener is.')
        h = hashlib.sha256()
        for f in sorted(os.listdir(a.outputs)):
            h.update(f.encode() + open(f'{a.outputs}/{f}', 'rb').read())
        line = f"{time.strftime('%Y-%m-%d %H:%M:%S')}  outputs {a.outputs} sha256 {h.hexdigest()}  marks {a.marks} sha256 {hashlib.sha256(open(a.marks, 'rb').read()).hexdigest()}\n"
        with open(f'{a.folder}/sealed/opened.log', 'a') as f:
            f.write(line)
        print('Noted in sealed/opened.log:', line.strip())
    truths = load(a.folder, side)
    if a.guess:
        for name, kinds in (("always the key's chord", [('key', 0)]), ("the key's four commonest chords in turn, 2 s each", [('turn', 0)]), ("one of the four by luck, 2 s each (5 goes)", [('luck', i) for i in range(5)])):
            many = [table(score(truths, guess(*k))) for k in kinds]
            mean = {s: {m: (tuple(np.mean([t[s][m] for t in many], 0)) if isinstance(many[0][s][m], tuple) else float(np.mean([t[s][m] for t in many]))) for m in many[0][s] if many[0][s][m] is not None or m == 'off'} if len(many) > 1 else many[0][s] for s in many[0]}
            show(name, mean)
        print("\nthe most anyone gets who only says the key's four commonest chords, each at its best time")
        for s, x in ceiling(truths).items():
            print(f'  {s}: ' + '  '.join(f'{m} {100 * v[0]:.0f}' for m, v in x.items()))
    if a.check and not a.sealed:
        check(truths, a.check)
    if a.outputs:
        rows = score(truths, lambda t: output(f"{a.outputs}/{t['id']}.json"))
        t = table(rows)
        missing = [n for n in truths if not os.path.exists(f'{a.outputs}/{n}.json')]
        show(os.path.basename(a.outputs.rstrip('/')) + (' (sealed)' if a.sealed else ''), t)
        if missing:
            print(f'  no output for {len(missing)} of {len(truths)}: counted as nothing right')
        if a.songs and not a.sealed:
            for n, r in rows.items():
                x = r if r['set'] != 'real' else r['time']
                print(f"  {n[:38].ljust(38)} " + ' '.join(f'{100 * x[m]:4.0f}' for m in MEASURES) + f"  hit {100 * x['hit']:3.0f} extra {100 * x['extra']:3.0f} key {'yes' if r['key'] else 'rel' if r['key~'] else 'no '}" + ('' if r['set'] != 'real' else f"  lay {100 * r['loose']['lay']:.0f} wrong {100 * r['loose']['wrongBest']:.0f} ({r['loose']['wrongSong'][:14]})" + ('' if r['goes'] else '  sheet in doubt, not counted') + ('' if r['timed'] else '  times in doubt')))
        if a.against:
            against(rows, score(truths, lambda t: output(f"{a.against}/{t['id']}.json")))
        for m, want in marks.items():
            s, name = m.split('/', 1)
            v = t[s][name]
            v = v[0] if isinstance(v, tuple) else v
            low = name in ('missed', 'extra', 'off')
            print(f"  {'reached' if (v <= want if low else v >= want) else 'NOT reached'}: {m} {v:.3f}, mark {want}")
        if a.json:
            json.dump({'table': t, 'songs': None if a.sealed else rows}, open(a.json, 'w'), indent=1)
    print(f'\n{time.time() - t0:.1f} s')


if __name__ == '__main__':
    main()
