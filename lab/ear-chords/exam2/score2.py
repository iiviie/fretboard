"""
The second exam's score: chords against the notes that were played. The first one's (../score.py) is told beside it.

    python score2.py FOLDER OUTPUTS [--songs]              open songs: a table by kind, and a line a song
    python score2.py FOLDER OUTPUTS --against OTHERS       is one better than the other? the same songs taken together
    python score2.py FOLDER --guess                        what the truth itself gets, and what guessers get
    python score2.py FOLDER OUTPUTS --sealed --marks M     the sealed songs, once, against marks written before

OUTPUTS holds NAME.json for every NAME of FOLDER/open/songs.json, as for the first exam:
    {"key": "Em", "chords": [{"t": 0.0, "end": 2.1, "chord": "E5", "sure": 0.93}, ...], "bpm": 120}        "N": no chord
and, if the listener has them: "keys": [{"t": 0, "key": "Em"}, ...] where the key changes; "show": true or false, its own word on whether
the song may be shown (without it ../judge/show.py's rule is used, for way b); "centsOff". A song without a file counts as nothing right.

RIGHT, a second at a time. The truth of a place is a chord as it is played, "no chord", or "not settled", which is not counted.
    a chord with a third     its root and its third must be told. 7ths, added notes, slash basses are forgiven, the same notes under another
                             name are right, C is right for Am7: all as in the first exam. Told without a third (E5, Esus4 for E): not right,
                             and counted apart as `thin`, or a listener could dodge every third.
    a power chord, a bare    told as one: right (`bare`). Told with a third, or with any other note beyond root and fifth: right only if the
    root, a sus chord        song plays that note around the place (notes.py, Around: 10 s each way), and counted apart (`fits`). Else it is
                             WRONG (`outside`): the first exam forgave that.
    no chord                 "N", or nothing told.
  found     of the chords as they follow each other: those that were told right for half their time or more
  steps     the same for chords that last under a second
  hit, extra   as in the first exam: a true change with one of the listener's within half a second; the listener's own near none
  tight     the change to the right root, within a quarter of a second, or half the shorter neighbour where that is less
  outkey    the first judge's look: of the time over power chords whose root is told right, the share with a third that is not in the
            song's key (his "no more than 1 second in 5"; of the time with any third told, which is what his program printed, it is the
            same number for a listener that always tells one)
"""
import argparse
import hashlib
import json
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), os.path.join(os.path.dirname(HERE), 'judge'), HERE]
import chords as C  # noqa: E402
import notes as T  # noqa: E402
import score as R  # noqa: E402
import show  # noqa: E402

KEYNOTES = {False: {0, 2, 4, 5, 7, 9, 11}, True: {0, 2, 3, 5, 7, 8, 10, 11}}
MAIN = ('right', 'found', 'steps', 'hit', 'tight', 'extra', 'root', 'first')
AWFUL, BAD, GOOD = 0.50, 0.70, 0.80


# ---------------------------------------------------------------- one place

def place(c, s, around):
    """(right?, how) of the told chord s (root, intervals, bass; None: no chord) at the truth's chord c."""
    if c['name'] == 'N':
        return s is None, 'none'
    if s is None:
        return False, 'silent'
    t = (c['root'], tuple(c['intervals']), c['bass'])
    has, says = C.third(t[1]), C.third(s[1])
    if has:
        ok = R.match(t, s)[3]
        return (False, 'thin') if ok and not says and not same(t, s) else (ok, 'third' if ok else 'other')
    if t[0] != s[0]:
        ok = len(t[1]) > 2 and same(t, s)
        return ok, 'bare' if ok else 'other'
    mine = {(t[0] + i) % 12 for i in t[1]} | {t[0], (t[0] + 7) % 12, t[2]}
    more = {(s[0] + i) % 12 for i in s[1]} | {s[2]}
    if more <= mine:
        return True, 'bare'
    for p in more - mine:
        k = (p - t[0]) % 12
        if not around.plays(p, c['t'], c['end'], (t[0] + 7 - k) % 12 if k in (3, 4) else None):
            return False, 'outside'
    return True, 'fits'


def same(a, b):
    """The very same notes, whatever the name."""
    notes = lambda c: {(c[0] + i) % 12 for i in c[1]}
    return notes(a) == notes(b)


def walk(truth, said):
    """[(from, to, truth's chord, told chord or None, index in truth, index in said)] over what is counted."""
    edges = np.unique([x for c in truth for x in (c['t'], c['end'])] + [x for a, b, *_ in said for x in (a, b)])
    i = j = 0
    out = []
    for a, b in zip(edges[:-1], edges[1:]):
        if b - a < 1e-9:
            continue
        while i < len(truth) and truth[i]['end'] <= a + 1e-9:
            i += 1
        while j < len(said) and said[j][1] <= a + 1e-9:
            j += 1
        if i == len(truth) or truth[i]['t'] > a + 1e-9 or truth[i]['name'] == '?':
            continue
        on = j < len(said) and said[j][0] <= a + 1e-9
        out.append((a, b, truth[i], said[j][2] if on else None, i, j if on else -1))
    return out


# ---------------------------------------------------------------- one song

def blocks(truth):
    """The truth's chords without the unsettled places: [[(from, to, chord)]], and changes only inside a block."""
    out = [[]]
    for c in truth:
        if c['name'] == '?':
            out.append([])
        else:
            out[-1].append((c['t'], c['end'], R.told(c)))
    return [R.runs(b) for b in out if b]


def changes(truth, said):
    runs = blocks(truth)
    want = [(b[i][0], min(b[i - 1][1] - b[i - 1][0], b[i][1] - b[i][0]), b[i][2]) for b in runs for i in range(1, len(b))]
    spans = [(b[0][0] + 0.3, b[-1][1] - 0.3) for b in runs]
    his = [(r[0], r[2]) for r in R.runs(said)[1:]]
    n = max(1, len(want))
    got = {}
    for name, near, to in (('hit', lambda d: R.NEAR, lambda c, s: True), ('tight', lambda d: min(0.25, d / 2), lambda c, s: R.match(c, s)[2])):
        pairs = sorted((abs(x - y), p, q) for p, (x, d, c) in enumerate(want) for q, (y, s) in enumerate(his) if abs(x - y) <= near(d) + 1e-9 and to(c, s))
        a, b = set(), set()
        for d, p, q in pairs:
            if p not in a and q not in b:
                a.add(p), b.add(q)
        got[name] = len(a) / n
        if name == 'hit':
            got['extra'] = sum(q not in b and any(u < y < v for u, v in spans) for q, (y, _) in enumerate(his)) / n
    return {**got, 'n': len(want) + 1} if want else {'hit': None, 'tight': None, 'extra': None, 'n': 1}


def read(path):
    if not os.path.exists(path):
        return None
    d = json.load(open(path))
    parts = sorted(((float(c['t']), float(c['end']), R.freeze(C.parse(c['chord'])), float(c.get('sure', 1.0))) for c in d['chords'] if c['end'] > c['t']), key=lambda p: p[0])
    for a, b in zip(parts, parts[1:]):
        if b[0] < a[1] - 0.02:
            raise ValueError(f'{path}: two chords at once at {b[0]:.2f}')
    return {**d, 'parts': parts}


def shown(d):
    if d is None:
        return False
    if 'show' in d:
        return bool(d['show'])
    return not show.why_not({'chords': [{'sure': 1.0, **c} for c in d['chords']]}, 'b')


def one(t, d):
    """Every number of one song."""
    parts = d['parts'] if d else []
    around = t['_around']
    row = {'id': t['id'], 'set': t['set'], 'kind': t['kind'], 'group': t['group'], 'shown': shown(d)}
    truth = t['chords']
    how, total, roots, firsts, bare = {}, 0.0, 0.0, 0.0, 0.0
    got = {}
    out_of_key = over = 0.0
    sure = np.zeros((4, 2))
    names = {'7th': [0.0, 0.0], 'slash': [0.0, 0.0]}
    seen = {}
    for a, b, c, s, i, j in walk(truth, parts):
        k = (i, s)
        if k not in seen:
            seen[k] = place(c, s, around)
        ok, way = seen[k]
        w = b - a
        total += w
        how[way] = how.get(way, 0) + w
        got[i] = got.get(i, 0) + w * ok
        q = None if c['name'] == 'N' else R.told(c)
        old = R.match(q, s)
        roots += w * old[2]
        firsts += w * old[3]
        if s is not None:
            u = parts[j][3]
            x = 0 if u < .7 else 1 if u < .8 else 2 if u < .9 else 3
            sure[x] += [w, w * ok]
        if q and not C.third(q[1]):
            bare += w
        if q and s and set(q[1]) <= {0, 7} and q[0] == s[0] and t.get('key'):
            over += w
            key = next(x for x in reversed(t.get('keys') or [{'t': 0, **t['key']}]) if x['t'] <= a + 1e-6)
            out_of_key += w * (C.third(s[1]) != '' and (s[0] + (4 if 4 in s[1] else 3) - key['tonic']) % 12 not in KEYNOTES[key['minor']])
        if q and s:
            sev = {10, 11} & set(s[1])
            if sev:
                names['7th'][0] += w
                names['7th'][1] += w * t['_played'].there((s[0] + sev.pop()) % 12, *parts[j][:2])
            if s[2] != s[0]:
                names['slash'][0] += w
                names['slash'][1] += w * (q[2] == s[2])
    total = max(total, 1e-9)
    row.update(right=sum(v for i, v in got.items()) / total, root=roots / total, first=firsts / total, seconds=total, how={k: v / total for k, v in how.items()}, bare=bare, over=over, outkey=out_of_key, sure=sure.tolist(), names=names)
    # As they follow each other: neighbours of one root are one.
    runs, held = [], {}
    for i, c in enumerate(truth):
        if c['name'] in ('N', '?'):
            continue
        last = runs[-1] if runs else None
        if last and last['at'][-1] == i - 1 and truth[i - 1].get('root') == c['root'] and abs(truth[i - 1]['end'] - c['t']) < 1e-6 and (C.third(truth[i - 1]['intervals']) == C.third(c['intervals'])):
            last['at'].append(i)
            last['long'] += c['end'] - c['t']
        else:
            runs.append({'at': [i], 'long': c['end'] - c['t']})
    f = [(r['long'], sum(got.get(i, 0) for i in r['at']) >= r['long'] / 2 - 1e-9) for r in runs]
    short = [x for l, x in f if l < 1.0]
    row.update(found=float(np.mean([x for _, x in f])) if f else None, steps=float(np.mean(short)) if len(short) >= 5 else None, chords=len(f), short=len(short))
    row.update(changes(truth, [p[:3] for p in parts]))
    row.update(keys(t, d))
    if d and d.get('bpm') and t.get('bpm'):
        x = d['bpm'] / t['bpm']
        near = lambda k: abs(x / k - 1) <= 0.04
        row['tempo'] = 'right' if near(1) or (t['beatsPerBar'] == 6 and near(3)) else 'double' if near(2) else 'half' if near(.5) else 'other'
    if d and d.get('centsOff') is not None and t.get('cents') is not None:
        row['tune'] = abs((d['centsOff'] - t['cents'] + 50) % 100 - 50)
    return row


MODE = {'mixolydian': 5, 'dorian': 10, 'phrygian': 8}  # how far up lies the major key with the same notes


def home(t):
    """The chord most of the time is spent on, as a key: (root, minor?), its third being the one the song plays more."""
    held = {}
    for c in t['chords']:
        if c['name'] not in ('N', '?'):
            held[c['root']] = held.get(c['root'], 0) + c['end'] - c['t']
    if not held:
        return None
    r, w = max(held, key=held.get), t['_around'].all
    return r, bool(w[(r + 3) % 12] > w[(r + 4) % 12])


def keys(t, d):
    """
    Share of the time under the right key (`key`); the same with its relative, or any key that has the song's notes (G mixolydian and C) (`key~`);
    and that after a key change alone (`late`). Where nobody says what the key is (real songs' notes, the player), a key is right that has the notes, or
    whose home chord is the one most played: D minor for a song on Dm with C major's notes.
    """
    true = t.get('keys') or ([{'t': 0.0, **t['key']}] if t.get('key') else None)
    if not true and t.get('scale') is None:
        return {'key': None, 'key~': None}
    his = [] if not d else [(float(k['t']), C.key_of(k['key'])) for k in d['keys']] if d.get('keys') else [(0.0, C.key_of(d['key']))] if d.get('key') else []
    sig = lambda x: (x[0] + 3) % 12 if x[1] else x[0]
    end = t['chords'][-1]['end']
    edges = sorted({0.0, end, *(k['t'] for k in true or []), *(k for k, _ in his if 0 < k < end)})
    x, y, late, own = 0.0, 0.0, [0.0, 0.0], None if true else home(t)
    for a, b in zip(edges, edges[1:]):
        said = next((k for at, k in reversed(his) if at <= a + 1e-9), None)
        if true:
            k = next(k for k in reversed(true) if k['t'] <= a + 1e-9)
            want = (k['tonic'], k['minor'])
            x += (b - a) * (said is not None and tuple(said) == want)
            r = (b - a) * (said is not None and sig(said) in (sig(want), (k['tonic'] + MODE[t['mode']]) % 12 if t.get('mode') in MODE else sig(want)))
            if len(true) > 1 and k is true[-1]:
                late[0] += b - a
                late[1] += r
        else:
            r = (b - a) * (said is not None and (sig(said) == t['scale'] or tuple(said) == own))
        y += r
    return {'key': x / end if true else None, 'key~': y / end, 'late': late[1] / late[0] if late[0] else None}


class Played(T.Around):
    """What the chord parts and the bass play at a place itself."""
    def there(self, pc, a, b):
        i = max(0, int(np.searchsorted(self.edges, a)) - 1)
        j = min(len(self.edges) - 1, int(np.searchsorted(self.edges, b)))
        w = self.sum[j] - self.sum[i]
        return w[pc] >= 0.1 * (b - a)


# ---------------------------------------------------------------- all songs

def load(folder, side):
    out = {}
    for n in json.load(open(f'{folder}/{side}/songs.json')):
        t = json.load(open(f'{folder}/{side}/truth/{n}.json'))
        # One clip's notes go on after its sound has ended: nobody is asked what isn't there.
        t['chords'] = [{**c, 'end': min(c['end'], t['duration'])} for c in t['chords'] if c['t'] < t['duration'] - 0.05]
        t['_around'] = T.Around(t['notes'])
        t['_played'] = Played([x for x in t['notes'] if x[3] != 'lead'])
        out[n] = t
    return out


def spread(v, draws=2000):
    v = np.array([x for x in v if x is not None], float)
    if not len(v):
        return None
    r = np.random.default_rng(1)
    lo, hi = np.percentile(v[r.integers(0, len(v), (draws, len(v)))].mean(1), [2.5, 97.5])
    return float(v.mean()), float(lo), float(hi)


def pooled(rows, a, b):
    x = sum(r[b] for r in rows)
    return sum(r[a] for r in rows) / x if x else None


def groups(rows):
    """{name: rows}: every set and kind, a set as a whole ("midi" with BabySlakh: both are real songs' notes), a kind of all sets, all songs."""
    out = {}
    for r in sorted(rows, key=lambda r: (r['set'], r['kind'])):
        out.setdefault(f"{'midi' if r['set'] == 'slakh' else r['set']} {r['kind']}", []).append(r)
    for n, sets in (('made', ('made',)), ('midi', ('midi', 'slakh')), ('player', ('player',)), ('slakh', ('slakh',))):
        x = [r for r in rows if r['set'] in sets]
        if n == 'made' and x:
            out['made plain'] = [r for r in x if r['kind'] in ('strum', 'pick')]
        if x:
            out[f'{n} all'] = x
    hard = [r for r in rows if r['kind'] in ('power', 'riff')]
    plain = [r for r in rows if r['kind'] not in ('power', 'riff')]
    for n, x in (('all power', [r for r in hard if r['kind'] == 'power']), ('all riff', [r for r in hard if r['kind'] == 'riff']), ('all plain', plain), ('all', rows)):
        if x:
            out[n] = x
    return out


def table(rows):
    out = {}
    for g, x in groups(rows).items():
        o = {'songs': len(x), 'chords': sum(r['chords'] for r in x), 'minutes': sum(r['seconds'] for r in x) / 60}
        for m in MAIN + ('key', 'key~', 'late'):
            o[m] = spread([r.get(m) for r in x])
        bare = sum(r['bare'] for r in x)
        o['bare minutes'] = bare / 60
        o['of bare'] = {w: sum(r['how'].get(w, 0) * r['seconds'] for r in x) / bare for w in ('bare', 'fits', 'outside')} if bare else None
        o['outside'] = spread([r['how'].get('outside', 0) * r['seconds'] / r['bare'] for r in x if r['bare'] >= 10])
        o['fits'] = spread([r['how'].get('fits', 0) * r['seconds'] / r['bare'] for r in x if r['bare'] >= 10])
        o['outkey'] = pooled([r for r in x if r['over']], 'outkey', 'over')
        o['thin'] = spread([r['how'].get('thin', 0) for r in x])
        s = np.sum([r['sure'] for r in x], 0)
        o['sure'] = [(float(a / max(s[:, 0].sum(), 1e-9)), float(b / a) if a else None) for a, b in s]
        o['firm'] = o['sure'][3][1]
        for k in ('7th', 'slash'):
            a, b = np.sum([r['names'][k] for r in x], 0)
            o[k] = float(b / a) if a else None
            o[k + ' told'] = float(a)
        tempo = [r['tempo'] for r in x if r.get('tempo')]
        o['tempo'] = {k: tempo.count(k) / len(tempo) for k in ('right', 'double', 'half', 'other')} if tempo else None
        tune = [r['tune'] for r in x if r.get('tune') is not None]
        o['tune'] = float(np.mean([v <= 6 for v in tune])) if tune else None
        yes = [r for r in x if r['shown']]
        bad = [r for r in x if r['right'] < BAD]
        good = [r for r in x if r['right'] >= GOOD]
        o['shown'] = {
            'songs': len(yes), 'share': len(yes) / len(x), 'bad': sum(r['right'] < BAD for r in yes), 'bad share': sum(r['right'] < BAD for r in yes) / len(yes) if yes else 0.0, 'awful share': sum(r['right'] < AWFUL for r in yes) / len(yes) if yes else 0.0,
            'right': spread([r['right'] for r in yes]), 'least': min((r['right'] for r in yes), default=None), 'of the good': sum(r['shown'] for r in good) / len(good) if good else None, 'of the bad': sum(r['shown'] for r in bad) / len(bad) if bad else None,
        }
        out[g] = o
    return out


def pc(v):
    return '  –        ' if v is None else f'{100 * v[0]:3.0f} ({100 * v[1]:.0f}–{100 * v[2]:.0f})'.ljust(12) if isinstance(v, (tuple, list)) else f'{100 * v:3.0f}'


def tell(name, t):
    print(f'\n{name}\nshare in %, mean over songs, in brackets where 95 of 100 draws of the songs fall')
    print('  ' + ' ' * 26 + ''.join(m.ljust(12) for m in MAIN))
    for g, x in t.items():
        print(f"  {g.ljust(14)}{str(x['songs']).rjust(4)}{str(x['chords']).rjust(6)}  " + ''.join(pc(x[m]) for m in MAIN))
    print('  (songs, chords; `first` is the first exam\'s ~root+mm)\n\n  over power chords and bare roots, % of that time')
    for g, x in t.items():
        if x['of bare'] and x['bare minutes'] > 0.5:
            print(f"  {g.ljust(14)}{x['bare minutes']:5.1f} min   told bare {pc(x['of bare']['bare'])}   a third that fits {pc(x['of bare']['fits'])}   one from outside {pc(x['of bare']['outside'])}  a song: {pc(x['outside'])}  not in the key, as the first judge counted {pc(x['outkey'])}")
    a = t['all']
    print('\n  how sure, all songs: ' + '  '.join(f'told {w}: {100 * s:.0f}% of the time, right {pc(r)}' for w, (s, r) in zip(('under .7', '.7–.8', '.8–.9', '.9 up'), a['sure'])))
    print(f"  7ths told {a['7th told']:.0f} s, there in {pc(a['7th'])}; slash basses {a['slash told']:.0f} s, there in {pc(a['slash'])}; a third left out where one is played {pc(a['thin'])}")
    print(f"  key {pc(a['key'])} or its relative {pc(a['key~'])}; after a key change {pc(a['late'])}; tempo " + (', '.join(f'{k} {100 * v:.0f}' for k, v in a['tempo'].items()) if a['tempo'] else '–') + f"; tuning within 6 hundredths {pc(a['tune'])}")
    print('\n  shown? (under 70 is bad, 80 and up good)')
    for g, x in t.items():
        s = x['shown']
        maybe = f" (may be up to {100 * most(s['bad'], s['songs']):.0f} in 100)" if s['songs'] else ''
        print(f"  {g.ljust(14)}{s['songs']} of {x['songs']} shown, right {pc(s['right'])} least {pc(s['least'])}, bad ones among them {s['bad']}{maybe}; of the good songs {pc(s['of the good'])} shown, of the bad {pc(s['of the bad'])}")


# ---------------------------------------------------------------- the truth handed over, and guessers

def hand(kind):
    """A listener that knows. 'truth': the very chords. Others tell the power chords in some other way."""
    def f(t):
        out = []
        for c in t['chords']:
            if c['name'] == '?':
                continue
            n = c['name']
            if n != 'N' and not C.third(c['intervals']) and len(c['intervals']) == 2 and kind != 'truth':
                key = next(k for k in reversed(t['keys']) if k['t'] <= c['t'] + 1e-6) if t.get('keys') else {'tonic': t['scale'], 'minor': False} if t.get('scale') is not None else None
                r = C.NAMES[c['root']]
                if kind == 'major':
                    n = r
                elif kind == 'minor':
                    n = r + 'm'
                elif kind == 'key' and key:
                    n = r + ('' if (c['root'] + 4 - key['tonic']) % 12 in KEYNOTES[key['minor']] else 'm')
                elif kind == 'coin':
                    n = r + ('m' if hashlib.sha256(f"{t['id']}{c['t']}".encode()).digest()[0] % 2 else '')
            elif n != 'N' and kind == 'dodge':
                n = C.NAMES[c['root']] + '5'
            out.append({'t': c['t'], 'end': c['end'], 'chord': n, 'sure': 1.0})
        if kind == 'beat':  # the truth with every step under a second swallowed by the chord before it
            keep = []
            for c in out:
                if keep and c['end'] - c['t'] < 1.0:
                    keep[-1]['end'] = c['end']
                else:
                    keep.append(dict(c))
            out = keep
        k = t.get('keys')
        return packed({'chords': out, 'keys': k and [{'t': x['t'], 'key': C.NAMES[x['tonic']] + ('m' if x['minor'] else '')} for x in k], 'key': None if k or t.get('scale') is None else C.NAMES[t['scale']], 'bpm': t.get('bpm'), 'centsOff': t.get('cents')})
    return f


def packed(d):
    d['parts'] = [(c['t'], c['end'], R.freeze(C.parse(c['chord'])), c['sure']) for c in d['chords']]
    return d


def tonic_of(t):
    if t.get('key'):
        return t['key']['tonic'], t['key']['minor']
    if t.get('scale') is not None:
        return t['scale'], False
    return None


def guess(kind):
    def f(t):
        k = tonic_of(t)
        if not k:
            return None
        g = R.guess(kind)({'key': {'tonic': k[0], 'minor': k[1]}, 'duration': t['duration']})
        d = {'chords': [], 'key': C.NAMES[k[0]] + ('m' if k[1] else ''), 'show': True}
        d['parts'] = [(a, b, c, 1.0) for a, b, c in g['chords']]
        return d
    return f


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('folder')
    p.add_argument('outputs', nargs='?')
    p.add_argument('--songs', action='store_true')
    p.add_argument('--against', metavar='OTHERS')
    p.add_argument('--guess', action='store_true')
    p.add_argument('--sealed', action='store_true')
    p.add_argument('--marks', help='{"all riff/right": 0.75, ...}; what must be reached, and under "should" what is told when missed')
    p.add_argument('--odd', metavar='OUTPUTS', help='what was said of the wrong inputs (FOLDER/SIDE/odd.json)')
    p.add_argument('--json')
    a = p.parse_args()
    side = 'sealed' if a.sealed else 'open'
    marks = json.load(open(a.marks)) if a.marks else {}
    if a.sealed:
        if a.against or a.guess or a.songs:
            sys.exit('With --sealed only the totals are told, of one listener, against its marks.')
        if not marks or not a.outputs or not a.odd:
            sys.exit('The sealed part is scored once, with the wrong inputs (--odd), against marks written before (--marks).')
        h = hashlib.sha256()
        for o in (a.outputs, a.odd):
            for f in sorted(os.listdir(o)):
                if f.endswith('.json'):
                    h.update(f.encode() + open(f'{o}/{f}', 'rb').read())
        line = f"{time.strftime('%Y-%m-%d %H:%M:%S')}  outputs {a.outputs} sha256 {h.hexdigest()}  marks sha256 {hashlib.sha256(open(a.marks, 'rb').read()).hexdigest()}\n"
        with open(f'{a.folder}/sealed/opened.log', 'a') as f:
            f.write(line)
        print('Noted in sealed/opened.log:', line.strip())
    songs = load(a.folder, side)
    run = lambda f: [one(t, f(t)) for t in songs.values()]
    if a.guess:
        for name, f in (('the truth itself', hand('truth')), ('the truth, power chords told with the third the key has', hand('key')), ('the truth, power chords told major', hand('major')), ('the truth, power chords told with a third by coin', hand('coin')),
                        ('the right roots, every chord told as a power chord', hand('dodge')), ('the truth, steps under a second swallowed', hand('beat')),
                        ("always the key's chord", guess('key')), ("the key's four commonest chords in turn, 2 s each", guess('turn')), ('one of the four by luck, 2 s each', guess('luck'))):
            t = table(run(f))
            print(f'\n{name}')
            for g in ('all power', 'all riff', 'all plain', 'all'):
                if g in t:
                    print(f'  {g.ljust(10)}' + '  '.join(f'{m} {pc(t[g][m])}' for m in MAIN) + f"  outside {pc(t[g]['outside'])}")
    if a.outputs:
        rows = run(lambda t: read(f"{a.outputs}/{t['id']}.json"))
        missing = sum(not os.path.exists(f'{a.outputs}/{n}.json') for n in songs)
        t = table(rows)
        tell(os.path.basename(a.outputs.rstrip('/')) + (' (sealed)' if a.sealed else ''), t)
        if missing:
            print(f'  no output for {missing} of {len(songs)}: counted as nothing right')
        if a.songs:
            for r in rows:
                print(f"  {r['id'][:16].ljust(16)} {r['set'].ljust(6)} {r['kind'].ljust(6)} " + ' '.join(f"{m} {pc(r[m]).strip().rjust(3)}" for m in MAIN) + f"  outside {pc(r['how'].get('outside', 0) * r['seconds'] / r['bare'] if r['bare'] else None).strip().rjust(3)}  {'show' if r['shown'] else 'hide'}")
        if a.against:
            other = run(lambda t: read(f"{a.against}/{t['id']}.json"))
            print('\nbetter by, in points (and where 95 of 100 draws of the songs fall)')
            for g, x in groups([{**r, 'd': {m: r[m] - o[m] if r[m] is not None and o[m] is not None else None for m in MAIN}} for r, o in zip(rows, other)]).items():
                v = {m: spread([r['d'][m] for r in x]) for m in ('right', 'steps', 'tight', 'extra')}
                print(f'  {g.ljust(14)}{str(len(x)).rjust(4)}  ' + '  '.join(f'{m} {100 * q[0]:+.1f} ({100 * q[1]:+.1f} to {100 * q[2]:+.1f})' for m, q in v.items() if q))
        odd = None
        if a.odd:
            odd = {}
            for n, s in json.load(open(f'{a.folder}/{side}/odd.json')).items():
                d = read(f'{a.odd}/{n}.json')
                k = odd.setdefault(s['kind'], [0, 0, []])
                k[0] += 1
                if d is None or shown(d):  # one that wasn't heard can't be called well refused
                    k[1] += 1
                    k[2].append(n)
            print('\n  wrong inputs shown: ' + ', '.join(f'{k} {v[1]} of {v[0]}' for k, v in odd.items()) + ('' if a.sealed else '  ' + ' '.join(x for v in odd.values() for x in v[2])))
        if marks:
            for word, these in (('must', {k: v for k, v in marks.items() if k != 'should'}), ('should', marks.get('should', {}))):
                print(f'\n  {word}')
                for m, want in these.items():
                    v = number(t, odd, m)
                    low = m.split('/')[1] in LOW
                    print(f"  {'reached' if v is not None and (v <= want if low else v >= want) else 'NOT reached'}: {m} {'–' if v is None else format(v, '.3f')}, mark {'at most' if low else 'at least'} {want}")
        if a.json:
            json.dump({'table': t, 'songs': None if a.sealed else [{k: v for k, v in r.items()} for r in rows]}, open(a.json, 'w'), indent=1, default=float)


LOW = ('extra', 'outside', 'outkey', 'thin', 'bad share', 'awful share', 'odd', 'double')


def most(k, n):
    """k of n were bad: how many in a hundred it may be, with 95 to 5 (the exact binomial's upper end)."""
    from math import comb
    lo, hi = k / n, 1.0
    for _ in range(40):
        p = (lo + hi) / 2
        lo, hi = (p, hi) if sum(comb(n, i) * p ** i * (1 - p) ** (n - i) for i in range(k + 1)) > .05 else (lo, p)
    return hi


def number(t, odd, name):
    """'all riff/right', 'all/shown right', 'all/bad share', 'odd/odd/speech/drums' as in the marks file."""
    g, m = name.split('/')[:2]
    if g == 'odd':
        kinds = name.split('/')[2:]
        x = [v for k, v in (odd or {}).items() if not kinds or k in kinds]
        return sum(v[1] for v in x) if x else None
    if g not in t:
        return None
    x = t[g]
    if m in ('bad share', 'awful share', 'share', 'least', 'of the good'):
        return x['shown'][m]
    if m == 'shown right':
        return x['shown']['right'] and x['shown']['right'][0]
    if m in ('tempo', 'double'):
        return x['tempo'] and x['tempo']['right' if m == 'tempo' else 'double']
    if m == 'told bare':
        return x['of bare'] and x['of bare']['bare']
    v = x[m]
    return v[0] if isinstance(v, (tuple, list)) else v


if __name__ == '__main__':
    main()
