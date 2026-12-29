"""python test_exam2.py: the second exam's truth and score against cases worked out by hand. Every chord and tune here is made up."""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import notes as T  # noqa: E402
import score2 as S  # noqa: E402

E2, A2 = 40, 45


def block(a, b, *pitches, role='harm'):
    return [(a, b, m, role) for m in pitches]


def names(notes, end, start=0.0):
    return [(round(c['t'], 2), round(c['end'], 2), c['name']) for c in T.chords_of(sorted(notes), start, end)]


# ---------------------------------------------------------------- the truth from notes

def test_power_chords_stay_bare():
    n = block(0, 2, E2, E2 + 7, E2 + 12) + block(2, 4, E2 + 3, E2 + 10, E2 + 15) + block(0, 2, 28, role='bass') + block(2, 4, 31, role='bass')
    assert names(n, 4) == [(0, 2, 'E5'), (2, 4, 'G5')]
    # A voice singing the third over it makes no chord of it.
    assert names(n + block(0, 2, 67, role='lead'), 4) == [(0, 2, 'E5'), (2, 4, 'G5')]
    # A second guitar playing the third does.
    assert names(n + block(0, 2, 55), 4)[0] == (0, 2, 'Em')


def test_a_riff_of_a_third_of_a_second():
    n, t = [], 0.0
    for k, d in ((0, .33), (3, .33), (5, .66), (0, .33), (3, .33), (6, .16), (5, .5)):
        n += block(t, t + d, E2 + k, E2 + k + 7)
        t += d
    assert [x[2] for x in names(n, t)] == ['E5', 'G5', 'A5', 'E5', 'G5', 'Bb5', 'A5']


def test_a_picked_chord_is_one_chord():
    n = [(i * .25, i * .25 + .3, m, 'harm') for i, m in enumerate([45, 57, 60, 64, 45, 64, 60, 57, 41, 57, 60, 65, 41, 65, 60, 57])]
    assert names(n, 4) == [(0, 2, 'Am'), (2, 4, 'F')]
    # The same with a passing note for a quarter of a second.
    n[5] = (1.25, 1.5, 62, 'harm')
    assert [x[2] for x in names(n, 4)] == ['Am', 'F']


def test_names_that_hang_on_the_bass():
    up = lambda bass: block(0, 2, 57, 60, 64, 67) + block(0, 2, bass, role='bass')
    assert names(up(33), 2)[0][2] == 'Am7' and names(up(36), 2)[0][2] == 'C6'
    assert names(block(0, 2, 55, 60, 64) + block(0, 2, 28, role='bass'), 2)[0][2] == 'C/E'
    assert names(block(0, 2, 50, 57, 62, 67), 2)[0][2] == 'Dsus4'


def test_no_chord_and_not_settled():
    n = block(0, 2, 48, 52, 55) + block(6, 8, 48, 52, 55)
    assert names(n, 8) == [(0, 2, 'C'), (2, 2.5, '?'), (2.5, 6, 'N'), (6, 8, 'C')]
    # A rest of a second belongs to the chord before it.
    assert names(block(0, 1, 48, 52, 55) + block(2, 3, 53, 57, 60), 3) == [(0, 2, 'C'), (2, 3, 'F')]
    # A tune in single notes, guitar and bass together: nobody's chord. One note held is its root.
    tune = [(i * .4, i * .4 + .4, m, 'harm') for i, m in enumerate([40, 43, 45, 46, 45, 43])] + [(i * .4, i * .4 + .4, m - 12, 'bass') for i, m in enumerate([40, 43, 45, 46, 45, 43])]
    assert {x[2] for x in names(tune, 2.4)} == {'?'}
    assert names(block(0, 3, 40) + block(0, 3, 28, role='bass'), 3)[0][2] == 'E5'
    assert names([], 3) == [(0, 3, 'N')]


# ---------------------------------------------------------------- what is played around

def song(chords, notes, **more):
    end = chords[-1][1]
    t = {'id': 'x', 'set': 'made', 'kind': 'power', 'group': 'x', 'duration': end, 'beatsPerBar': 4, 'notes': notes, 'chords': [], **more}
    for a, b, n in chords:
        p = S.C.parse(n) if n != '?' else None
        t['chords'].append({'t': a, 'end': b, 'name': n, **({'root': p[0], 'intervals': p[1], 'bass': p[2]} if p else {})})
    t['_around'], t['_played'] = T.Around(notes), S.Played([x for x in notes if x[3] != 'lead'])
    return t


def said(*chords, **more):
    return S.packed({'chords': [{'t': a, 'end': b, 'chord': n, 'sure': 1.0} for a, b, n in chords], **more})


def test_the_third_over_a_power_chord():
    # E5 for two seconds, then G5: B is played with G, G itself too, so Em fits and E does not. A (its C or C#) is nowhere.
    notes = block(0, 2, 40, 47) + block(2, 4, 43, 50) + block(4, 6, 45, 52)
    t = song([(0, 2, 'E5'), (2, 4, 'G5'), (4, 6, 'A5')], notes)
    how = lambda *c: S.one(t, said(*c))
    r = how((0, 2, 'E5'), (2, 4, 'G5'), (4, 6, 'A5'))
    assert r['right'] == 1 and r['how'] == {'bare': 1.0} and r['found'] == 1
    r = how((0, 2, 'Em'), (2, 4, 'G'), (4, 6, 'A5'))
    assert abs(r['right'] - 1) < 1e-9 and abs(r['how']['fits'] - 2 / 3) < 1e-9
    r = how((0, 2, 'E'), (2, 4, 'Gm'), (4, 6, 'Am'))
    assert r['right'] == 0 and abs(r['how']['outside'] - 1) < 1e-9 and r['first'] == 1  # the first exam gave this full marks
    # A 7th nobody plays is as wrong as a third nobody plays; one that is played fits.
    assert S.place(t['chords'][0], S.R.freeze(S.C.parse('E7')), t['_around']) == (False, 'outside')
    assert S.place(t['chords'][0], S.R.freeze(S.C.parse('Em7')), t['_around']) == (True, 'fits')
    assert S.place(t['chords'][0], S.R.freeze(S.C.parse('Edim')), t['_around']) == (False, 'outside')
    assert S.place(t['chords'][0], S.R.freeze(S.C.parse('B5')), t['_around']) == (False, 'other')


def test_both_thirds_around():
    # G for a moment against G# for long: E minor doesn't pass on a slip.
    a = T.Around([(0, 10, 56, 'lead'), (10, 10.4, 55, 'lead'), (0, 10, 40, 'harm')])
    assert a.plays(8, 0, 10, 7) and not a.plays(7, 0, 10, 8)
    a = T.Around([(0, 5, 56, 'lead'), (5, 9, 55, 'lead'), (0, 10, 40, 'harm')])
    assert a.plays(8, 0, 10, 7) and a.plays(7, 0, 10, 8)
    # Neither near, one of them a minute away: the whole song is asked.
    a = T.Around([(0, 5, 40, 'harm'), (5, 65, 47, 'harm'), (65, 75, 55, 'harm')])
    assert a.plays(7, 0, 5, 8) and not a.plays(8, 0, 5, 7)


def test_a_third_left_out():
    t = song([(0, 2, 'E'), (2, 4, 'Am7'), (4, 6, 'N'), (6, 8, '?')], block(0, 2, 40, 47, 56) + block(2, 4, 45, 52, 55, 60))
    r = S.one(t, said((0, 2, 'E5'), (2, 4, 'C'), (4, 6, 'N'), (6, 8, 'F#')))
    assert abs(r['right'] - 2 / 3) < 1e-9 and abs(r['how']['thin'] - 1 / 3) < 1e-9 and r['first'] == 1
    assert abs(S.one(t, said((0, 2, 'E'), (2, 4, 'Am'), (4, 8, 'C')))['right'] - 2 / 3) < 1e-9
    assert S.one(t, None)['right'] == 1 / 3  # silence is right where nothing is played, nowhere else


def test_steps():
    at = [(0, .4, 'E5'), (.4, .8, 'G5'), (.8, 1.2, 'A5'), (1.2, 1.6, 'E5'), (1.6, 2.0, 'G5'), (2, 4, 'A5')]
    t = song(at, [n for a, b, c in at for n in block(a, b, *((40, 47) if c == 'E5' else (43, 50) if c == 'G5' else (45, 52)))])
    r = S.one(t, said(*at))
    assert r['steps'] == 1 and r['short'] == 5 and r['hit'] == 1 and r['tight'] == 1 and r['extra'] == 0
    r = S.one(t, said((0, 2, 'E5'), (2, 4, 'A5')))
    assert abs(r['steps'] - 2 / 5) < 1e-9 and abs(r['found'] - 3 / 6) < 1e-9 and abs(r['hit'] - 1 / 5) < 1e-9
    # All of it a little over half a step late: the first exam finds a change near nearly every one, only to the wrong chord.
    late = [(a + .21, b + .21, n) for a, b, n in at]
    r = S.one(t, said(*late))
    assert r['hit'] >= .8 and r['tight'] == 0 and r['steps'] == 0


def test_changes_keep_off_what_is_not_settled():
    t = song([(0, 2, 'C'), (2, 4, '?'), (4, 6, 'F'), (6, 8, 'G')], block(0, 8, 48, 52, 55))
    r = S.one(t, said((0, 2, 'C'), (2, 3, 'D'), (3, 4, 'E'), (4, 6, 'F'), (6, 8, 'G')))
    assert r['hit'] == 1 and r['extra'] == 0 and r['n'] == 2


def test_keys_and_tempo():
    t = song([(0, 6, 'E5'), (6, 10, 'F5')], block(0, 6, 40, 47) + block(6, 10, 41, 48), key={'tonic': 4, 'minor': True}, keys=[{'t': 0, 'tonic': 4, 'minor': True}, {'t': 6, 'tonic': 5, 'minor': True}], bpm=100, cents=-20)
    r = S.one(t, said((0, 6, 'E5'), (6, 10, 'F5'), key='Em', bpm=200, centsOff=-24))
    assert abs(r['key'] - .6) < 1e-9 and r['late'] == 0 and r['tempo'] == 'double' and r['tune'] == 4
    r = S.one(t, said((0, 10, 'E5'), key='Em', keys=[{'t': 0, 'key': 'Em'}, {'t': 6, 'key': 'Ab'}], bpm=101))
    assert abs(r['key~'] - 1) < 1e-9 and abs(r['key'] - .6) < 1e-9 and r['late'] == 1 and r['tempo'] == 'right'


def test_keys_by_their_notes():
    notes = block(0, 6, 50, 57, 62, 65) + block(6, 8, 48, 52, 55) + block(8, 10, 43, 47, 50) + [(0, 1, 69, 'lead')]
    t = song([(0, 6, 'Dm'), (6, 8, 'C'), (8, 10, 'G')], notes, scale=0)
    got = lambda t, k: S.one(t, said((0, 10, 'Dm'), key=k))['key~']
    assert [got(t, k) for k in ('C', 'Am', 'Dm', 'F', 'D')] == [1, 1, 1, 0, 0]  # C's notes, at home on Dm
    t = song([(0, 6, 'Dm'), (6, 8, 'C'), (8, 10, 'G')], notes, key={'tonic': 2, 'minor': True}, keys=[{'t': 0, 'tonic': 2, 'minor': True}], mode='dorian')
    assert [got(t, k) for k in ('Dm', 'F', 'C', 'G')] == [1, 1, 1, 0]


def test_the_truth_handed_over_gets_everything():
    notes = block(0, 2, 40, 47) + block(2, 4, 45, 52, 57, 60) + block(4, 4.5, 43, 50) + block(4.5, 6, 38, 45, 54)
    t = song([(0, 2, 'E5'), (2, 4, 'Am'), (4, 4.5, 'G5'), (4.5, 6, 'D')], notes, key={'tonic': 4, 'minor': True}, keys=[{'t': 0, 'tonic': 4, 'minor': True}])
    r = S.one(t, S.hand('truth')(t))
    assert r['right'] == r['found'] == r['hit'] == r['tight'] == r['key'] == 1 and r['extra'] == 0
    assert S.one(t, S.hand('dodge')(t))['right'] < .5  # telling only power chords doesn't pay


def test_a_midi_file():
    import struct

    import smf
    # 480 ticks a beat, 120 a minute, after two beats 60 a minute. A note of a beat; the same with the pedal held for two; one bent up by a tone.
    head = b'MThd' + struct.pack('>IHHH', 6, 1, 2, 480)
    beat, two = b'\x83\x60', b'\x87\x40'
    first = b'\x00\xff\x51\x03\x07\xa1\x20' + two + b'\xff\x51\x03\x0f\x42\x40' + b'\x00\xff\x2f\x00'
    second = b'\x00\xff\x03\x04Bass' + b'\x00\xc0\x21' + b'\x00\x90\x28\x64' + beat + b'\x28\x00' + b'\x00\xb0\x40\x7f' + b'\x00\x90\x2b\x64' + beat + b'\x80\x2b\x00' + beat + b'\xb0\x40\x00' + b'\x00\xe0\x00\x60' + b'\x00\x90\x2d\x64' + beat + b'\x80\x2d\x00' + b'\x00\xff\x2f\x00'
    m = smf.read(head + b''.join(b'MTrk' + struct.pack('>I', len(t)) + t for t in (first, second)))
    p = m['parts'][0]
    assert (p['name'], p['program'], p['drums']) == ('Bass', 33, False)
    assert [(round(a, 3), round(b, 3), n) for a, b, n, _ in p['notes']] == [(0, .5, 40), (.5, 2, 43), (2, 3, 45)]
    assert abs(p['bent'] - 1) < 1e-9 and [round(b) for _, b in m['tempos']] == [120, 60]


def test_who_plays_the_chords():
    import midi_songs as M
    part = lambda notes, program, name='': {'notes': [(a, b, m, 90) for a, b, m in notes], 'program': program, 'name': name, 'drums': False, 'bent': 0.0}
    strum = part([(i, i + 1, m) for i in range(4) for m in (48, 52, 55)], 25)
    tune_ = part([(i * .5, i * .5 + .5, 60 + i % 5) for i in range(20)], 25)
    song_ = part([(0, 10, 76)], 73, 'melody')
    low = part([(0, 10, 36)], 33)
    got = {(r, m) for a, b, m, r in M.roles(M.cast([strum, tune_, song_, low]))}
    assert ('harm', 48) in got and ('bass', 36) in got and ('lead', 76) in got and ('harm', 76) not in got
    # The single notes make chords only where the strummed guitar is silent for good.
    r = [(a, r) for a, b, m, r in M.roles(M.cast([strum, tune_, low])) if m >= 60]
    assert all(x == 'lead' for a, x in r if a < 4) and all(x == 'harm' for a, x in r if a > 7)


def test_marks_mean_something():
    """Every name in marks2.json is a number the score tells; the truth handed over reaches them, silence and a guesser don't."""
    import json
    marks = json.load(open(f'{HERE}/marks2.json'))
    songs = []
    for i, (set_, kind) in enumerate([('made', 'power'), ('made', 'riff'), ('made', 'strum'), ('made', 'pick'), ('midi', 'power'), ('midi', 'riff'), ('midi', 'plain'), ('player', 'plain'), ('player', 'power'), ('player', 'riff')]):
        d, tail = (.5, '5') if kind == 'riff' else (2, '5' if kind == 'power' else '7')
        chords = [(j * d, j * d + d, ('E', 'G', 'A', 'D')[j % 4] + tail) for j in range(40)]
        notes = [n for a, b, c in chords for n in block(a, b, *[40 + (S.C.parse(c)[0] - 40) % 12 + k for k in S.C.parse(c)[1]])]
        keys = [{'t': 0, 'tonic': 4, 'minor': True}, {'t': 15, 'tonic': 5, 'minor': True}] if set_ == 'made' else None
        songs.append(song(chords, notes, id=str(i), set=set_, kind=kind, group=str(i), scale=7, bpm=100, cents=0, **({'key': {'tonic': 4, 'minor': True}, 'keys': keys} if keys else {})))
    low = lambda m: m.split('/')[1] in S.LOW
    for f, all_ in ((S.hand('truth'), True), (S.guess('turn'), False), (lambda t: None, False)):
        t = S.table([S.one(x, f(x)) for x in songs])
        odd = {k: [14, 0, []] for k in ('speech', 'drums', 'noise', 'tune')}
        got = {m: S.number(t, odd, m) for m in [k for k in marks if k != 'should'] + list(marks['should']) if all_ or m != 'should'}
        if all_:
            assert all(v is not None for m, v in got.items() if m != 'all/slash'), [m for m, v in got.items() if v is None]
            assert all(v <= {**marks, **marks['should']}[m] if low(m) else v >= {**marks, **marks['should']}[m] for m, v in got.items() if v is not None)
        else:
            assert sum(v is None or (v > w if low(m) else v < w) for m, w in marks.items() if m != 'should' for v in [got[m]]) >= 10


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name)
