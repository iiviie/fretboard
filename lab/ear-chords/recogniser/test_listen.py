"""
Tests with made-up songs: no recording, no network.

    uv run --no-project --python 3.11 --with-requirements requirements.txt python test_listen.py
"""
import json
import os
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import decide as D  # noqa: E402
import listen as L  # noqa: E402
import sureness as S  # noqa: E402
import thirds as Th  # noqa: E402
import tidy as T  # noqa: E402
from pulse import pulse  # noqa: E402

REPO = HERE.split('/lab/')[0]
FPS = D.FPS


def heard(bars, bpm=120, size=4, blur=2.0, wrong=(), push=()):
    """What ears that hear well would say of a song: `bars` of (root, family); `wrong`: bars heard as another chord, not surely; `push`: bars that begin half a beat early."""
    beat = 60 / bpm
    lead = 1.0
    seconds = lead + len(bars) * size * beat + 1.0
    n = int(seconds * FPS) + 1
    r = np.random.default_rng(0)
    P = np.log(np.full((n, 170), 0.02)) + r.normal(0, 0.2, (n, 170))
    X = np.log(np.full((n, 100), 0.02))
    bass, chroma = np.full((n, 12), 0.05), np.full((n, 12), 0.1) + 0.02 * r.random((n, 12))
    start = lambda k: lead + k * size * beat - (0.5 * beat if k in push else 0)
    t = np.arange(n) / FPS
    P[:, 169] += 4 * ((t < start(0)) | (t > lead + len(bars) * size * beat))
    X[:, 0] = np.where(P[:, 169] > -1, 0, -6)
    for k, (root, family) in enumerate(bars):
        on = (t >= start(k)) & (t < (start(k + 1) if k + 1 < len(bars) else lead + len(bars) * size * beat))
        q = {D.MAJ: 'maj', D.MIN: 'min'}[family]
        P[on, root * 14 + D.QUALS.index(q)] += blur * (0.4 if k in wrong else 2)
        if k in wrong:
            P[on, ((root + 7) % 12) * 14 + D.QUALS.index('maj')] += blur * 0.55
        X[np.ix_(on, [1 + (0 if family == D.MAJ else 12) + root])] = -0.1
        X[on, 74 + root] = -0.1
        X[on, 86] = X[on, 90] = -0.05
        bass[on, root] = 1
        for i in D.TONES[family]:
            chroma[on, (root + i) % 12] += 1
    beats = np.arange(lead, lead + len(bars) * size * beat, beat)
    logits = np.full((int(seconds * 50) + 1, 2), -5.0)
    logits[np.round(beats * 50).astype(int), 0] = 3
    logits[np.round(beats[::size] * 50).astype(int), 1] = 3
    d = {'seconds': seconds, 'tune': 0.1, 'rms': np.where(np.arange(int(seconds * 22050 / 512) + 1) * 512 / 22050 < lead + 0.03, 0.0001, 0.2), 'chroma_w': chroma, 'bass': bass, 'bassloud': np.ones(n), 'pulse': pulse(logits, seconds)}
    for k in ('btc_w_n', 'two_w_n', 'btc_h_n', 'two_h_n'):
        d[k] = P - np.logaddexp.reduce(P, axis=1, keepdims=True)
    for k in ('lvc_w_0', 'lvc_h_0'):
        d[k] = X
    d['chroma_h'] = chroma
    return d


def spectrum(notes, drive=0.0):
    """One moment of ears.wide: strings at these pitches (MIDI), each with its overtones; `drive`: what an amplifier turned up adds, the overtones of half the root."""
    x = np.full(288, 0.004)
    tones = [(m + 12 * np.log2(k), 1 / k) for m in notes for k in range(1, 11)]
    tones += [(min(notes) - 12 + 12 * np.log2(k), drive / k ** 0.6) for k in range(1, 16)] if drive else []
    at = np.arange(288)
    for f, a in tones:
        x += a * np.exp(-0.5 * ((at - 3 * (f - 18)) / 0.55) ** 2)
    return x


POWER = 'power'


def sounded(d, bars, bpm=120, size=4, drive=0.8, low=None):
    """`heard` with the notes themselves beside it: `bars` of (root, family or POWER, 7th or None); `low`: {bar: the bass's note}."""
    n = int(d['seconds'] * 2 * FPS) + 1
    wide, line = np.tile(spectrum([40]) * 1e-3, (n, 1)), np.zeros((n, 2))
    for k, (root, family, *more) in enumerate(bars):
        a, b = (int((1 + j * size * 60 / bpm) * 2 * FPS) for j in (k, k + 1))
        m = 40 + (root - 40) % 12
        third = [] if family == POWER else [m + 15 if family == D.MIN else m + 16]
        wide[a:b] = spectrum([m, m + 7, m + 12] + third + [m + x for x in more], drive)
        line[a:b] = 28 + ((low or {}).get(k, root) - 28) % 12, 0.4
    return {**d, 'wide': wide, 'line': line}


C, G, Am, F, Dm, Em = (0, D.MAJ), (7, D.MAJ), (9, D.MIN), (5, D.MAJ), (2, D.MIN), (4, D.MIN)
VERSE, CHORUS = [C, G, Am, F], [F, G, Em, Am]
SONG = VERSE * 2 + CHORUS * 2 + VERSE * 2 + CHORUS * 2 + [C] * 4


def words(o):
    return [c['chord'] for c in o['chords']]


def test_a_song_is_written_down():
    o = L.tell(heard(SONG))
    assert o['key'] == 'C' and o['bar']['beats'] == 4 and abs(o['bpm'] - 120) < 1.5 and o['centsOff'] == 10
    assert words(o)[0] == 'N' and words(o)[1:9] == ['C', 'G', 'Am', 'F'] * 2
    assert all(abs(c['t'] - (1 + 2 * i)) < 0.12 for i, c in enumerate(o['chords'][1:8]))
    assert [(s['kind'], s['times']) for s in o['sections']] == [('A', 2), ('B', 2), ('A', 2), ('B', 2), ('C', 1)]
    assert o['kinds'] == {'A': [['C'], ['G'], ['Am'], ['F']], 'B': [['F'], ['G'], ['Em'], ['Am']], 'C': [['C']] * 4}
    assert o['capo']['fret'] == 0 and all(b['t'] >= a['end'] - 1e-6 for a, b in zip(o['chords'], o['chords'][1:]))


def test_same_in_same_out():
    assert json.dumps(L.tell(heard(SONG))) == json.dumps(L.tell(heard(SONG)))


def test_a_round_heard_badly_goes_like_the_others():
    o = L.tell(heard(VERSE * 6, wrong=(6,)))
    assert words(o)[1:25] == ['C', 'G', 'Am', 'F'] * 6


def test_a_chord_pushed_ahead_of_the_bar_is_put_there():
    """In a quick song; where every beat is cut in two a push in one round only is mostly smoothed away."""
    o = L.tell(heard(SONG, bpm=150, push=(5, 9, 20)))
    at = {round(c['t'], 2) for c in o['chords']}
    assert any(abs(t - (1 + 5 * 1.6 - 0.2)) < 0.1 for t in at) and any(abs(t - (1 + 9 * 1.6 - 0.2)) < 0.1 for t in at)


def test_three_beats_a_bar():
    o = L.tell(heard(SONG, size=3))
    assert o['bar']['beats'] == 3 and words(o)[1:5] == ['C', 'G', 'Am', 'F']


def test_no_chord_shorter_than_about_a_beat():
    o = L.tell(heard([C, G, C, G, C, G, C, G] * 3, bpm=170, push=(1, 4, 7)))
    assert min(c['end'] - c['t'] for c in o['chords'][1:-1]) > 0.75 * 60 / 170


def test_without_the_ismir_network_or_parts():
    d = {k: v for k, v in heard(SONG).items() if not k.startswith('lvc') and not k.endswith(('_h', '_h_n')) and not k.startswith('bass')}
    d['bass_w'] = np.ones((len(d['chroma_w']), 12))
    assert words(L.tell(d))[1:5] == ['C', 'G', 'Am', 'F']


def test_no_pulse():
    d = heard(SONG)
    d['pulse'], d['beats'] = None, np.array([])
    o = L.tell(d)
    assert o['bar'] is None and 'sections' not in o and 'Am' in words(o)


def test_a_power_chord_is_told_as_one():
    """The recognisers say major throughout; no third sounds but the faint one of the overtones."""
    rock = [(9, POWER), (5, POWER), (0, POWER), (7, POWER)] * 6
    o = L.tell(sounded(heard([(r, D.MAJ) for r, _ in rock]), rock))
    assert words(o)[1:9] == ['A5', 'F5', 'C5', 'G5'] * 2


def test_a_third_that_sounds_is_told():
    """... and with a third in each chord, the one that is played: the recognisers' word alone does not decide."""
    song = [(9, D.MIN), (5, D.MAJ), (0, D.MAJ), (7, D.MAJ)] * 6
    o = L.tell(sounded(heard([(r, D.MAJ) for r, _ in song]), song))
    assert words(o)[1:9] == ['Am', 'F', 'C', 'G'] * 2 and o['key'] in ('C', 'Am')


def test_no_third_from_outside_the_key_over_a_power_chord():
    """One chord in eight bare, in a song that has thirds: told bare or with the third the key gives it, here a minor one."""
    song = [(0, D.MAJ), (5, D.MAJ), (7, D.MAJ), (0, D.MAJ), (9, POWER), (5, D.MAJ), (7, D.MAJ), (0, D.MAJ)] * 4
    o = L.tell(sounded(heard([(r, D.MAJ) for r, _ in song]), song))
    assert {c for c in words(o) if c[0] == 'A'} <= {'A5', 'Am'} and 'C' in words(o)


def test_a_guessed_third_is_never_from_outside_the_key():
    """C in C minor: a major third heard over most of them, as an amplifier makes it. Where little is heard none is told; over F the key's own is."""
    w = {'join': np.eye(3, 13), 'join0': np.zeros(3)}
    row = lambda none, minor, major: np.log([none, minor, major] + [1] * 10)
    x = [row(0.05, 0.05, 0.9)] * 6 + [row(0.5, 0.2, 0.3)] + [row(0.05, 0.9, 0.05)] * 6 + [row(0.5, 0.3, 0.2)]
    spans = [(k, k + 1, D.MAJ + (5 if k > 6 else 0)) for k in range(14)]
    _, told, guess = Th.tell(w, np.array(x), spans, [12] * 14, [1.0] * 14)
    assert told[:6] == [2] * 6 and told[6] == 0 and not guess[6]
    assert told[7:] == [1] * 7 and guess == [False] * 13 + [True]


def test_sevenths_and_slash_basses_by_the_notes():
    """The recognisers can't say whether any of its major chords has a 7th."""
    song = [(0, D.MAJ), (7, D.MAJ, 10), (0, D.MAJ), (5, D.MAJ)] * 6
    d = heard([s[:2] for s in song])
    for k in ('btc_w_n', 'two_w_n', 'btc_h_n', 'two_h_n'):
        for r in range(12):
            d[k][:, 14 * r + D.QUALS.index('7')] = d[k][:, 14 * r + D.QUALS.index('maj')]
    o = L.tell(sounded(d, song, drive=0, low={k: 4 for k in range(2, 24, 4)}))
    assert words(o)[1:5] == ['C', 'G7', 'C/E', 'F'], words(o)[:6]


def test_a_song_that_moves_up_says_so():
    up = lambda bars, k: [((r + k) % 12, f) for r, f in bars]
    o = L.tell(heard(VERSE * 4 + up(VERSE * 4, 2)))
    assert [k['key'] for k in o['keys']] == ['C', 'D'] and abs(o['keys'][1]['t'] - 33) < 2.5
    assert 'keys' not in L.tell(heard(SONG))


def test_what_is_heard_badly_is_less_sure():
    d = heard(SONG, wrong=(6,))
    o = L.tell({**d, 'chroma_h': np.ones_like(d['chroma_h'])})  # and no notes to go by
    sure = [np.mean([c['sure'] for c in x['chords'] if c['chord'] != 'N']) for x in (L.tell(heard(SONG)), o)]
    assert sure[0] > sure[1] + 0.05 and all(0 <= c['sure'] <= 1 for c in o['chords'])


def test_which_songs_may_be_shown():
    assert L.tell(heard(SONG))['show'] is True
    one = L.tell(heard([(0, D.MAJ)] * 16))
    assert one['show'] is False and 'too few different chords' in one['trust']['why']
    said = lambda *x: [{'t': a, 'end': b, 'chord': c} for a, b, c in x]
    talk = S.show(said((0, 50, None), (50, 55, (0, '', 0)), (55, 60, (5, '', 5))), [0.9, 0.9, 0.9])
    assert talk == (False, {'sounds': 0.17, 'sure': 0.9, 'why': ['no chords in most of it']})
    tune = S.show(said((0, 30, (0, '', 0)), (30, 60, (5, '', 5))), [0.6, 0.7])
    assert tune == (False, {'sounds': 1.0, 'sure': 0.65, 'why': ['unsure on the whole']})
    assert not S.show(said((0, 60, None)), [0.9])[0]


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
