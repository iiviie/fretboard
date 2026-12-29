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
    o = L.tell(heard(SONG, push=(5, 9, 20)))
    at = {round(c['t'], 2) for c in o['chords']}
    assert any(abs(t - (1 + 5 * 2 - 0.25)) < 0.1 for t in at) and any(abs(t - (1 + 9 * 2 - 0.25)) < 0.1 for t in at)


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
