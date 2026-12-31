"""python lab/lyric-times/test_measure.py: the measure against a made-up voice whose entries are known exactly."""
import unittest

import numpy as np

import measure as m


def voice(at, seconds, length=1.2, seed=0):
    """Noise at the moments given, over a murmur 50 dB under it."""
    rng = np.random.default_rng(seed)
    x = 0.0006 * rng.standard_normal(int(seconds * m.SR))
    for t in at:
        a = int(t * m.SR)
        x[a : a + int(length * m.SR)] += 0.2 * rng.standard_normal(len(x[a : a + int(length * m.SR)]))
    return m.level(x.astype(np.float32))


class Measure(unittest.TestCase):
    def setUp(self):
        gaps = np.random.default_rng(3).uniform(2.2, 6, 30)
        self.at = 12 + np.cumsum(gaps)
        self.db = voice(self.at, self.at[-1] + 15)

    def test_entries_are_found_where_they_are(self):
        found = m.entries(self.db)
        self.assertEqual(len(found), len(self.at))
        self.assertLess(np.abs(found - self.at).max(), 0.05)

    def test_a_known_shift_comes_back(self):
        for d in (-7.4, -1.35, -0.3, 0, 0.3, 1.35, 7.4):
            v = m.by_voice(self.db, self.at + d)
            self.assertAlmostEqual(m.told(v["off"])["median"], d, delta=0.05)
            self.assertGreater(v["rise"] - v["other"], 3)
            for third in v["thirds"]:
                self.assertAlmostEqual(third, d, delta=0.1)

    def test_drift_shows_in_the_thirds(self):
        v = m.by_voice(self.db, self.at + np.linspace(-2, 2, len(self.at)))
        self.assertLess(v["thirds"][0], -0.8)
        self.assertGreater(v["thirds"][-1], 0.8)

    def test_a_line_sung_on_from_the_one_before_isnt_counted(self):
        v = m.by_voice(self.db, np.sort(np.append(self.at, self.at[5] + 1.0)))
        self.assertEqual(sum(x is None for x in v["off"]), 1)

    def test_lines_that_belong_nowhere_agree_on_nothing(self):
        v = m.by_voice(self.db, np.sort(np.random.default_rng(9).uniform(12, self.at[-1], 30)))
        self.assertLess(v["rise"] - v["other"], 3)

    def heard(self, texts):
        """A listener whose words begin early."""
        return [{"t": t - 0.3 + 0.4 * k, "end": t + 0.3 + 0.4 * k, "w": w} for t, line in zip(self.at, texts) for k, w in enumerate(line.split())]

    def test_words_say_where_a_line_is_sung(self):
        # The same refrain every other line.
        texts = ["one two three" if i % 2 else f"lone{i} word{i} here{i}" for i in range(len(self.at))]
        for d in (-7.4, -1.35, 0, 2, 25):
            _, off = m.by_words(self.db, list(self.at + d), list(self.at + d + 1.2), texts, self.heard(texts))
            self.assertGreater(m.told(off)["n"], 0.9 * len(self.at))
            self.assertAlmostEqual(m.told(off)["median"], d, delta=0.05)

    def test_words_of_another_cut_show_part_by_part(self):
        texts = [f"lone{i} word{i} here{i}" for i in range(len(self.at))]
        moved = self.at + np.where(np.arange(len(self.at)) < 15, 7.0, -8.0)
        _, off = m.by_words(self.db, list(moved), list(moved + 1.2), texts, self.heard(texts))
        self.assertAlmostEqual(np.median([x for x in off[:12] if x is not None]), 7, delta=0.05)
        self.assertAlmostEqual(np.median([x for x in off[18:] if x is not None]), -8, delta=0.05)

    def test_words_that_arent_sung_are_nowhere(self):
        texts = [f"lone{i} word{i} here{i}" for i in range(len(self.at))]
        about = m.places(list(self.at), list(self.at + 1.2), [f"other{i} thing{i}" for i in range(len(self.at))], self.heard(texts))
        self.assertEqual([x for x in about if x is not None], [])

    def test_hindi_compares_in_either_script(self):
        self.assertEqual(m.norm("दिल मेरा", True), m.norm("dil mera", True))


if __name__ == "__main__":
    unittest.main()
