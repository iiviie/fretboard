"""
Cases worked out by hand. python test_listen.py   (a few seconds; no recording of anybody's, the one song heard here is made up on the spot)
"""
import os
import subprocess
import tempfile

import numpy as np

import beats as B
import decode as D
import form
import listen as L
import shapes
import sound as S


def heard(chords, slots_each, sure=2.0, noise=1.0, seed=0):
    """A made-up hearing: the right chord a little better than the rest at every slot."""
    r = np.random.default_rng(seed)
    E = r.normal(-3, noise, (len(chords) * slots_each, D.C))
    for i, c in enumerate(chords):
        E[i * slots_each:(i + 1) * slots_each, c] += sure
    E[:, D.NONE] = -6
    return E


def test_path():
    # G D Em C, a bar each, four times over, in noise: found, on the bars, in G.
    row = [7, 2, 12 + 4, 0] * 4
    chord, place, key, _ = D.path(heard(row, 8), 4, 2, 0)
    assert (chord == np.repeat(row, 8)).mean() > .97
    assert (np.flatnonzero(place == 0) % 8 == 0).all()
    assert np.bincount(key).argmax() == 7
    p = D.sureness(heard(row, 8), chord, place, key)
    assert p.shape == (128, D.C) and np.allclose(p.sum(1), 1) and p[np.arange(128), chord].mean() > .9
    # The same with the song starting on the bar's second beat.
    chord, place, _, _ = D.path(heard(row, 8)[2:], 4, 2, 0)
    assert (np.flatnonzero(place == 0) % 8 == 6).all()
    # Three to the bar.
    E = heard(row, 6, sure=3)
    assert D.path(E, 3, 2, 0)[3] > D.path(E, 4, 2, 0)[3]


def test_slots():
    e, first = B.slots(np.arange(1, 9) * .5, int(5 * S.FPS), 2)
    assert e[0] == 0 and (np.diff(e) > 0).all() and abs(e[first] / S.FPS % .5) < 1e-6
    e, first = B.slots(np.arange(1, 9) * .7 - .3, int(6 * S.FPS), 4)
    assert abs((e[first] / S.FPS + .3) / .7 % 1) < 1e-6 or abs((e[first] / S.FPS + .3) / .7 % 1 - 1) < 1e-6


def test_form():
    # A A B A, four bars each: A written once, said to come twice and then once more.
    a, b = [0, 5, 7, 0], [21, 17, 14, 7]
    chord = np.repeat([*a, *a, *b, *a], 8)
    bars = [(i * 8, i * 8 + 8) for i in range(16)]
    sound = np.eye(61)[chord]
    blocks = form.kinds(*form.likeness(bars, chord, sound, 8))
    assert blocks == [(0, 4, 0), (4, 4, 0), (8, 4, 1), (12, 4, 0)]
    t = np.arange(129) * .25
    chords = [{'t': 2.0 * i, 'end': 2.0 * i + 2, 'chord': str(c)} for i, c in enumerate([*a, *a, *b, *a])]
    w = form.written(blocks, bars, t, chords)
    assert [(s['kind'], s['times']) for s in w['sections']] == [('A', 2), ('B', 1), ('A', 1)]
    assert w['kinds'] == {'A': [['0'], ['5'], ['7'], ['0']], 'B': [['21'], ['17'], ['14'], ['7']]}
    # One round heard wrong in one bar is put right by the others.
    E = heard(chord[::8].tolist(), 8, noise=.3)
    E[96 + 8:96 + 16, 5] -= 2.5
    E[96 + 8:96 + 16, 9] += 1.0
    assert form.together(E, bars, blocks, 3.0)[104:112].mean(0)[:-1].argmax() == 5


def test_shapes():
    # Eb Bb Cm Ab: capo 1 gives D A Bm G, capo 3 gives C G Am F; three of four are open both ways, so the lower one. G D Em C needs none.
    capo, played, easy = shapes.best_capo(['Eb', 'Bb', 'Cm', 'Ab'])
    assert (capo, played, easy) == (1, ['D', 'A', 'Bm', 'G'], .75)
    assert shapes.best_capo(['G', 'D', 'Em', 'C'])[0] == 0
    assert shapes.moved('Bb/D', -3, False) == 'G/B'
    assert shapes.key_name(3, False) == 'Eb' and shapes.key_name(1, True) == 'C#m'
    # In G, the lowered third, sixth and seventh are read as flats, the key's own notes as sharps.
    assert [shapes.write(p, 7, False) for p in (10, 3, 5, 6, 0)] == ['Bb', 'Eb', 'F', 'F#', 'C']


def test_scraps():
    E = heard([0, 7], 8)
    sure = np.full((16, D.C), .5)
    chord = np.array([0] * 7 + [21] + [7] * 8)
    E[7] = -5; E[7, 7] = -1
    assert L.no_scraps(chord, E, sure, 2).tolist() == [0] * 7 + [7] * 9
    sure[7] = .95
    assert (L.no_scraps(chord, E, sure, 2) == chord).all()


def test_names():
    w = {f'name_{n}': np.zeros(37) for n in ('7', 'maj7', 'add9', '5', 'm7', 'm7b5', 'dim7', 'sus2')}
    for n in w:
        w[n][-1] = -9
    w['name_7'][10], w['name_7'][-1] = 6, -3     # a lowered seventh, loud, makes a 7
    v, flat = np.zeros(36), np.zeros(12)
    seventh, low = v.copy(), flat.copy()
    seventh[10] = 1; low[4] = 5
    assert L.named([(0, L.MAJ, v, flat, 2.0), (7, L.MAJ, seventh, flat, 2.0), (0, L.MAJ, v, low, 2.0), (9, L.MIN, seventh, flat, 2.0)], w) == [('', None), ('7', None), ('', 4), ('m', None)]
    # Heard once in four times, by a hair: it keeps the name it has elsewhere.
    weak = v.copy(); weak[10] = .5
    assert L.named([(7, L.MAJ, v, flat, 2.0)] * 3 + [(7, L.MAJ, weak, flat, 2.0)], w)[-1] == ('', None)


def test_key():
    assert L.key_of([(7, 0, 4), (2, 0, 4), (4, 1, 4), (0, 0, 4)]) == 7
    assert L.key_of([(9, 1, 4), (5, 0, 4), (0, 0, 4), (7, 0, 4), (9, 1, 4), (4, 0, 4), (9, 1, 8)]) == 21


def test_whole():
    """C G Am F strummed by sines, a bass under them, 20 cents flat, two seconds a chord."""
    sr = 44100
    row = [(0, 4), (7, 4), (9, 3), (5, 4)] * 4
    y, low = np.zeros(33 * sr), np.zeros(33 * sr)
    hz = lambda m: 440 * 2 ** ((m - 69 - .2) / 12)
    for i, (root, third) in enumerate(row):
        for k in range(4):
            a = int((.5 + 2 * i + .5 * k) * sr)
            t = np.arange(int(.5 * sr)) / sr
            fall = np.exp(-3 * t) * np.minimum(1, t * 200)
            for m in (48 + root, 48 + root + third, 55 + root, 60 + root):
                y[a:a + len(t)] += sum(np.sin(2 * np.pi * hz(m) * h * t) / h ** 1.5 for h in (1, 2, 3)) * fall * .1
            low[a:a + len(t)] += np.sin(2 * np.pi * hz(36 + root) * t) * fall * .3
    with tempfile.TemporaryDirectory() as d:
        os.mkdir(f'{d}/parts')
        for name, x in (('song', y + low), ('parts/harmonic', y + low), ('parts/bass', low)):
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', f'{d}/{name}.wav'], input=x.astype(np.float32).tobytes(), check=True)
        out = L.listen(L.of_folder(d))
        again = L.listen(L.of_folder(d))
    assert out == again
    said = [c['chord'].replace('maj7', '') for c in out['chords'] if c['chord'] != 'N' and c['end'] - c['t'] > .6]
    assert out['key'] == 'C' and abs(out['cents'] + 20) < 4 and abs(out['tempo'] - 120) < 2, (out['key'], out['cents'], out['tempo'])
    assert said == ['C', 'G', 'Am', 'F'] * 4, said


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('right:', name)
