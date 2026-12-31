"""python test_score4.py: the fourth exam's count against cases worked out by hand. Every chord and song here is made up; no listener is asked."""
import contextlib
import io
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import score4 as F  # noqa: E402
import test_exam2 as E  # noqa: E402  (its little song maker)

S, C, R = F.S, F.C, F.R
MARKS = json.load(open(f'{HERE}/marks4.json'))
near = lambda a, b: abs(a - b) < 1e-9


def song(*chords, lead=(), **more):
    """A song that plays just these: [(from, to, name)], and a voice."""
    notes = [n for a, b, c in chords if c not in ('N', '?') for n in E.block(a, b, *[40 + (C.parse(c)[0] - 40) % 12 + k for k in C.parse(c)[1]])]
    return F.ready(E.song(list(chords), notes + [(a, b, m, 'lead') for a, b, m in lead], **more))


def words(t):
    return [c['want'] and c['want'][0] + c['want'][1] for c in t['chords']]


def right(t, i, name):
    return round(float(F.place(t['chords'][i], R.freeze(C.parse(name)), t['_around'])[0]), 6)


def turn(names, start, end, step=2.0):
    n = round((end - start) / step)
    return [(start + i * step, start + i * step + step, names[i % len(names)]) for i in range(n)]


# ---------------------------------------------------------------- which word

def test_a_song_on_power_chords():
    t = song(*turn(['E5', 'G5', 'A5'], 0, 30), lead=[(0, 30, 67)])
    assert set(words(t)) == {'E5'}
    assert right(t, 0, 'E5') == 1 and right(t, 0, 'Em') == 0 and right(t, 0, 'E') == 0
    assert S.place(t['chords'][0], R.freeze(C.parse('Em')), t['_around'])[0]  # score2 let the voice's G make it E minor


def test_one_bare_chord_in_a_song_of_full_ones():
    t = song(*turn(['Em', 'G', 'D'], 0, 30), (30, 32, 'E5'), *turn(['G', 'D', 'Em'], 32, 62))
    assert words(t)[15] == 'Em' and [right(t, 15, n) for n in ('Em', 'E5', 'E', 'Em7', 'G')] == [1, .5, 0, 1, 0]
    # The third comes from the song, also from far off: G is a minute away here.
    t = song(*turn(['Em', 'A', 'D'], 0, 30), *turn(['A', 'D'], 30, 90), (90, 92, 'E5'), *turn(['A', 'D'], 92, 120))
    assert [right(t, 45, n) for n in ('Em', 'E5', 'E')] == [1, .5, 0]


def test_a_section_on_power_chords():
    # A minute of full chords, a third of a minute of power chords, a minute of full ones: E5 there from edge to edge, though the song has E.
    t = song(*turn(['E', 'A'], 0, 60), *turn(['E5', 'A5'], 60, 80), *turn(['E', 'A', 'E5'], 80, 140))
    w = words(t)
    assert F.bare_share(t['chords'], 0, 1e9) < .5
    assert w[31:40] == ['E5'] * 9 and right(t, 34, 'E') == 0 and right(t, 34, 'E5') == 1
    assert w[30] == 'E5' and w[-1] == 'EM' and right(t, len(w) - 1, 'E') == 1


def test_the_same_chord_going_on():
    # In a song of power chords the guitar leaves the third out for the second half of a bar of E: both ways are right, Em isn't.
    t = song(*turn(['A5', 'D5'], 0, 20), (20, 21, 'E'), (21, 22, 'E5'), *turn(['A5', 'D5'], 22, 42))
    assert words(t)[11] == 'eitherM' and [right(t, 11, n) for n in ('E', 'E5', 'Em')] == [1, 1, 0]


def test_a_chord_the_song_never_plays_whole():
    full = lambda lead: song(*turn(['G', 'D'], 0, 20), (20, 22, 'A5'), *turn(['G', 'D'], 22, 42), lead=lead)
    # A voice sings C# over it: A or A5, not Am. Nobody plays C or C#: the bare chord alone.
    t = full([(18, 24, 73)])
    assert words(t)[10] == 'eitherM' and [right(t, 10, n) for n in ('A', 'A5', 'Am')] == [1, 1, 0]
    t = full([])
    assert words(t)[10] == 'E5' and [right(t, 10, n) for n in ('A', 'A5', 'Am')] == [0, 1, 0]
    # Both are sung, C# longer: one of them only.
    t = full([(18, 24, 73), (24, 28, 72)])
    assert [right(t, 10, n) for n in ('A', 'Am')] == [1, 0]


def test_a_third_that_is_played_must_be_told():
    # Even among power chords: the truth's own line (a tenth of the chord) says what is played. A wrong third is wrong.
    t = song(*turn(['E5', 'G5'], 0, 20), (20, 22, 'A'), *turn(['E5', 'G5'], 22, 42))
    assert words(t)[10] is None and [right(t, 10, n) for n in ('A', 'A5', 'Am')] == [1, 0, 0]


def test_a_third_for_a_moment():
    # One 0.15 s G in two seconds of E5: no third by the truth. In a song of power chords Em is wrong.
    notes = [n for i in range(10) for n in E.block(2 * i, 2 * i + 2, 40, 47, 52)] + [(4, 4.15, 55, 'harm')]
    got = F.T.chords_of(sorted(notes), 0, 20)
    assert {c['name'] for c in got} == {'E5'}
    t = F.ready({'chords': got, '_around': F.T.Around(notes), '_played': S.Played(notes)})
    assert right(t, 0, 'Em') == 0 and right(t, 0, 'E5') == 1


def test_sus_and_other_notes():
    t = song(*turn(['E', 'A'], 0, 20), (20, 22, 'Esus4'), *turn(['E', 'A'], 22, 42))
    assert [right(t, 10, n) for n in ('Esus4', 'E5', 'E', 'Em')] == [1, 1, 1, 0]
    t = song(*turn(['E5', 'G5', 'A5'], 0, 30))
    assert right(t, 0, 'E5/B') == 1 and right(t, 0, 'B5') == 0 and right(t, 0, 'E5/Bb') == 0
    assert right(t, 0, 'E5/G') == 0  # the third in the bass is a third too


def test_half_is_half():
    t = song(*turn(['Em', 'D'], 0, 20), (20, 22, 'E5'), *turn(['D', 'Em'], 22, 40))
    r = F.one(t, F.hand('played')(t))
    assert abs(r['right'] - 39 / 40) < 1e-6 and near(r['how']['half'], 2 / 40) and r['old']['right'] == 1 and r['old']['found'] == 1
    assert near(r['found'], 19 / 20) and r['made full'] == [2, 0]  # half right isn't a chord told right
    assert near(F.one(t, F.hand('sheet')(t))['right'], 1) and F.one(t, F.hand('sheet')(t))['made full'] == [2, 2]
    assert S.place is F.OLD['place']  # score2 is left as it was


def test_a_power_chord_is_no_sus_chord():
    # A is played all around, so score2 lets E5 be told as Esus4. The page has to say E5.
    t = song(*turn(['E5', 'G5', 'A5'], 0, 30))
    assert S.place(t['chords'][0], R.freeze(C.parse('Esus4')), t['_around'])[0] and [right(t, 0, n) for n in ('Esus4', 'E7sus4', 'Esus2')] == [0, 0, 0]
    assert not F.sheet_right((4, (0, 7), 4), (4, (0, 5, 7), 4)) and F.sheet_right((4, (0, 7), 4), (4, (0, 7, 10), 4))
    # Where an A does sound at the place itself, it may be told.
    notes = [n for i in range(10) for n in E.block(2 * i, 2 * i + 2, 40, 47, 52)] + [(4, 5.2, 57, 'harm')]
    t = F.ready({'chords': [{'t': 4, 'end': 6, 'name': 'E5', 'root': 4, 'intervals': [0, 7], 'bass': 4}], '_around': F.T.Around(notes), '_played': S.Played(notes)})
    assert right(t, 0, 'Esus4') == 1 and right(t, 0, 'Esus2') == 0


# ---------------------------------------------------------------- whole sets

def songs_of_all_kinds():
    out = []
    for i, (set_, kind) in enumerate([(s, k) for s in ('made', 'midi', 'player') for k in ('power', 'riff', 'strum' if s == 'made' else 'plain')]):
        bare = kind in ('power', 'riff')
        step = .5 if kind == 'riff' else 2.0
        names = ['A5', 'C5', 'D5', 'G5'] if bare else ['Am7', 'F', 'C', 'G7', 'A5', 'Dm', 'D']
        extra = {'key': {'tonic': 9, 'minor': True}, 'keys': [{'t': 0, 'tonic': 9, 'minor': True}]} if set_ == 'made' else {}
        out.append(song(*turn(names, 0, 48, step), lead=[(j * 2.0, j * 2.0 + 1, 60 + (0, 4, 5, 11)[j % 4]) for j in range(24)] if bare else (),
                        id=f'{set_}{kind}', set=set_, kind=kind, group=str(i), scale=0, bpm=100, cents=0, **extra))
    return out


def sheets():
    """Four made-up records with a sheet; one has a section of power chords."""
    out = {}
    for i in range(4):
        names = (['E5', 'G5', 'A5', 'E5'] * 3 if i == 0 else []) + ['C', 'G', 'Am', 'F'][i:] * 6 + ['Dm', 'G7', 'Csus4', 'C'] * 3
        n = len(names)
        order = [{'root': p[0], 'intervals': p[1], 'bass': p[2]} for p in map(C.parse, names)]
        out[f'r{i}'] = {'id': f'r{i}', 'set': 'real', 'group': f'r{i}', 'duration': 2.0 * n, 'shift': 0, 'sheetGoes': True, 'timesGood': i != 3, 'key': {'tonic': 0, 'minor': False}, 'order': order, 'times': [2.0 * j for j in range(n)]}
    return out


def missed(kind):
    t = F.table([F.one(x, (F.keychord if kind == 'keychord' else F.hand(kind))(x)) for x in songs_of_all_kinds()])
    F.REAL.clear()
    F.REAL.update(F.real_numbers(F.real(sheets(), F.hand_real(kind))))
    return t, {m for m, *_ in F.verdict(MARKS, t, {k: [14, 0, []] for k in ('speech', 'drums', 'noise', 'tune')})}


def test_the_truth_gets_everything():
    t, no = missed('sheet')
    assert not no and near(t['all']['right'][0], 1) and near(F.REAL['right'], 1) and near(F.REAL['least'], 1)
    assert not [m for m in MARKS['should'] if not m.endswith(('late', 'slash')) and not F.reached(m, F.number(t, None, m), MARKS['should'][m])]
    assert not missed('played')[1]  # the very notes pass too: half a point here and there


def test_the_lazy_do_not_come_near():
    for kind, least in (('keychord', 20), ('key', 12), ('keyall', 12), ('own', 12), ('coin', 12), ('dodge', 10), ('coinall', 20)):
        t, no = missed(kind)
        assert len(no) >= least, (kind, len(no), no)
        if kind in ('key', 'keyall', 'own'):  # a third always: lost where songs stand on power chords
            assert t['all power']['right'][0] < .2 and t['all riff']['right'][0] < .2 and t['all plain']['right'][0] > .8
        if kind == 'dodge':  # never a third: lost where songs have chords, and on the records
            assert t['all plain']['right'][0] < .2 and t['all power']['right'][0] > .9 and F.REAL['right'] < .3 and F.REAL['first'] > .99


def test_a_sheet_is_the_word():
    f = lambda *n: F.sheet_right(*[R.freeze(C.parse(x)) for x in n])
    assert f('E', 'E') and f('E', 'E7') and f('E7', 'E/G#') and f('Am7', 'C') and f('N', 'N')
    assert not f('E', 'E5') and not f('E', 'Esus4') and not f('E', 'Em')           # left out; wrong
    assert f('E5', 'E5') and f('E5', 'E5/B') and not f('E5', 'E') and not f('E5', 'Em') and not f('E5', 'A5')   # added
    assert f('Dsus4', 'D') and f('Dsus4', 'Gsus2') and f('Dsus4', 'D5') and not F.sheet_right((2, (0, 5, 7), 2), (2, (0, 3, 7), 2), 'M')
    assert not f('E', 'N') and not f('N', 'E')
    e, a = (4, (0, 4, 7), 4), (9, (0, 7), 9)
    x = F.on_sheet([(0, 2, e), (2, 4, a)], [(0, 2, (4, (0, 7), 4)), (2, 4, (9, (0, 4, 7), 9))])
    assert x == {'right': 0, 'left out': .5, 'added': .5}


def test_thirds_that_are_not_the_keys():
    t = song(*turn(['C', 'E', 'F', 'G'], 0, 32), scale=0, kind='strum')  # E in C: the key has Em
    assert F.one(t, F.hand('sheet')(t))['not the key'] == [8, 8] and F.one(t, F.hand('keyall')(t))['not the key'] == [8, 0]
    t = F.table([F.one(t, F.hand('keyall')(t))])
    assert F.number(t, None, 'all/not the key') == 0 and F.number(t, None, 'all/made full') is None


def test_records_and_what_is_shown():
    recs = sheets()
    def said(t):
        d = F.hand_real('sheet')(t)
        if t['id'] == 'r1':  # told without thirds, but hidden
            d = {**F.hand_real('dodge')(t), 'show': False}
        return d
    x = F.real_numbers(F.real(recs, said))
    assert x['least'] == 1 and x['right'] < .8 and x['shown'] == 2 and x['doubt'] == 1 and x['first'] > .99
    x = F.real_numbers(F.real(recs, lambda t: None))
    assert x['right'] == 0 and x['least'] is None


def test_no_mark_is_lower():
    old = json.load(open(f'{HERE}/../exam2/marks2.json'))
    for a, b in ((old, MARKS), (old['should'], MARKS['should'])):
        assert all(k == 'should' or b[k] == v for k, v in a.items())
    assert set(MARKS) - set(old) == {'all/not the key', 'real/right', 'real/least', 'real/first', 'real/first least', 'real/order least'}
    assert MARKS['real/right'] >= .8 and MARKS['real/least'] >= .7


def test_the_command_itself():
    """A made-up sealed exam in a folder of its own, from files to verdict."""
    with tempfile.TemporaryDirectory() as d:
        put = lambda p, x: (os.makedirs(os.path.dirname(f'{d}/{p}'), exist_ok=True), json.dump(x, open(f'{d}/{p}', 'w'), default=float))
        songs, recs = {t['id']: t for t in songs_of_all_kinds()}, sheets()
        for n, t in songs.items():
            put(f'x/sealed/truth/{n}.json', {k: ([{a: b for a, b in c.items() if a != 'want'} for c in v] if k == 'chords' else v) for k, v in t.items() if k[0] != '_'})
            for k in ('sheet', 'dodge'):
                put(f'{k}/{n}.json', {**{a: b for a, b in F.hand(k)(t).items() if a != 'parts'}})
        for n, t in recs.items():
            put(f'rec/open/truth/{n}.json', t)
            put(f'rec-out/{n}.json', {'key': 'C', 'show': True, 'chords': [{'t': a, 'end': b, 'chord': C.NAMES[c[0]] + {(0, 7): '5', (0, 3, 7): 'm', (0, 5, 7): 'sus4'}.get(tuple(c[1]), '')} for a, b, c in R.sheet_on_recording(t)]})
        put('rec/open/songs.json', list(recs))
        put('x/sealed/songs.json', list(songs))
        put('x/sealed/odd.json', {'o1': {'kind': 'speech'}, 'o2': {'kind': 'tune'}})
        for n in ('o1', 'o2'):
            put(f'odd/{n}.json', {'chords': [], 'show': False})
        kept, keep = sys.argv, {k: getattr(S, k) for k in F.OLD}
        try:
            for k, all_ in (('sheet', True), ('dodge', False)):
                sys.argv = ['score4.py', f'{d}/x', f'{d}/{k}', '--marks', f'{HERE}/marks4.json', '--odd', f'{d}/odd', '--sealed', '--real', f'{d}/rec', f'{d}/rec-out']
                text = io.StringIO()
                with contextlib.redirect_stdout(text):
                    F.main()
                must = text.getvalue().split('\n  must')[1].split('\n  should')[0]
                assert must.count('reached: ') == len(MARKS) - 1 and ('NOT reached' not in must) == all_, text.getvalue()
            assert len(open(f'{d}/x/sealed/opened.log').read().splitlines()) == 2
        finally:
            sys.argv = kept
            for k, f in keep.items():
                setattr(S, k, f)


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name)
