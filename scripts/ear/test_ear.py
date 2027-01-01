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
        # Two chords whose thirds are soft are two chords, not a song of power chords.
        o = L.tell(heard([(C, 4), (G, 4)] * 10, third=0.25))
        self.assertEqual([at(o, 1), at(o, 5)], ['C', 'G'])

    def test_a_third_nobody_hears_is_the_keys(self):
        loud = {C: (0.6, 30.0), F: (0.1, 20.0), G: (0.6, 20.0)}
        path = np.array([C] * 4 + [D.MIN + F] * 4 + [G] * 4)
        p = mend.keys_third(path, loud, 0, mend.SET)
        self.assertEqual(p.tolist(), [C] * 4 + [F] * 4 + [G] * 4)
        self.assertEqual(mend.keys_third(path, {**loud, F: (0.5, 20.0)}, 0, mend.SET).tolist(), path.tolist())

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
        # A chord of a second says nothing beside four minutes of others.
        self.assertEqual(mend.capo({(0, '', 0): 120.0, (7, '', 7): 120.0, (1, '', 1): 1.0, (8, '', 8): 1.0}, mend.SET)['capo'], 0)


if __name__ == '__main__':
    unittest.main()
