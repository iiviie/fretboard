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


def test_the_end_of_a_line_is_no_other_line():
    """"So you think you can tell" ends as a line of its own does, "think you can tell"; where the singer breathes in it, that one isn't sung there too."""
    lines = verse(1, twins=False)
    tail = " ".join(lines[3]["text"].split()[2:])
    lines[20]["text"] = tail
    song = [(l["start"], l["text"]) for l in lines]
    v, heard = sing(song, 200)
    a = int((lines[3]["start"] + 1.2 - 0.6) * SR)
    # A breath before those words: longer than what ends a line by its sound alone.
    x = np.random.default_rng(5).normal(0, 1e-3, int(200 * SR)).astype(np.float32)
    for t, _ in song:
        k = int(t * SR)
        x[k : k + 3 * SR] += np.random.default_rng(k).normal(0, 0.1, 3 * SR)
    x[a : a + int(0.6 * SR)] = 0
    v.hear(x)
    agrees(W.run({"heard": heard, "lines": lines}, v), [(i, l["start"]) for i, l in enumerate(lines)])


def test_each_word_has_its_own_moment():
    # Two words sung at once, then three late: the line's length alone would put them far off.
    when = [10.0, 10.3, 12.5, 12.9, 13.3]
    text = "bakodi lumtra vensomir pelgan turesfi"
    heard = [{"t": t + d, "end": t + d + 0.25, "w": w, "p": 0.9} for d in (0.0,) for t, w in zip(when, text.split())]
    again = [{**w, "t": w["t"] + 0.1, "end": w["end"] + 0.1} for w in heard]
    at, end, sure = W.word_times(text, 10.0, 13.5, 20.0, [heard, again])
    assert sure == 4 and len(at) == 5 and all(abs(a - t) <= 0.11 for a, t in zip(at, when)) and abs(end - 13.75) <= 0.02
    # A word one pass alone heard isn't sure: it stands between its neighbours.
    at, _, sure = W.word_times(text, 10.0, 13.5, 20.0, [heard[:2] + heard[3:], again])
    assert sure == 3 and at[1] < at[2] < at[3]
    # Nobody heard any: they share the line.
    at, end, sure = W.word_times(text, 10.0, 13.5, 20.0, [[], []])
    assert sure == 0 and at == sorted(at) and at[0] == 10.0 and end == 13.5


def test_a_line_goes_on_to_its_last_word_though_the_voice_stops_in_between():
    text = "bakodi lumtra vensomir pelgan turesfi"
    heard = [{"t": t, "end": t + 1, "w": w, "p": 0.9} for t, w in zip([10.0, 11.5, 17.0, 20.0, 24.0], text.split())]
    at, end, sure = W.word_times(text, 10.0, 12.6, 30.0, [heard, heard])
    assert sure == 4 and at[-1] == 24.0 and end == 25.0
    # Never into the next line.
    assert W.word_times(text, 10.0, 12.6, 24.3, [heard, heard])[1] <= 24.3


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


def test_first_and_last_lines_nobody_heard_are_there_where_the_voice_is():
    lines = verse(6, twins=False)
    sung = [(l["start"], l["text"]) for l in lines]
    voice, heard = sing(sung, lines[-1]["start"] + 9)
    heard["passes"] = [[w for w in p if lines[2]["start"] - 1 < w["t"] < lines[-2]["start"] - 1] for p in heard["passes"]]
    agrees(W.run({"heard": heard, "lines": lines}, voice), [(i, l["start"]) for i, l in enumerate(lines)])
    # … and not where it is silent.
    voice, heard = sing(sung[2:-2], lines[-1]["start"] + 9)
    agrees(W.run({"heard": heard, "lines": lines}, voice), [(i, l["start"]) for i, l in enumerate(lines)][2:-2])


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
