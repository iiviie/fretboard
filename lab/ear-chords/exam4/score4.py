"""
The fourth exam's count: is it the chord a sheet would write? (../DECISION.md; MARKS4.txt says every rule and why.) Everything that isn't
said here is ../exam2/score2.py, by import: its truth, its kinds, its marks, its way of drawing songs. What score2 says is told beside it.

    python score4.py FOLDER OUTPUTS --marks marks4.json --odd ODD [--real RECORDS REAL_OUTPUTS]             open songs
    python score4.py FOLDER OUTPUTS --marks marks4.json --odd ODD --real RECORDS REAL_OUTPUTS --sealed      the sealed songs, once
    python score4.py --guess FOLDER/SIDE [FOLDER/SIDE ...] --marks marks4.json [--real RECORDS]             what the truth gets, and the lazy

FOLDER, OUTPUTS and score2's other words (--songs, --against, --json) are as in score2.py. RECORDS is the first exam's folder: the real
records with a person's sheet, of both its sides. No --real: the marks for real records are NOT reached.
"""
import argparse
import hashlib
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(HERE), 'exam2'), os.path.dirname(HERE)]
import score2 as S  # noqa: E402

C, R, T = S.C, S.R, S.T
BUILT = 0.5        # of the chords' time: the larger half
HALF = 0.4999999   # the bare chord where the full one is wanted: a hair under half, so that such a chord isn't one "told right for half its time"
OLD = {k: getattr(S, k) for k in ('place', 'one', 'load', 'table', 'number')}
REAL = {}          # what --real gave: {'right': ..., 'least': ..., ...}
LAST = {}          # the last table, by score2's count
NOW = {}           # and by this one


# ---------------------------------------------------------------- what a sheet would write where no third is played

def is_bare(c):
    """A power chord or a bare root."""
    return c['name'] not in ('N', '?') and set(c['intervals']) <= {0, 7}


def bare_share(chords, a, b):
    """Of the time with a (settled) chord between a and b, how much is power chords and bare roots."""
    all_ = bare = 0.0
    for c in chords:
        d = min(b, c['end']) - max(a, c['t'])
        if d > 0 and c['name'] not in ('N', '?'):
            all_ += d
            bare += d * is_bare(c)
    return bare / all_ if all_ else 0.0


def touching(chords, i):
    """The third of the same root right before (or else right after) with nothing between: the same chord going on."""
    for step in (-1, 1):
        j = i + step
        while 0 <= j < len(chords) and chords[j].get('root') == chords[i]['root']:
            k = C.third(chords[j]['intervals'])
            if k:
                return k
            j += step
    return ''


def same_root(chords, i):
    """The third the song plays on this root, by the longer time: within score2's 10 s of the place, or else anywhere."""
    c = chords[i]
    for a, b in ((c['t'] - T.WINDOW, c['end'] + T.WINDOW), (0.0, np.inf)):
        held = {'M': 0.0, 'm': 0.0}
        for x in chords:
            if x.get('root') == c['root'] and C.third(x['intervals']):
                held[C.third(x['intervals'])] += max(0.0, min(b, x['end']) - max(a, x['t']))
        if held['M'] != held['m']:
            return max(held, key=held.get)
    return ''


def nearby(c, around):
    """The third that is played around the place by whatever part, as score2 asks it; the one heard longer, should both be."""
    r = c['root']
    fit = [n for n, k, o in (('M', 4, 3), ('m', 3, 4)) if around.plays((r + k) % 12, c['t'], c['end'], (r + o) % 12)]
    if len(fit) == 2:
        for w in (around.window(c['t'], c['end']), around.all):
            if w[(r + 4) % 12] != w[(r + 3) % 12]:
                return 'M' if w[(r + 4) % 12] > w[(r + 3) % 12] else 'm'
        return ''
    return fit[0] if fit else ''


def wanted(chords, around, limit=BUILT):
    """For every chord without a third what a sheet writes: (word, the song's own third). None for the rest: score2 stands.
         'E5'      only the bare chord is right
         'E'       the full chord is right, the bare one half
         'either'  both are right"""
    song = bare_share(chords, 0.0, np.inf) >= limit
    out = []
    for i, c in enumerate(chords):
        if c['name'] in ('N', '?') or C.third(c['intervals']):
            out.append(None)
            continue
        on, own = touching(chords, i), same_root(chords, i)
        third = on or own or nearby(c, around)
        if not is_bare(c):
            out.append(('either' if third else 'E5', third))                       # sus
        elif song or bare_share(chords, c['t'] - T.WINDOW, c['end'] + T.WINDOW) >= limit:
            out.append(('either', on) if on else ('E5', ''))                       # built on power chords
        elif on or own:
            out.append(('E', third))
        else:
            out.append(('either' if third else 'E5', third))
    return out


def place(c, s, around):
    """(how right, 0 to 1; how) of the told chord s at the truth's chord c: score2's word, but over a chord without a third the sheet's."""
    ok, way = OLD['place'](c, s, around)
    if not c.get('want') or s is None or s[0] != c['root']:
        return ok, way
    word, own = c['want']
    r = c['root']
    told = {k for k in (3, 4) if k in s[1] or s[2] == (r + k) % 12}
    rest = (r, tuple(k for k in s[1] if k not in (3, 4)), r if (s[2] - r) % 12 in (3, 4) else s[2])
    fine, way = OLD['place'](c, rest, around)
    if not fine:
        return False, 'outside'
    if not told and any(k in s[1] and k not in c['intervals'] and k not in c['there'] for k in (2, 5)):
        return False, 'outside'                                                    # E5 told as Esus4, and nobody plays the A there
    if not told:
        return (HALF, 'half') if word == 'E' else (True, way)
    return (True, 'fits') if word != 'E5' and told == {4 if own == 'M' else 3} else (False, 'outside')


# ---------------------------------------------------------------- score2 with that put in

def ready(t):
    for c, w in zip(t['chords'], wanted(t['chords'], t['_around'])):
        c['want'] = w
        if w:  # what the chord parts and the bass play over the root at the place itself, a tenth of its time and more
            c['there'] = [k for k in range(12) if t['_played'].there((c['root'] + k) % 12, c['t'], c['end'])]
    return t


def load(folder, side):
    return {n: ready(t) for n, t in OLD['load'](folder, side).items()}


def one(t, d):
    before = S.place
    try:
        S.place = OLD['place']
        old = OLD['one'](t, d)
        S.place = place
        row = OLD['one'](t, d)
    finally:
        S.place = before
    row['old'] = old
    row['asked bare'] = sum(c['end'] - c['t'] for c in t['chords'] if c.get('want') and c['want'][0] != 'E')
    row['not the key'] = [0.0, 0.0]  # thirds that are played and aren't the key's: seconds, and seconds told right
    row['made full'] = [0.0, 0.0]    # bare, but a sheet has the full chord: seconds, and seconds told so
    for a, b, c, s, *_ in S.walk(t['chords'], d['parts'] if d else []):
        if c.get('want') and c['want'][0] == 'E':
            row['made full'][0] += b - a
            row['made full'][1] += (b - a) * (place(c, s, t['_around'])[0] == 1)
        if c['name'] != 'N' and C.third(c['intervals']) not in ('', keys_third(t, a, c['root']) or 'M'):
            row['not the key'][0] += b - a
            row['not the key'][1] += (b - a) * bool(place(c, s, t['_around'])[0])
    return row


def table(rows):
    out = OLD['table'](rows)
    for g, x in S.groups(rows).items():
        asked = sum(r['asked bare'] for r in x)
        if out[g]['of bare']:
            out[g]['of bare']['half'] = sum(r['how'].get('half', 0) * r['seconds'] for r in x) / sum(r['bare'] for r in x)
        for k in ('not the key', 'made full'):
            x_, y_ = np.sum([r[k] for r in x], 0)
            out[g][k] = (float(x_), float(y_ / x_) if x_ else None)
        out[g]['told bare'] = sum(r['how'].get('bare', 0) * r['seconds'] for r in x) / asked if asked else None
    NOW.clear()
    NOW.update(out)
    LAST.clear()
    LAST.update(OLD['table']([r['old'] for r in rows]))
    return out


def number(t, odd, name):
    g, m = name.split('/')[:2]
    if g == 'real':
        return REAL.get(m)
    if m == 'told bare':
        return t[g].get('told bare') if g in t else None
    if m in ('not the key', 'made full'):
        return t[g][m][1] if g in t else None
    return OLD['number'](t, odd, name)


def put_in():
    S.load, S.one, S.table, S.number = load, one, table, number


# ---------------------------------------------------------------- real records: the sheet is the word

def records(folder):
    out = {}
    for side in ('open', 'sealed'):
        if os.path.exists(f'{folder}/{side}/songs.json'):
            out.update({n: t for n, t in R.load(folder, side).items() if t['set'] == 'real' and t['sheetGoes']})
    return out


def sheet_right(c, s, own=''):
    """Is told s what the sheet's c says? own: the third the sheet itself has on that root elsewhere (asked of sus chords only)."""
    if c is None or s is None:
        return c is s
    t, u = C.third(c[1]), C.third(s[1])
    if t:
        return bool(R.match(c, s)[3]) and (bool(u) or S.same(c, s))
    if set(c[1]) <= {0, 7}:
        return c[0] == s[0] and not u and not {2, 5} & set(s[1])
    if c[0] == s[0]:
        return not u or not own or u == own
    return S.same(c, s)


def on_sheet(sheet, parts):
    """{'right', 'left out', 'added'}: shares of the time the sheet covers."""
    held = {}
    for a, b, c in sheet:
        if c and C.third(c[1]):
            held.setdefault(c[0], {'M': 0.0, 'm': 0.0})[C.third(c[1])] += b - a
    own = {r: max(h, key=h.get) for r, h in held.items() if h['M'] != h['m']}
    truth = [{'t': a, 'end': b, 'name': 'N' if c is None else 'x', 'c': c} for a, b, c in sheet]
    total = right = out = more = 0.0
    for a, b, x, s, *_ in S.walk(truth, parts):
        c, w = x['c'], b - a
        ok = sheet_right(c, s, own.get(c[0], '') if c else '')
        total, right = total + w, right + w * ok
        if not ok and c and s and R.match(c, s)[3]:
            t, u = C.third(c[1]), C.third(s[1])
            out += w * (bool(t) and not u)
            more += w * (not t and bool(u))
    total = max(total, 1e-9)
    return {'right': right / total, 'left out': out / total, 'added': more / total}


def real(songs, said):
    """[row a record], by both counts. said(t): what S.read gives, or None."""
    outs = {n: said(t) for n, t in songs.items()}
    old = R.score(songs, lambda t: None if outs[t['id']] is None else {'key': None, 'chords': [p[:3] for p in outs[t['id']]['parts']]})
    rows = []
    for n, t in songs.items():
        parts = [p[:3] for p in outs[n]['parts']] if outs[n] else []
        rows.append({'id': n, 'timed': t['timesGood'], 'shown': S.shown(outs[n]), 'first': old[n]['time']['~root+mm'], 'hit': old[n]['time']['hit'], 'extra': old[n]['time']['extra'], 'order': old[n]['loose']['lay'], **on_sheet(R.sheet_on_recording(t), parts)})
    return rows


def real_numbers(rows):
    timed = [r for r in rows if r['timed']]
    if not timed:
        return {}
    mean = lambda k: S.spread([r[k] for r in timed])
    x = {k: mean(k)[0] for k in ('right', 'first', 'hit', 'extra', 'left out', 'added')}
    yes = [r for r in timed if r['shown']]
    x['least'] = min((r['right'] for r in yes), default=None)
    x['first least'] = min((r['first'] for r in yes), default=None)
    x['order least'] = min((r['order'] for r in rows if r['shown'] and not r['timed']), default=1.0)  # none shown: none wrong
    x['ranges'] = {k: mean(k) for k in ('right', 'first')}
    x['songs'], x['shown'], x['doubt'] = len(timed), len(yes), sum(r['shown'] and not r['timed'] for r in rows)
    return x


def tell_real(x):
    if x:
        print(f"\n  real records against their sheets: {x['songs']} with times, right {S.pc(x['ranges']['right'])}(third left out {S.pc(x['left out'])}, added {S.pc(x['added'])}); by the first exam's count {S.pc(x['ranges']['first'])}"
              f"\n  {x['shown']} of them shown, the least right {S.pc(x['least'])} (old count {S.pc(x['first least'])}); {x['doubt']} more shown whose times are in doubt")


# ---------------------------------------------------------------- the truth handed over, and the lazy

def key_at(t, at):
    """(tonic, minor?) at a time; where nobody says it, the major scale that holds most of what sounds."""
    if t.get('keys'):
        k = next(k for k in reversed(t['keys']) if k['t'] <= at + 1e-6)
        return k['tonic'], k['minor']
    if t.get('key'):
        return t['key']['tonic'], t['key']['minor']
    if t.get('scale') is not None:
        return t['scale'], False
    w = t['_around'].all
    return int(np.argmax([sum(w[(k + s) % 12] for s in T.SCALE) for k in range(12)])), False


def keys_third(t, at, root):
    tonic, minor = key_at(t, at)
    return '' if (root + 4 - tonic) % 12 in S.KEYNOTES[minor] else 'm'


LAZY = {
    'sheet': 'the truth: what a sheet would write',
    'played': 'the very notes, as score2 has them',
    'own': "the truth, but the song's own third over every power chord",
    'key': "the truth, but the key's third over every power chord",
    'coin': 'the truth, but a third by coin over every power chord',
    'keyall': "the right roots, every third the key's",
    'dodge': 'the right roots, every third left out',
    'coinall': 'the right roots, every third by coin',
}


def hand(kind):
    """A listener that knows roots and times and is lazy about thirds."""
    def f(t):
        out = []
        for i, c in enumerate(t['chords']):
            n = c['name']
            if n == '?':
                continue
            if n != 'N':
                r, bare = C.NAMES[c['root']], is_bare(c)
                coin = 'm' if hashlib.sha256(f"{t['id']}{c['t']}".encode()).digest()[0] % 2 else ''
                word, own = c['want'] or ('', '')
                own = own or nearby(c, t['_around'])
                if kind == 'sheet' and word == 'E' or kind == 'own' and bare and own:
                    n = r + ('m' if own == 'm' else '')
                elif kind == 'key' and bare or kind == 'keyall':
                    n = r + keys_third(t, c['t'], c['root'])
                elif kind == 'coin' and bare or kind == 'coinall':
                    n = r + coin
                elif kind == 'dodge':
                    n = r + '5'
            out.append({'t': c['t'], 'end': c['end'], 'chord': n, 'sure': 1.0})
        return with_rest(t, out)
    return f


def with_rest(t, out):
    k = t.get('keys')
    return S.packed({'chords': out, 'show': True, 'bpm': t.get('bpm'), 'centsOff': t.get('cents'), 'keys': k and [{'t': x['t'], 'key': C.NAMES[x['tonic']] + ('m' if x['minor'] else '')} for x in k], 'key': None if k or t.get('scale') is None else C.NAMES[t['scale']]})


def keychord(t):
    tonic, minor = key_at(t, 0)
    return with_rest(t, [{'t': 0.0, 'end': t['duration'], 'chord': C.NAMES[tonic] + ('m' if minor else ''), 'sure': 1.0}])


def hand_real(kind):
    """The same for a record: the sheet with its thirds treated so."""
    def f(t):
        k, out = t['key'], []
        for i, (a, b, c) in enumerate(R.sheet_on_recording(t)):
            if c is not None and kind != 'sheet' and kind != 'played':
                bare = set(c[1]) <= {0, 7}
                up = () if kind == 'dodge' else (3,) if (keys_third({'key': k}, a, c[0]) if kind.startswith('key') else hashlib.sha256(f"{t['id']}{a}".encode()).digest()[0] % 2) else (4,)
                if bare or kind in ('keyall', 'dodge', 'coinall'):
                    c = (c[0], (0, *up, 7), c[0])
            out.append((a, b, c, 1.0))
        if kind == 'keychord':
            out = [(0.0, t['duration'], (k['tonic'], (0, 3 if k['minor'] else 4, 7), k['tonic']), 1.0)]
        return {'parts': out, 'show': True, 'chords': []}
    return f


def reached(name, v, want):
    return v is not None and (v <= want if name.split('/')[1] in S.LOW else v >= want)


def verdict(marks, t, odd=None):
    """[(mark, number, wanted)] of the MUST marks not reached."""
    return [(m, v, w) for m, w in marks.items() if m != 'should' for v in [number(t, odd, m)] if not reached(m, v, w)]


def guess(folders, marks, real_folder):
    songs = {}
    for f in folders:
        songs.update({f'{f}:{n}': t for n, t in load(*os.path.split(f.rstrip('/'))).items()})
    recs = records(real_folder) if real_folder else {}
    no_odd = {k: [14, 0, []] for k in ('speech', 'drums', 'noise', 'tune')}  # as if every wrong input had been refused
    for kind, name in [*LAZY.items(), ('keychord', "always the key's chord")]:
        t = table([one(x, (keychord if kind == 'keychord' else hand(kind))(x)) for x in songs.values()])
        REAL.clear()
        if recs and kind != 'own':
            REAL.update(real_numbers(real(recs, hand_real(kind))))
        print(f'\n{name}')
        for g in ('all power', 'all riff', 'all plain', 'all'):
            if g in t:
                print(f"  {g.ljust(10)} right {S.pc(t[g]['right'])} by score2 {S.pc(LAST[g]['right'])} found {S.pc(t[g]['found'])} outside {S.pc(t[g]['outside'])} bad {t[g]['shown']['bad']} of {t[g]['songs']}")
        print(f"  thirds that are played and aren't the key's: {t['all']['not the key'][0] / 60:.0f} min, told right {S.pc(t['all']['not the key'][1])}")
        if REAL:
            print(f"  real records right {S.pc(REAL['ranges']['right'])} by the first exam's count {S.pc(REAL['ranges']['first'])} the least {S.pc(REAL['least'])}")
        if marks:
            asked = {m: w for m, w in marks.items() if m != 'should' and (REAL or not m.startswith('real/'))}
            no = verdict(asked, t, no_odd)
            print(f"  MUST marks not reached: {len(no)} of {len(asked)}: " + ', '.join(f"{m} {'–' if v is None else format(v, '.3f')} ({w})" for m, v, w in no))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter, allow_abbrev=False)
    p.add_argument('--guess', nargs='+', metavar='FOLDER/SIDE')
    p.add_argument('--real', nargs='+', metavar='FOLDER')
    p.add_argument('--marks')
    a, rest = p.parse_known_args()
    marks = json.load(open(a.marks)) if a.marks else {}
    if a.guess:
        return guess(a.guess, marks, a.real and a.real[0])
    if a.real:
        if len(a.real) != 2:
            p.error('--real RECORDS REAL_OUTPUTS')
        recs = records(a.real[0])
        rows = real(recs, lambda t: S.read(f"{a.real[1]}/{t['id']}.json"))
        REAL.update(real_numbers(rows))
        h = hashlib.sha256()
        for n in sorted(recs):
            f = f'{a.real[1]}/{n}.json'
            h.update(n.encode() + (open(f, 'rb').read() if os.path.exists(f) else b''))
        print(f'  outputs for the real records: {a.real[1]} sha256 {h.hexdigest()}')
        tell_real(REAL)
        gone = sum(not os.path.exists(f'{a.real[1]}/{n}.json') for n in recs)
        if gone:
            print(f'  no output for {gone} of {len(recs)} records: counted as nothing right')
    put_in()
    sys.argv = [sys.argv[0], *rest, *(['--marks', a.marks] if a.marks else [])]
    LAST.clear()
    S.main()
    if NOW:
        x = NOW['all']
        print(f"\n  behind the marks: thirds that are played and aren't the key's {x['not the key'][0] / 60:.1f} min, told right {S.pc(x['not the key'][1])} (asked); full chords over a bare place that wants one {x['made full'][0] / 60:.1f} min, told {S.pc(x['made full'][1])}; the bare chord where a sheet has the full one, of all time without a third, {S.pc(x['of bare'] and x['of bare']['half'])}")
        for g, w in (('all power', 'power-chord'), ('all riff', 'riff')):
            if g in NOW and not NOW[g]['shown']['songs']:
                print(f'  NO {w} song is shown: the marks for shown ones are reached by hiding, and nobody may say that such songs work')
    if marks and LAST:
        print("\n  beside it, by score2's count (told, not asked)")
        for m in marks:
            if m not in ('should', 'all/not the key') and m.split('/')[0] not in ('real', 'odd'):
                v = OLD['number'](LAST, None, m)
                print(f"  {'reached' if reached(m, v, marks[m]) else 'NOT reached'}: {m} {'–' if v is None else format(v, '.3f')}")


if __name__ == '__main__':
    main()
