"""scripts/words_place.py on a made-up song: noise where a line is sung, and the made-up words a recogniser would hear there, seconds off as it is.
python -m pytest lab/lyric-times, or run this file."""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../scripts"))
import words_place as W  # noqa: E402

SR = W.SR
PARTS = ("ba ko di lum tra ven so mir pel gan tu res fi dor wex nal hob cit jun yad").split()


def verse(seed, n=24, twins=True):
    """n lines of made-up words 4 to 6 s apart; every eighth is the same one (a chorus)."""
    rng = np.random.default_rng(seed)
    word = lambda: "".join(rng.choice(PARTS, rng.integers(1, 4)))
    texts = [" ".join(word() for _ in range(5)) for _ in range(n)]
    if twins:
        for i in range(7, n, 8):
            texts[i] = texts[7]
    return [{"start": round(float(t), 2), "text": x} for t, x in zip(np.cumsum(rng.uniform(4, 6, n)) + 8, texts)]


def sing(song, seconds, late=0.0, seed=5):
    """The voice and what was heard of it, for [(when, words)]: each line lasts 3 s. `late`: how far off the recogniser's times are, at most."""
    rng = np.random.default_rng(seed)
    x = rng.normal(0, 1e-3, int(seconds * SR)).astype(np.float32)
    passes = [[], []]
    for t, text in song:
        a = int(t * SR)
        x[a : a + 3 * SR] += rng.normal(0, 0.1, len(x[a : a + 3 * SR]))
        words = text.split()
        for p in passes:
            off = rng.uniform(-late, late)
            p += [{"t": t + off + i * 3 / len(words), "end": t + off + (i + 1) * 3 / len(words), "w": w, "p": 0.9} for i, w in enumerate(words)]
    v = W.Voice.__new__(W.Voice)
    v.hear(x)
    return v, {"passes": passes}


def place(song, lines, seconds=200, **how):
    v, heard = sing(song, seconds, **how)
    return W.run({"heard": heard, "lines": lines}, v)


def agrees(r, want):
    """The lines asked for, in order, each within a fifth of a second."""
    assert [a[0] for a in r["at"]] == [n for n, _ in want]
    assert all(abs(a[1] - t) <= 0.2 for a, (_, t) in zip(r["at"], want))
    assert all(a[1] < a[2] <= b[1] + 0.01 for a, b in zip(r["at"], r["at"][1:]))


def test_one_shift_though_the_recogniser_is_seconds_off():
    lines = verse(1)
    agrees(place([(l["start"] + 6, l["text"]) for l in lines], lines, late=0.9), [(i, l["start"] + 6) for i, l in enumerate(lines)])


def test_a_verse_left_out():
    lines = verse(2)
    gone = lines[14]["start"] - lines[9]["start"]
    want = [(i, l["start"] - (gone if i >= 14 else 0)) for i, l in enumerate(lines) if not 9 <= i < 14]
    r = place([(t, lines[i]["text"]) for i, t in want], lines, late=0.5)
    agrees(r, want)
    assert set(r["left"]) == {9, 10, 11, 12, 13} and len(r["runs"]) == 2


def test_lines_sung_once_more_are_said_once_more():
    lines = verse(3, twins=False)
    more = lines[12]["start"] - lines[9]["start"]
    want = [(i, l["start"]) for i, l in enumerate(lines[:12])] + [(i, lines[i]["start"] + more) for i in range(9, 24)]
    agrees(place([(t, lines[i]["text"]) for i, t in want], lines), want)


def test_another_song_has_no_place():
    song = [(l["start"], l["text"]) for l in verse(4)]
    assert place(song, verse(40))["at"] == []


def test_lines_past_the_end_or_over_silence_are_left_out():
    lines = verse(5)
    r = place([(l["start"], l["text"]) for l in lines[:16]], lines, seconds=lines[20]["start"])
    agrees(r, [(i, l["start"]) for i, l in enumerate(lines[:16])])


def test_hindi_is_matched_in_either_writing():
    assert W.fold("पानी") == W.fold("paani") and W.fold("ज़मीन") == W.fold("zameen")
    lines = [{"start": 10.0 + 5 * i, "text": t} for i, t in enumerate(["paani ki dukaan mein", "lakdi ka darwaza", "peeli gaadi sadak par", "kagaz ki naav", "mez par kitaab"])]
    said = ["पानी की दुकान में", "लकड़ी का दरवाज़ा", "पीली गाड़ी सड़क पर", "काग़ज़ की नाव", "मेज़ पर किताब"]
    agrees(place([(l["start"] - 3, s) for l, s in zip(lines, said)], lines, seconds=45), [(i, l["start"] - 3) for i, l in enumerate(lines)])


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
            print("ok", name)
