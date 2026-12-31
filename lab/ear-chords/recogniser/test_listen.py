"""
Tests with made-up songs: no recording, no network.

    uv run --no-project --python 3.11 --with-requirements requirements.txt python test_listen.py
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import decide as D  # noqa: E402
import listen as L  # noqa: E402
import reader as Re  # noqa: E402
import sureness as S  # noqa: E402
import tidy as T  # noqa: E402
from pulse import pulse  # noqa: E402

REPO = HERE.split('/lab/')[0]
FPS = D.FPS


def heard(bars, bpm=120, size=4, plain=6.0, wrong=(), push=(), low=None, turns=False):
    """
    (what was heard, what the reader says) of a song of `bars`, each (root, kind) or (root, kind, 7th). `wrong`: bars read as the major chord a fifth up, though not
    surely; `push`: bars that begin half a beat early; `low`: {bar: its lowest note}; `turns`: whether the reader hears the changes too.
    """
    beat, lead = 60 / bpm, 1.0
    end = lead + len(bars) * size * beat
    seconds = end + 1.0
    n = int(seconds * FPS) + 1
    r = np.random.default_rng(0)
    say = r.normal(0, 0.3, (n, D.ROW))
    seven, lowest = np.zeros((n, 12, 3)), np.zeros((n, 12))
    seven[:, :, 0] = 3
    turn, chroma, recog = np.full(n, 0.02), np.full((n, 12), 0.1) + 0.02 * r.random((n, 12)), np.zeros((n, 170))
    start = lambda k: lead + k * size * beat - (0.5 * beat if k in push else 0) if k < len(bars) else end
    t = np.arange(n) / FPS
    say[(t < start(0)) | (t >= end), D.NONE] += plain
    for k, (root, kind, *more) in enumerate(bars):
        on = (t >= start(k)) & (t < start(k + 1))
        say[on, kind + root] += 1.5 if k in wrong else plain
        if k in wrong:
            say[on, D.MAJ + (root + 7) % 12] += 2.5
        seven[on, root, {(): 0, (10,): 1, (11,): 2}[tuple(more)]] += 6
        lowest[on, (low or {}).get(k, root)] = 5
        recog[on, root * 14 + S.QUALS.index('min' if kind == D.MIN else 'maj')] = 5
        for i in D.TONES[kind]:
            chroma[on, (root + i) % 12] += 1
        if turns:
            turn[np.abs(t - start(k)) < 0.06] = 0.95
    beats = np.arange(lead, end, beat)
    logits = np.full((int(seconds * 50) + 1, 2), -5.0)
    logits[np.round(beats * 50).astype(int), 0] = 3
    logits[np.round(beats[::size] * 50).astype(int), 1] = 3
    norm = lambda x: x - np.logaddexp.reduce(x, axis=-1, keepdims=True)
    ear = np.full((n, 60), -4.0)
    ear[:, :12] = chroma
    d = {'seconds': seconds, 'tune': 0.1, 'chroma_w': chroma, 'chroma_h': chroma, 'pulse': pulse(logits, seconds), 'ear_c': ear, **{k: norm(recog) for k in S.VOICES}}
    return d, {'say': norm(say), 'seven': norm(seven), 'low': norm(lowest), 'turn': turn, 'apart': np.full(n, 0.05)}


C, G, Am, F, Dm, Em = (0, D.MAJ), (7, D.MAJ), (9, D.MIN), (5, D.MAJ), (2, D.MIN), (4, D.MIN)
VERSE, CHORUS = [C, G, Am, F], [F, G, Em, Am]
SONG = VERSE * 2 + CHORUS * 2 + VERSE * 2 + CHORUS * 2 + [C] * 4


def words(o):
    return [c['chord'] for c in o['chords']]


def test_a_song_is_written_down():
    o = L.tell(*heard(SONG))
    assert o['key'] == 'C' and o['bar']['beats'] == 4 and abs(o['bpm'] - 120) < 1.5 and o['centsOff'] == 10
    assert words(o)[0] == 'N' and words(o)[1:9] == ['C', 'G', 'Am', 'F'] * 2
    assert all(abs(c['t'] - (1 + 2 * i)) < 0.13 for i, c in enumerate(o['chords'][1:8]))
    assert [(s['kind'], s['times']) for s in o['sections']] == [('A', 2), ('B', 2), ('A', 2), ('B', 2), ('C', 1)]
    assert o['kinds'] == {'A': [['C'], ['G'], ['Am'], ['F']], 'B': [['F'], ['G'], ['Em'], ['Am']], 'C': [['C']] * 4}
    assert o['capo']['fret'] == 0 and all(b['t'] >= a['end'] - 1e-6 for a, b in zip(o['chords'], o['chords'][1:]))


def test_same_in_same_out():
    assert json.dumps(L.tell(*heard(SONG))) == json.dumps(L.tell(*heard(SONG)))


def test_a_round_heard_badly_goes_like_the_others():
    o = L.tell(*heard(VERSE * 6, wrong=(6,)))
    assert words(o)[1:25] == ['C', 'G', 'Am', 'F'] * 6


def test_a_chord_pushed_ahead_of_the_bar_is_put_there():
    o = L.tell(*heard(SONG, push=(5, 9, 20), turns=True))
    at = [c['t'] for c in o['chords']]
    assert any(abs(t - (1 + 5 * 2 - 0.25)) < 0.13 for t in at) and any(abs(t - (1 + 9 * 2 - 0.25)) < 0.13 for t in at)


def test_quick_chords_are_told():
    """Four a bar at 120, each half a second."""
    song = [(9, D.BARE), (0, D.BARE), (2, D.BARE), (4, D.BARE)] * 12
    o = L.tell(*heard(song, size=1, turns=True))
    assert words(o)[1:9] == ['A5', 'C5', 'D5', 'E5'] * 2


def test_three_beats_a_bar():
    o = L.tell(*heard(SONG, size=3))
    assert o['bar']['beats'] == 3 and words(o)[1:5] == ['C', 'G', 'Am', 'F']


def test_no_pulse():
    d, said = heard(SONG)
    d['pulse'], d['beats'] = None, np.array([])
    o = L.tell(d, said)
    assert o['bar'] is None and 'sections' not in o and 'Am' in words(o)


def test_every_kind_has_its_name():
    song = [(0, D.MAJ), (7, D.MAJ, 10), (9, D.MIN, 10), (5, D.MAJ, 11), (7, D.SUS), (11, D.DIM), (2, D.SUS2), (4, D.BARE)] * 3
    o = L.tell(*heard(song, low={0: 4, 8: 4, 16: 4}))
    assert words(o)[1:9] == ['C/E', 'G7', 'Am7', 'Fmaj7', 'Gsus4', 'Bdim', 'Dsus2', 'E5'], words(o)[:9]


def hinted(bars):
    """`bars` heard, and in each bar of E without a third a moment where E minor's is nearly heard."""
    d, said = heard(bars)
    for k, (root, kind) in enumerate(bars):
        if (root, kind) == (4, D.BARE):
            a = int((1 + k * 2 + 0.5) * FPS)
            said['say'][a:a + 6, D.MIN + 4] = said['say'][a:a + 6, D.BARE + 4] - 1
    return d, said


def test_a_third_played_for_a_moment_is_named():
    """E without a third, nearly minor for a moment: it gets the third if the key (C) has it. F# has neither of its thirds sounding: it stays as it is."""
    bars = [(0, D.MAJ), (7, D.MAJ), (4, D.BARE), (0, D.MAJ), (7, D.MAJ), (6, D.BARE)] * 4
    assert words(L.tell(*hinted(bars)))[1:7] == ['C', 'G', 'Em', 'C', 'G', 'F#5']


def test_no_third_where_power_chords_are_what_is_played():
    """Neither in a song that is mostly power chords, nor in a passage of them in a song that isn't, though the same moments nearly have one."""
    assert 'Em' not in words(L.tell(*hinted([(4, D.BARE), (7, D.BARE), (0, D.MAJ), (4, D.BARE), (9, D.BARE)] * 5)))
    full, riff = [(0, D.MAJ), (7, D.MAJ), (4, D.BARE), (9, D.MIN), (5, D.MAJ), (0, D.MAJ)], [(4, D.BARE), (7, D.BARE), (4, D.BARE), (9, D.BARE)] * 4
    o = L.tell(*hinted(full * 3 + riff + full * 3))
    at = lambda a, b: {c['chord'] for c in o['chords'] if c['t'] >= 1 + 2 * a and c['end'] <= 1.5 + 2 * b}
    assert 'Em' in at(0, 12) and 'Em' not in at(18, 34) and 'E5' in at(18, 34), o['chords']


def test_the_share_of_power_chords():
    told = [(0, 4, D.MAJ), (4, 6, D.BARE + 3), (6, 10, D.NONE), (10, 12, D.BARE)]
    assert abs(D.bare_share(told, 0, 99) - 0.5) < 1e-9 and D.bare_share(told, 0, 5) == 0.2 and D.bare_share(told, 6, 10) == 0


def test_a_song_that_moves_up_says_so():
    up = lambda bars, k: [((r + k) % 12, f) for r, f in bars]
    o = L.tell(*heard(VERSE * 4 + up(VERSE * 4, 2)))
    assert [k['key'] for k in o['keys']] == ['C', 'D'] and abs(o['keys'][1]['t'] - 33) < 2.5
    assert 'keys' not in L.tell(*heard(SONG))


def test_what_is_heard_badly_is_less_sure():
    good, bad = L.tell(*heard(SONG)), L.tell(*heard(SONG, plain=2.0))
    mean = lambda o: np.mean([c['sure'] for c in o['chords'] if c['chord'] != 'N'])
    assert mean(good) > mean(bad) + 0.05 and good['trust']['right'] > bad['trust']['right'] and all(0 <= c['sure'] <= 1 for c in bad['chords'])


def test_which_songs_may_be_shown():
    assert L.tell(*heard(SONG))['show'] is True
    one = L.tell(*heard([(0, D.MAJ)] * 16))
    assert one['show'] is False and 'too few different chords' in one['trust']['why']
    said = lambda *x: [{'t': a, 'end': b, 'chord': c} for a, b, c in x]
    talk = S.show(said((0, 50, None), (50, 55, (0, '', 0)), (55, 60, (5, '', 5))), [0.9, 0.9, 0.9], 0.9)
    assert talk == (False, {'sounds': 0.17, 'sure': 0.9, 'right': 0.9, 'why': ['no chords in most of it']})
    tune = S.show(said((0, 30, (0, '', 0)), (30, 60, (5, '', 5))), [0.6, 0.7], 0.5)
    assert tune == (False, {'sounds': 1.0, 'sure': 0.65, 'right': 0.5, 'why': ['unsure on the whole']})
    assert not S.show(said((0, 60, None)), [0.9], 0.0)[0] and S.show(said((0, 4, (0, '', 0)), (4, 8, (5, '', 5))), [0.9, 0.9], 0.95)[1]['why'] == ['too short']


def test_the_same_song_higher():
    """What the networks are given of a song, moved up three semitones, is what they would be given of the higher song."""
    r = np.random.default_rng(1)
    n = 40
    d = {'btc_w_n': r.random((n, 170)), 'two_w_n': r.random((n, 170)), 'wide_w': np.abs(r.normal(size=(2 * n, 288))), 'ear_c': r.random((n, 60)), 'chroma_w': r.random((n, 12)), 'bass_w': r.random((n, 12)), 'beat': r.random((300, 2)), 'rms': np.ones(200)}
    up = dict(d, chroma_w=np.roll(d['chroma_w'], 3, 1), bass_w=np.roll(d['bass_w'], 3, 1), ear_c=np.roll(d['ear_c'].reshape(n, 5, 12), 3, 2).reshape(n, 60), wide_w=np.roll(d['wide_w'], 9, 1))
    for k in ('btc_w_n', 'two_w_n'):
        up[k] = np.concatenate([np.roll(d[k][:, :168].reshape(n, 12, 14), 3, 1).reshape(n, 168), d[k][:, 168:]], 1)
    a, b = Re.moved(Re.inputs(d), 3), Re.inputs(up)
    assert np.allclose(a[1], b[1], atol=1e-5) and np.allclose(a[2], b[2]) and np.allclose(a[0][:, 3:80], b[0][:, 3:80], atol=0.02)
    assert np.allclose(Re.moved(Re.inputs(d), -4)[0][:, :80], Re.inputs(d)[0][:, 4:])


def test_a_broken_recording_does_not_end_the_list():
    """Nothing in it, not sound at all, a part that isn't one: each has its file, and none is shown."""
    with tempfile.TemporaryDirectory() as f:
        open(f'{f}/empty.m4a', 'w').close()
        open(f'{f}/words.m4a', 'w').write('not a sound')
        for n in ('empty', 'words', 'missing'):
            try:
                L.hear(f'{f}/{n}.m4a', {}, None)
                raise AssertionError(n)
            except L.Unheard as e:
                o = L.silent(str(e))
                assert o['show'] is False and o['chords'] == [] and o['trust']['why']
        assert L.whole(f'{f}/words.m4a', 10.0) is None


def test_half_beats_here_and_there_are_no_new_tempo():
    """The network counts half beats in the last quarter of the song."""
    logits = np.full((50 * 80, 2), -5.0)
    at = np.concatenate([np.arange(1, 58, 0.6), np.arange(58, 78, 0.3)])
    logits[np.round(at * 50).astype(int), 0] = 3
    logits[np.round(np.arange(1, 78, 2.4) * 50).astype(int), 1] = 3
    p = pulse(logits, 80.0)
    assert abs(p['bpm'] - 100) < 1 and p['size'] == 4


def test_names():
    chord = lambda r, q='', b=None: (r, q, r if b is None else b)
    say = lambda c, t, m=False: T.spell(c, T.names_in(t, m))
    assert say(chord(10), 0) == 'Bb' and say(chord(6), 7) == 'F#' and say(chord(8, 'm'), 4) == 'G#m' and say(chord(3), 3) == 'Eb'
    assert say(chord(7, '', 11), 7) == 'G/B' and say(None, 0) == 'N' and say(chord(3), 7) == 'Eb' and say(chord(1), 8) == 'Db'


def test_capo_is_the_apps():
    """The same songs through src/lib/music.ts: same fret, same shapes, same key names."""
    songs = [['Eb', 'Bb', 'Cm', 'Ab'], ['F#m', 'D', 'A', 'E'], ['B', 'F#', 'G#m', 'E'], ['C', 'G/B', 'Am7', 'Fmaj7'], ['Bb', 'F', 'Gm', 'Ebmaj7'], ['Dsus4', 'D', 'G']]
    code = "import { capoSuggestions, keyName } from '%s/src/lib/music.ts';\nconsole.log(JSON.stringify([%s.map((s) => capoSuggestions(s)[0]), Array.from({ length: 24 }, (_, k) => keyName({ tonic: k %% 12, minor: k >= 12 }))]));\n" % (REPO, json.dumps(songs))
    path = f'{REPO}/lab/ear-chords/recogniser/.capo-test.ts'
    try:
        open(path, 'w').write(code)
        run = subprocess.run(['npx', 'vite-node', '-c', 'scripts/song.config.ts', path], cwd=REPO, capture_output=True, text=True)
    finally:
        os.remove(path)
    assert run.returncode == 0, run.stderr[-500:]
    theirs, keys = json.loads(run.stdout.strip().splitlines()[-1])
    assert keys == [T.key_name(k % 12, k >= 12) for k in range(24)]
    pc = lambda n: (T.SHARPS if n in T.SHARPS else T.FLATS).index(n)
    for song, want in zip(songs, theirs):
        chords = []
        for s in song:
            head, _, low = s.partition('/')
            cut = 2 if head[1:2] in ('#', 'b') and head[1:2] else 1
            chords.append((pc(head[:cut]), head[cut:], pc(low) if low else pc(head[:cut])))
        mine = T.capo(chords)
        assert mine['capo'] == want['capo'] and list(mine['shapes'].values()) == want['shapes'], (song, mine, want)


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name[5:].replace('_', ' '))
