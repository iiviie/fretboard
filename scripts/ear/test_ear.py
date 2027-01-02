"""
What the listener and its tidy-up must do, on songs made of numbers and of plain tones: no recording, no network.

    uv run --no-project --python 3.11 --with-requirements scripts/requirements-audio.txt --with-requirements scripts/requirements-ear.txt python scripts/ear/test_ear.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

import decide as D
import listen as L
import mend
import notes as N
import tab
import tidy as T

C, F, G, AM = 0, 5, 7, D.MIN + 9
BEAT = 0.5


def heard(song, third=1.0, wrong=(), rows=('btc_h_n', 'two_h_n')):
    """What the ears would say of a song of (class, beats) in beats of half a second: `third`, how loud thirds are; `wrong`: {beat: class} told instead."""
    classes = np.array([c for c, n in song for _ in range(n)])
    told = classes.copy()
    for at, c in dict(wrong).items():
        told[at] = c
    frames = int(len(classes) * BEAT * D.FPS)
    at = np.minimum((np.arange(frames) / D.FPS / BEAT).astype(int), len(classes) - 1)
    d = {'seconds': len(classes) * BEAT, 'tune': 0.0}
    p = np.full((frames, 170), -9.0)
    chroma, bass = np.full((frames, 12), 0.02), np.full((frames, 12), 0.01)
    for i, k in enumerate(at):
        family, root = told[k] // 12 * 12, told[k] % 12
        p[i, root * 14 + D.QUALS.index('maj' if family == D.MAJ else 'min')] = -0.1
        for j, tone in enumerate(D.TONES[family]):
            chroma[i, (root + tone) % 12] = third if j == 1 else 1.0
        bass[i, root] = 1.0
    d.update({r: p for r in rows}, chroma_h=chroma, bass=bass, bassloud=np.ones(frames))
    # Beats: two numbers 50 times a second, a beat and a bar's first beat.
    t = np.arange(int(d['seconds'] * 50))
    logit = np.full((len(t), 2), -8.0)
    for b in range(len(classes)):
        logit[int(b * BEAT * 50), 0] = 8
        if b % 4 == 0:
            logit[int(b * BEAT * 50), 1] = 8
    return {**d, 'beat': logit, 'rms': np.full(int(d['seconds'] * 22050 / 512), 0.1)}


ROUND = [(C, 4), (AM, 4), (F, 4), (G, 4)]


def at(o, beat):
    t = (beat + 0.5) * BEAT
    return next(c['chord'] for c in o['chords'] if c['t'] <= t < c['end'])


class Ear(unittest.TestCase):
    def test_hears_a_plain_song(self):
        o = L.tell(heard(ROUND * 6))
        self.assertEqual([at(o, b) for b in (1, 5, 9, 13)], ['C', 'Am', 'F', 'G'])
        self.assertEqual((o['key'], o['bar']['beats'], o['bpm']), ('C', 4, 120))
        self.assertEqual(o['capo']['fret'], 5)  # the F is the one shape here that isn't open, and it lasts as long as the others

    def test_the_same_input_gives_the_same_answer(self):
        d = heard(ROUND * 4, wrong={17: G})
        self.assertEqual(L.tell(d), L.tell(d))

    def test_bare_fifths_are_power_chords_only_where_most_of_the_song_is(self):
        o = L.tell(heard(ROUND * 6, third=0.1))
        self.assertEqual([at(o, b) for b in (1, 5, 9, 13)], ['C5', 'A5', 'F5', 'G5'])
        self.assertNotIn('5', ''.join(c['chord'] for c in L.tell(heard(ROUND * 6, third=0.1), M=None)['chords']))
        # Heard without its parts, where a voice beside them has thirds of its own, the song is judged as one.
        def alone(third, other=-9):  # other: how likely the chord's minor (or major) sounds to the networks beside it
            d = heard(ROUND * 6, third=third)
            at_ = np.arange(len(d['btc_h_n']))
            d['btc_h_n'][at_, d['btc_h_n'].argmax(1) ^ 1] = other
            return {**{k: d[k] for k in ('seconds', 'tune', 'beat', 'rms')}, 'btc_w_n': d['btc_h_n'], 'two_w_n': d['two_h_n'], 'chroma_w': d['chroma_h'], 'bass_w': d['bass']}
        self.assertEqual([at(L.tell(alone(0.1, -3)), b) for b in (1, 5, 9, 13)], ['C5', 'A5', 'F5', 'G5'])
        # Thirds that aren't soft are there, and so are soft ones the networks plainly hear.
        for d in (alone(0.45, -3), alone(0.1)):
            self.assertEqual([at(L.tell(d), b) for b in (1, 5, 9, 13)], ['C', 'Am', 'F', 'G'])
        # Two chords whose thirds are soft are two chords, not a song of power chords.
        o = L.tell(heard([(C, 4), (G, 4)] * 10, third=0.25))
        self.assertEqual([at(o, 1), at(o, 5)], ['C', 'G'])

    def test_soft_thirds_that_fit_no_key_are_an_amplifiers(self):
        four = [(5, 4), (10, 4), (8, 2), (1, 2), (5, 4)]  # F Bb Ab Db, all major: in no scale together, and in F minor without their thirds
        o = L.tell(heard(four * 5, third=0.36))
        self.assertEqual([at(o, b) for b in (1, 5, 8, 10)], ['F5', 'Bb5', 'Ab5', 'Db5'])
        self.assertEqual(o['key'], 'Fm')
        # As soft, but of one key; or of none, and plainly there.
        self.assertNotIn('5', ''.join(c['chord'] for c in L.tell(heard(ROUND * 6, third=0.36))['chords']))
        self.assertNotIn('5', ''.join(c['chord'] for c in L.tell(heard(four * 5, third=0.8))['chords']))
        # A minor key's own major fifth chord is no stranger to it: Am F C E.
        self.assertNotIn('5', ''.join(c['chord'] for c in L.tell(heard([(AM, 4), (F, 4), (C, 4), (4, 4)] * 6, third=0.36))['chords']))

    def test_a_chord_heard_three_ways_on_one_root_is_told_by_its_root(self):
        E = np.full((8, 49), -9.0)
        E[:4, [9, D.SUS + 9, D.MIN + 9]] = -1.1  # A, Asus4 and Am alike
        E[4:, [C, G, F]] = -1.1                  # three roots alike
        w = lambda: [{'from': 0, 'to': 4, 'class': D.SUS + 9, 'chord': (9, 'sus4', 9), 'raw': 0.33}, {'from': 4, 'to': 8, 'class': C, 'chord': (0, '', 0), 'raw': 0.33}]
        a, b = mend.root_only(w(), E, mend.SET)
        self.assertEqual((a['chord'], b['chord'], b['raw']), ((9, '5', 9), (0, '', 0), 0.33))
        self.assertGreater(D.sure(a['raw']), mend.SET['root'])

    def test_beats_with_nothing_of_their_chord_are_cut_out_of_it(self):
        E = np.full((12, 49), -9.0)
        E[:, C] = -0.1
        E[8:, C], E[8:, [F, G, 2, 4]] = -3.0, -1.0
        w = [{'from': 0, 'to': 12, 't': 0.1, 'end': 6.0, 'class': C, 'chord': (0, '', 0), 'raw': 0.7}]
        r = {'E': E, 'grid': np.arange(13) * BEAT}
        a, b = mend.faded(w, r, mend.SET)
        self.assertEqual((a['from'], a['to'], a['t'], a['end'], b['from'], b['to'], b['t'], b['end']), (0, 8, 0.1, 4.0, 8, 12, 4.0, 6.0))
        self.assertTrue(D.sure(a['raw']) > 0.9 > mend.SET['shown'] > D.sure(b['raw']))
        E[10:, C] = 2.0  # two beats are no more than a chord that is late
        self.assertEqual(mend.faded(w, r, mend.SET), w)
        # In the song they stand apart, though the name is the same.
        o = L.tell(heard([(C, 4), (G, 4)] * 6))
        self.assertTrue(all(x['end'] <= y['t'] + 1e-9 for x, y in zip(o['chords'], o['chords'][1:])))

    def test_a_third_nobody_hears_is_the_keys(self):
        loud = {C: (0.6, 30.0), F: (0.1, 20.0), G: (0.6, 20.0)}
        path = np.array([C] * 4 + [D.MIN + F] * 4 + [G] * 4)
        p = mend.keys_third(path, loud, 0, mend.SET)
        self.assertEqual(p.tolist(), [C] * 4 + [F] * 4 + [G] * 4)
        self.assertEqual(mend.keys_third(path, {**loud, F: (0.5, 20.0)}, 0, mend.SET).tolist(), path.tolist())

    def test_a_third_in_doubt_is_the_one_heard_elsewhere_or_left_out(self):
        # In C: an A major that is hardly told from A minor, beside an A minor that is plain.
        path = np.array([C] * 4 + [9] * 4 + [D.MIN + 9] * 4 + [G] * 4)
        E = np.full((16, 49), -9.0)
        E[np.arange(16), path] = -0.1
        E[4:8, D.MIN + 9] = -1.5
        chroma = np.full((int(16 * BEAT * D.FPS) + 1, 12), 0.01)
        chroma[:, [9, 4]] = 1.0
        r = {'key': 0, 'S': np.eye(16), 'E': E, 'grid': np.arange(17) * BEAT, 'long': np.ones(16)}
        p, bare, either = mend.doubtful({'chroma_h': chroma}, r, path, mend.SET)
        self.assertEqual((p[4:8].tolist(), bare.any()), ([D.MIN + 9] * 4, False))
        # With no plain one anywhere, its third isn't claimed.
        alone = np.where(path == D.MIN + 9, C, path)
        p, bare, either = mend.doubtful({'chroma_h': chroma}, r, alone, mend.SET)
        self.assertEqual((p.tolist(), bare.nonzero()[0].tolist()), (alone.tolist(), [4, 5, 6, 7]))
        # How sure it is there is how sure its root is, whichever the third.
        w = mend.by_root([{'from': 4, 'to': 8, 'class': 9, 'raw': 0.6}, {'from': 8, 'to': 12, 'class': C, 'raw': 0.4}], E, either)
        self.assertGreater(w[0]['raw'], 0.95)
        self.assertEqual(w[1]['raw'], 0.4)
        # One whose third sounds is what it is, in the key or not.
        chroma[:, 1] = 0.8
        p, bare, either = mend.doubtful({'chroma_h': chroma}, r, path, mend.SET)
        self.assertEqual((p.tolist(), bare.any()), (path.tolist(), False))

    def test_a_count_nobody_beats_is_taken_slow_and_without_bars(self):
        d = {**heard(ROUND * 6), 'there': {'drums': 0.0, 'guitar': 0.1}}
        o = L.tell(d)
        self.assertEqual((o['bpm'], o['bar'], o.get('bars'), o['noGuitar']), (60, None, None, True))
        self.assertTrue(np.allclose(np.diff(o['beats']), 2 * BEAT))
        o = L.tell({**d, 'there': {'drums': 0.6, 'guitar': 0.9}})
        self.assertEqual((o['bpm'], o['bar']['beats'], 'noGuitar' in o), (120, 4, False))

    def test_bars_of_many_lengths_are_no_bars(self):
        self.assertTrue(L.counted(list(range(0, 80, 4)), np.arange(81.0)))
        self.assertFalse(L.counted([0, 4, 7, 11, 16, 20, 23, 27, 32], np.arange(81.0)))

    def test_a_stretch_counted_twice_as_fast_is_counted_like_the_rest(self):
        d = heard(ROUND * 12)
        for b in range(40, 52):  # six seconds with the half beats too: under a tenth of the song
            d['beat'][int((b + .5) * BEAT * 50), 0] = 4
        o = L.tell(d)
        self.assertLess(np.abs(np.diff(o['beats']) - BEAT).max(), .1)
        self.assertEqual(o['bar']['beats'], 4)

    def test_a_beat_hardly_heard_between_two_alike_is_no_chord(self):
        grid = np.arange(13) * BEAT
        w = lambda raw, long=1: [dict(t=a * BEAT, end=b * BEAT, **{'from': a, 'to': b}, chord=c, raw=r) for a, b, c, r in ((0, 4, 'Em', .9), (4, 4 + long, 'Am', raw), (4 + long, 12, 'Em', .9))]
        self.assertEqual([(o['chord'], o['from'], o['to'], o['end']) for o in mend.flickers(w(.02), grid, mend.SET)], [('Em', 0, 12, 6.0)])
        for plain in (w(.95), w(.02, 2)):  # heard well, or longer: it is there
            self.assertEqual(mend.flickers(plain, grid, mend.SET), plain)

    def test_rounds_agree_unless_one_is_plainly_otherwise(self):
        path = np.array([C, C, G, G] * 3)
        path[6] = AM
        E = np.full((12, 49), -4.0)
        E[np.arange(12), np.array([C, C, G, G] * 3)] = -0.5
        rounds = {('A', 1): [[0, 4], [4, 8], [8, 12]]}
        E[6, AM] = -0.4
        self.assertEqual(mend.agree(path, E, rounds, mend.SET)[6], G)
        E[6, AM], E[6, G] = 0.0, -5.0
        self.assertEqual(mend.agree(path, E, rounds, mend.SET)[6], AM)

    def test_one_name_for_a_chord_in_every_round(self):
        w = [{'from': 4 * i, 'to': 4 * i + 4, 'class': C, 'raw': 0.5, 'chord': (0, q, 0)} for i, q in enumerate(('7', '', '7'))]
        mend.same_names(w, np.zeros((12, 49)), {('A', 1): [[0, 4], [4, 8], [8, 12]]}, mend.SET)
        self.assertEqual({o['chord'][1] for o in w}, {'7'})

    def test_a_capo_only_where_it_opens_plainly_more_of_the_song(self):
        self.assertEqual(mend.capo({(0, '', 0): 60.0, (7, '', 7): 60.0}, mend.SET)['capo'], 0)
        high = mend.capo({(1, '', 1): 60.0, (8, '', 8): 60.0, (10, 'm', 10): 60.0, (6, '', 6): 60.0}, mend.SET)
        self.assertEqual((high['capo'], high['shapes'][(1, '', 1)]), (6, 'G'))  # G, D, Em and C, all open; on 1 the F isn't
        # G, B, C and Cm: on 3 a barre chord is still left for half as long as on none, so none.
        creep = {(7, '', 7): 56.0, (11, '', 11): 52.0, (0, '', 0): 56.0, (0, 'm', 0): 49.0}
        self.assertEqual(mend.capo(creep, mend.SET, 7)['capo'], 0)
        # Spelt as in the key of the shapes.
        self.assertEqual(mend.capo({(11, '', 11): 9.0, (4, '', 4): 90.0, (9, '', 9): 90.0, (8, '', 8): 9.0}, mend.SET, 4)['shapes'][(8, '', 8)], 'G#')
        # A chord of a second says nothing beside four minutes of others.
        self.assertEqual(mend.capo({(0, '', 0): 120.0, (7, '', 7): 120.0, (1, '', 1): 1.0, (8, '', 8): 1.0}, mend.SET)['capo'], 0)


def maps(notes, seconds, strings=True):
    """What a listener would say of these notes: (t, off, string, fret)"""
    T = int(seconds * N.FPS)
    m = dict(onset=np.zeros((T, 88)), note=np.zeros((T, 88)), string=np.zeros((T, 6, 24)) if strings else None, bar=.5, by='made up')
    for t, off, s, f in notes:
        i, j, p = round(t * N.FPS), round(off * N.FPS), N.OPEN[s] + f - 21
        m['onset'][i, p] = .95
        m['note'][i:j, p] = .9
        if strings:
            m['string'][i:j, 5 - s, f + 1] = .95
    return m


class Tab(unittest.TestCase):
    BARS = 8
    SONG = dict(seconds=16.0, bpm=120, beats=[i / 2 for i in range(33)], per=4, bars=[2.0 * i for i in range(8)], sections=[dict(kind='A', t=0.0, end=8.0), dict(kind='B', t=8.0, end=16.0)], capo=0)
    SHAPE = [(0, 3), (1, 2), (2, 0), (3, 0)]
    SURE = dict(mean=[0.0] * 11, spread=[1.0] * 11, weights=[0.0] * 11 + [5.0])

    def strums(self, places, a=0, b=8):
        return [(2 * i + p / 4, 2 * i + p / 4 + .2, s, f) for i in range(a, b) for p in places for s, f in self.SHAPE]

    def rhythm(self, notes, song=None):
        return [(x['kind'], x['grid'], x['hits'], x['way']) for x in tab.tell(song or self.SONG, maps(notes, 16, False), 'guitar')['rhythm']]

    def test_the_song_has_the_rhythm_that_comes_back_in_its_bars(self):
        once = [(3.25, 3.4, 5, 7)]  # struck once: not of the pattern
        o = tab.tell(self.SONG, maps(self.strums((0, 3, 4, 7)) + once, 16, False), 'guitar')
        self.assertEqual(self.rhythm(self.strums((0, 3, 4, 7)) + once), [(None, 2, [0, 3, 4, 7], 'strum')])
        self.assertEqual((o['heard'], o['capo']), ([], 0))

    def test_one_that_isnt_plain_is_eighths_or_each_beat(self):
        # Another one in every bar; then one with next to nothing between the beats.
        some = [(0, 1, 3, 4, 5, 7), (0, 2, 3, 5, 6, 7), (1, 2, 4, 5, 7), (0, 1, 2, 4, 6, 7)]
        self.assertEqual(self.rhythm([x for i in range(8) for x in self.strums(some[i % 4], i, i + 1)]), [(None, 2, list(range(8)), 'strum')])
        few = [(0, 3), (2, 4), (4, 7), (0, 6)]
        self.assertEqual(self.rhythm([x for i in range(8) for x in self.strums(few[i % 4], i, i + 1)]), [(None, 2, [0, 2, 4, 6], 'strum')])

    def test_a_rhythm_is_counted_from_where_the_bars_begin(self):
        # Three beats before the first whole bar, and a bar of two in the middle: the bars after them begin where they begin.
        beats, bars = [i / 2 for i in range(38)], [0.0, 1.5, 3.5, 5.5, 7.5, 8.5, 10.5, 12.5, 14.5, 16.5]
        song = {**self.SONG, 'seconds': 18.5, 'beats': beats, 'bars': bars, 'sections': []}
        whole = [b for b in bars if b not in (0.0, 7.5)]
        for places in ((0, 4, 10, 14), (0, 4, 6, 10, 12, 14)):  # Wicked Game's and The Man Who Sold the World's, in sixteenths
            notes = [(b + p / 8, b + p / 8 + .1, s, f) for b in whole for p in places for s, f in self.SHAPE]
            r = tab.tell(song, maps(notes, 19, False), 'guitar')['rhythm'][0]
            self.assertEqual([h * 4 // r['grid'] for h in r['hits']], list(places))

    def test_a_song_of_odd_bars_alone_has_no_rhythm_to_count(self):
        song = {**self.SONG, 'bars': [1.5 * i for i in range(10)], 'seconds': 14.9, 'beats': [i / 2 for i in range(30)]}
        self.assertEqual(self.rhythm(self.strums((0, 3, 4, 7)), song), [])

    def test_beats_told_late_make_no_triplets(self):
        late = [(t - .04, o - .04, s, f) for t, o, s, f in self.strums((1, 3, 5, 7))]
        self.assertEqual(self.rhythm(late), [(None, 2, [1, 3, 5, 7], 'strum')])

    def test_where_bars_cant_be_told_every_beat_is_struck_alike(self):
        unknown = {**self.SONG, 'known': False, 'sections': []}
        for places, hits in (((0, 2, 4, 6, 7), [0, 2, 4, 6]), (range(8), list(range(8)))):  # once in four beats is not every beat's
            r = tab.tell(unknown, maps(self.strums(places), 16, False), 'guitar')['rhythm']
            self.assertEqual([(x['kind'], x['grid'], x['hits'], x['way']) for x in r], [(None, 2, hits, 'strum')])

    def test_silence_has_no_rhythm(self):
        self.assertEqual(tab.tell(self.SONG, maps([], 16, False), 'guitar')['rhythm'], [])

    def test_nobody_strums_faster_than_a_hand_can(self):
        quick = {**self.SONG, 'bpm': 240, 'beats': [i / 4 for i in range(65)], 'bars': [float(i) for i in range(16)], 'sections': []}
        r = tab.rhythms([dict(t=i / 16, off=i / 16 + .05, midi=60, conf=.9, string=3, fret=5) for i in range(256)], quick, False)
        self.assertEqual((r[0]['grid'], r[0]['hits']), (2, [0, 2, 4, 6]))

    def test_a_piano_s_sixteenths_are_no_strum(self):
        r = tab.tell(self.SONG, maps([(i / 8, i / 8 + .1, s, f) for i in range(128) for s, f in self.SHAPE], 16, False), 'band')['rhythm']
        self.assertEqual({(x['grid'], len(x['hits'])) for x in r}, {(2, 8)})

    def test_picking_is_told_only_by_a_listener_that_hears_strings(self):
        picked = [(2 * i + p / 4, 2 * i + p / 4 + .2, *self.SHAPE[k]) for i in range(8) for p, k in enumerate((0, 1, 2, 3, 2, 1, 2, 3))]
        r = tab.tell(self.SONG, maps(picked, 16), 'guitar')['rhythm'][0]
        self.assertEqual((r['way'], r['strings']), ('pick', [0, 1, 2, 3, 2, 1, 2, 3]))
        self.assertEqual(tab.tell(self.SONG, maps(picked, 16, False), 'guitar')['rhythm'][0]['way'], 'strum')

    def test_heard_bars_need_strings_trust_and_a_guitar(self):
        notes, loud = self.strums((0, 2, 4, 6)), np.full(1600, .1)
        o = tab.tell(self.SONG, maps(notes, 16), 'guitar', loud, self.SURE)
        self.assertEqual([(r['t'], r['end']) for r in o['heard']], [(0.0, 16.0)])
        self.assertEqual(sorted({(s, f) for *_, s, f, _ in o['heard'][0]['notes']}), self.SHAPE)
        for m, source, trust in ((maps(notes, 16, False), 'guitar', self.SURE), (maps(notes, 16), 'band', self.SURE), (maps(notes, 16), 'guitar', None)):
            self.assertEqual(tab.tell(self.SONG, m, source, loud, trust)['heard'], [])
        unsure = {**self.SURE, 'weights': [0.0] * 11 + [1.0]}
        self.assertEqual(tab.tell(self.SONG, maps(notes, 16), 'guitar', loud, unsure)['heard'], [])

    def test_a_capo_stays_where_nothing_is_heard_behind_it(self):
        loud, song = np.full(1600, .1), {**self.SONG, 'capo': 2}
        up = [(t, o, s, f + 2) for t, o, s, f in self.strums((0, 2, 4, 6))]
        o = tab.tell(song, maps(up, 16), 'guitar', loud, self.SURE)
        self.assertEqual((o['capo'], sorted({(s, f) for *_, s, f, _ in o['heard'][0]['notes']})), (2, self.SHAPE))
        # A low open E can't be played with one on: then there is none.
        low = self.strums((0, 2, 4, 6)) + [(2 * i + .5 * k, 2 * i + .5 * k + .2, 0, 0) for i in range(8) for k in range(1, 4, 2)]
        low = [n for n in low if not (n[2:] == (0, 3) and n[0] % 1 == .5)]
        self.assertEqual(tab.tell(song, maps(low, 16), 'guitar', loud, self.SURE)['capo'], 0)


if __name__ == '__main__':
    unittest.main()
