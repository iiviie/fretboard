"""python test_score.py: the ruler against cases worked out by hand (made-up chords)."""
import numpy as np

import chords as C
from score import by_time, freeze, lay, right, runs

c = lambda n: freeze(C.parse(n))


def test_names():
    assert C.parse('Ebm7/Gb') == (3, [0, 3, 7, 10], 6)
    assert C.parse('Eb:min7/b3') == (3, [0, 3, 7, 10], 6)
    assert C.parse('A:hdim7') == (9, [0, 3, 6, 10], 9)
    assert C.parse('N.C.') is None and C.parse('N') is None
    assert C.key_of('F#m') == (6, True) and C.key_of('Eb:major') == (3, False)
    for bad in ('H', 'Cfoo', 'x4'):
        try:
            C.parse(bad)
            raise AssertionError(bad)
        except ValueError:
            pass


def test_right():
    for truth, said, want in [
        ('C', 'C', '1111'), ('C', 'Cm', '1010'), ('C', 'G', '0000'), ('Am7', 'Am', '1111'), ('Am', 'Am7', '1111'),
        ('Dsus4', 'D', '1011'), ('Dsus4', 'Dm', '1011'), ('E5', 'E', '1011'), ('D/F#', 'D', '1111'),
        ('Am7', 'C', '0011'),   # the plain triad inside it
        ('C', 'Am7', '0000'),   # never the other way: a listener that adds sevenths must not be paid twice
        ('Dsus4', 'Gsus2', '0011'), ('C', 'Em', '0000'), ('Cmaj7', 'Em', '0011'), ('E5', 'B', '0000'), ('N', 'N', '1111'), ('N', 'C', '0000'), ('C', 'N', '0000'),
    ]:
        got = ''.join(str(int(x)) for x in right(c(truth), c(said)))
        assert got == want, (truth, said, got, want)


def test_runs():
    parts = [(0, 1, c('Dsus4')), (1, 2, c('D')), (2, 3, c('Dm')), (3, 4, c('G')), (4, 5, c('G7')), (5, 6, None)]
    assert [(a, b) for a, b, _ in runs(parts)] == [(0, 2), (2, 3), (3, 5), (5, 6)]


def test_time():
    truth = [(0, 2, c('C')), (2, 4, c('G')), (4, 6, c('Am')), (6, 8, c('F'))]
    x = by_time(truth, truth)
    assert x['root+mm'] == 1 and x['hit'] == 1 and x['extra'] == 0 and x['off'] == 0
    late = [(0, 2.25, c('C')), (2.25, 4, c('G')), (4, 8, c('A'))]
    x = by_time(truth, late)
    assert abs(x['root'] - (2 + 1.75 + 2) / 8) < 1e-9 and abs(x['root+mm'] - 3.75 / 8) < 1e-9
    assert abs(x['hit'] - 2 / 3) < 1e-9 and x['extra'] == 0
    x = by_time(truth, [(0, 4, c('C'))])  # stops talking: the rest is wrong, not left out
    assert abs(x['root'] - 0.25) < 1e-9


def slow_lay(sheet, said, seconds, key):
    """The same laying, by trying everything."""
    said = [(b - a, x) for a, b, x in said]
    up = [((s[0] + key) % 12, s[1], (s[2] + key) % 12) for s in sheet]
    best = 0.0

    def go(i, k, got):
        nonlocal best
        best = max(best, got)
        if i == len(said):
            return
        d, x = said[i]
        go(i + 1, k, got + (d / seconds if k >= 0 and right(up[k], x)[1] else 0))
        for j in range(k + 1, len(up)):
            if right(up[j], x)[1]:
                go(i + 1, j, got + d / seconds + 1 / len(up))
    go(0, -1, 0.0)
    return best / 2


def test_lay():
    sheet = [c(x) for x in ('C', 'G', 'Am', 'F', 'C', 'F', 'G')]
    said = [(i * 2, i * 2 + 2, x) for i, x in enumerate(sheet)]
    own = lay([sheet], said, 14, 1)[0]
    assert np.allclose(own[0], 1) and max(range(12), key=lambda k: own[k][0]) == 0
    up = [(a, b, ((x[0] + 5) % 12, x[1], (x[2] + 5) % 12)) for a, b, x in said]
    assert np.isclose(lay([sheet], up, 14, 1)[0][5][0], 1)
    r = np.random.default_rng(0)
    pool = [c(x) for x in ('C', 'G', 'Am', 'F', 'Dm')]
    for _ in range(30):
        a = [pool[i] for i in r.integers(0, 5, 5)]
        t = np.sort(r.uniform(0, 10, 7))
        b = [(float(t[i]), float(t[i + 1]), pool[r.integers(0, 5)]) for i in range(6)]
        got = lay([a, sheet], b, 10, 1)
        for key in (0, 5, 7):
            assert abs(got[0][key][0] - slow_lay(a, b, 10, key)) < 1e-9
            assert abs(got[1][key][0] - slow_lay(sheet, b, 10, key)) < 1e-9
            for x in range(2):
                assert abs(sum(got[x][key][1:]) / 2 - got[x][key][0]) < 1e-9


if __name__ == '__main__':
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            print('ok', name)
