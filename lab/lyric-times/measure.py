"""
How far the words on a song's pages light up from where the voice begins, line by line. Measures only.

  python lab/lyric-times/measure.py --shown shown.json --cache <the .cache with the stems> [--heard <folder> --words <folder>] [--check]

shown.json is what shown.ts wrote. "Off" is always shown less sung: above zero the line lights up late, below it early.

By the voice part (always): the song's shift is the one that puts the lines' beginnings where the voice rises most
(as scripts/words_shift.py finds it); then each line is held against the nearest clear entry of the voice within NEAR
seconds of there. A line that is sung on from the one before has no entry, and is not counted.

By the words (--heard): what a listener program heard in the voice part (faster-whisper's small model
with word times will do), [{"t", "end", "w"}] a song, matched to the lines' own
words, a few lines at a time. It doesn't lean on the shift above, so the two can disagree, and each part of the song has
its own: words made for another cut or performance show here.

--check moves every page's lines by known amounts and says how well the voice part gives them back.
Only times and counts are printed, never words.
"""
import argparse
import json
import os
import re
import subprocess
import unicodedata

import numpy as np

SR = 8000
HOP = 160  # 20 ms
DT = HOP / SR
REACH = 10.0
NEAR = 0.8
CLEAR = 10.0  # dB the voice rises by at a clear entry


def level_of(path):
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return level(np.frombuffer(pcm, dtype=np.float32))


def level(x):
    n = len(x) // HOP
    db = 20 * np.log10(np.sqrt((x[: n * HOP].reshape(n, HOP) ** 2).mean(1)) + 1e-5)
    # What is 40 dB under the singing is silence, however deep: a split's faint leftovers aren't an entry.
    return np.maximum(db, np.percentile(db, 90) - 40)


def entries(db):
    """Where the voice comes in: a rise of CLEAR dB from the quarter second before to the quarter second after, to singing."""
    k = int(round(0.25 / DT))
    total = np.concatenate([[0], np.cumsum(db)])
    i = np.arange(k, len(db) - k)
    after, before = (total[i + k] - total[i]) / k, (total[i] - total[i - k]) / k
    rise = after - before
    loud = np.percentile(db, 90) - 20
    out = []
    for j in np.argsort(-rise):
        if rise[j] < CLEAR:
            break
        if after[j] >= loud and all(abs(i[j] - o) > k for o in out):
            out.append(i[j])
    return np.sort(np.array(out, dtype=float)) * DT


def pattern(db, starts, reach=REACH):
    """The shift that puts the lines' beginnings where the voice rises most: (shift, dB there, dB at the best other one)."""
    k = int(round(0.5 / DT))
    total = np.concatenate([[0], np.cumsum(db)])
    shifts = np.arange(-reach, reach + DT / 2, DT)
    rise = np.full(len(shifts), -np.inf)
    for n, s in enumerate(shifts):
        i = np.round((np.asarray(starts) + s) / DT).astype(int)
        i = i[(i >= k) & (i <= len(db) - k)]
        if len(i) >= max(3, 0.7 * len(starts)):
            rise[n] = np.mean((total[i + k] - 2 * total[i] + total[i - k]) / k)
    b = int(np.argmax(rise))
    other = rise[np.abs(shifts - shifts[b]) > 0.5]
    return float(shifts[b]), float(rise[b]), float(other.max())


def by_voice(db, starts):
    starts = np.asarray(starts, dtype=float)
    shift, rise, other = pattern(db, starts)
    clear = entries(db)
    off = []
    for s in starts:
        d = clear - (s + shift)
        near = d[np.abs(d) <= NEAR]
        off.append(None if not len(near) else -float(shift + near[np.argmin(np.abs(near))]))
    third = max(6, len(starts) // 3)
    thirds = [-pattern(db, starts[a : a + third])[0] for a in (0, (len(starts) - third) // 2, len(starts) - third)] if len(starts) >= 12 else []
    return {"off": off, "whole": -shift, "rise": rise, "other": other, "thirds": thirds}


DEVANAGARI = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह", "kkggncqjjnttddnttddnppbbmyrlvsssh"))


def norm(text, sound=False):
    """A line's words, plain. `sound`: their consonants alone, so Hindi in either script compares."""
    text = unicodedata.normalize("NFKD", text.lower().replace("’", "'"))
    if not sound:
        return re.sub(r"[^\w]+", " ", re.sub(r"[\u0300-\u036f']", "", text)).split()
    text = "".join(DEVANAGARI.get(c, "n" if c in "\u0901\u0902" else "" if "\u0900" <= c <= "\u097f" else c) for c in text)
    for of, to in (("chh", "q"), ("ch", "c"), ("sh", "s"), ("w", "v"), ("z", "j"), ("ph", "f"), ("f", "p"), ("q", "c")):
        text = text.replace(of, to)
    words = [re.sub(r"(.)\1+", r"\1", re.sub(r"[^a-z]|[aeiouy]|(?<=.)h", "", w)) for w in text.split()]
    return [w or "-" for w in words]


def places(starts, ends, texts, heard, size=5):
    """
    Where lines are really sung, by the words heard: for each line the shift at which it and its neighbours (`size` lines)
    have the most of their words heard within a second of their place, or None when no shift is clearly the best.
    A rare word says more than a common one. This finds lines that are half a minute away, which the voice alone can't.
    """
    sound = any("\u0900" <= c <= "\u097f" for h in heard for c in h["w"])
    said = {}
    for h in heard:
        for w in norm(h["w"], sound):
            if len(w) > 1:
                said.setdefault(w, []).append(h["t"])
    shifts = np.arange(-40, 40.01, 0.25)
    score = np.zeros((len(texts), len(shifts)))
    for n, text in enumerate(texts):
        words = norm(text, sound)
        # A line's end is the next one's beginning: it is sung faster than that, at about 0.4 s a word.
        span = min(ends[n] - starts[n], 0.4 * len(words))
        for i, w in enumerate(words):
            if w in said:
                at = starts[n] + span * i / len(words) + shifts
                score[n] += (np.abs(np.subtract.outer(at, said[w])).min(1) <= 1) / len(said[w]) ** 0.5
    out = []
    for n in range(len(texts)):
        a = max(0, min(n - size // 2, len(texts) - size))
        sum_ = score[a : a + size].sum(0)
        b = int(np.argmax(sum_))
        other = sum_[np.abs(shifts - shifts[b]) > 2.5].max()
        # The middle of the shifts that do as well as the best one.
        good = shifts[(sum_ >= 0.95 * sum_[b]) & (np.abs(shifts - shifts[b]) <= 1.5)]
        out.append(float(good.mean()) if sum_[b] >= 2 and sum_[b] >= 1.5 * other else None)
    return out


def by_words(db, starts, ends, texts, heard, at=None, size=5):
    """
    For each line: shown less sung, or None. The words heard say about where the line is sung (`places`), the voice's
    clear entry there says exactly when. `at`: the word a line is timed by where that isn't its first (a chords page: the
    one under the line's first chord). Inside a line there is no entry, so the time is the listener's own for that word.
    """
    about = places(starts, ends, texts, heard, size)
    clear = entries(db)
    # To the second by the words; closer by the voice's rise at the lines around that moved alike.
    fine = list(about)
    for n, d in enumerate(about):
        near = [starts[i] + d for i in range(max(0, n - size + 1), min(len(about), n + size)) if d is not None and about[i] is not None and abs(about[i] - d) <= 1]
        if len(near) >= size:
            fine[n] = d + pattern(db, near, 1.5)[0]
    sound = any("\u0900" <= c <= "\u097f" for h in heard for c in h["w"])
    said = [(w, h["t"]) for h in heard for w in norm(h["w"], sound)]
    out = []
    for n, d in enumerate(about if at else fine):
        word = at[n] if at else 0
        words = norm(texts[n], sound)
        if d is None or word is None or word >= len(words):
            out.append(None)
            continue
        # (On a chords page `starts` is when that word is due.)
        came = clear if word == 0 else np.array([t for w, t in said if w == words[word]])
        near = came[np.abs(came - (starts[n] + d)) <= (1.5 if at else NEAR)] if len(came) else came
        out.append(starts[n] - float(near[np.argmin(np.abs(near - (starts[n] + d)))]) if len(near) else None)
    return about if at else fine, out


def told(off):
    v = np.array([x for x in off if x is not None])
    if not len(v):
        return None
    q = np.percentile(v, [10, 25, 50, 75, 90])
    return {"n": len(v), "of": len(off), "median": q[2], "mid": (q[1], q[3]), "most": (q[0], q[4]), "over": float(np.mean(np.abs(v) > 0.3))}


def line(name, t):
    if not t:
        return f"    {name}: nothing to measure"
    return f"    {name}: {t['median']:+.2f} s · half within {t['mid'][0]:+.2f} … {t['mid'][1]:+.2f}, 80% within {t['most'][0]:+.2f} … {t['most'][1]:+.2f} · over 0.3 s: {t['over']:.0%} · {t['n']} of {t['of']} lines"


def main():
    a = argparse.ArgumentParser()
    for name in ("shown", "cache"):
        a.add_argument(f"--{name}", required=True)
    for name in ("heard", "words", "out"):
        a.add_argument(f"--{name}")
    a.add_argument("--check", action="store_true")
    a = a.parse_args()
    read = lambda *p: json.load(open(os.path.join(*p))) if os.path.exists(os.path.join(*p)) else None
    result = {}
    for song, s in read(a.shown).items():
        if "none" in s:
            print(f"{song}: {s['none']}")
            continue
        db = level_of(os.path.join(a.cache, "stems/htdemucs_6s", song, "vocals.flac"))
        heard, texts = (read(a.heard, f"{song}.json"), read(a.words, f"{song}.pages.json")) if a.heard and a.words else (None, None)
        print(song)
        result[song] = {}
        for page, p in s["pages"].items():
            if not p:
                continue
            # Lines the words have after the recording's end light nothing.
            lines = [x for x in p["lines"] if x["start"] < len(db) * DT - 1]
            starts = [x["start"] for x in lines]
            past = f"; {len(p['lines']) - len(lines)} lines past the end left out" if len(lines) < len(p["lines"]) else ""
            v = by_voice(db, starts)
            print(f"  {page} (from {p['from']}, moved {p['moved']:+.2f}): whole song {v['whole']:+.2f} s, {v['rise']:.1f} dB there, {v['other']:.1f} at most elsewhere; its thirds {' '.join(f'{x:+.2f}' for x in v['thirds'])}{past}")
            print(line("by the voice", told(v["off"])))
            w = None
            if heard and texts and texts.get(page):
                about, w = by_words(db, starts, [x["end"] for x in lines], texts[page][: len(starts)], heard, [x.get("over") for x in lines] if page == "chords" else None)
                print(line("by the words", told(w)))
                known = [None if x is None else -x for x in about]
                print("    along the song, 6 parts: " + " ".join("?" if not (v_ := [x for x in part if x is not None]) else f"{np.median(v_):+.1f}" for part in np.array_split(np.array(known, dtype=object), 6)))
            result[song][page] = {"starts": starts, "voice": v, "words": w}
        if a.check:
            starts = np.array([x["start"] for x in s["pages"]["tab, no sheet"]["lines"] if x["start"] < len(db) * DT - 1])
            whole = pattern(db, starts, REACH + 4)[0]
            rng = np.random.default_rng(1)
            err = [abs(pattern(db, starts + d, REACH + 4)[0] + d - whole) for d in (-3, -1.35, -0.5, 0.5, 1.35, 3)]
            some = [abs(pattern(db, starts[np.sort(rng.choice(len(starts), max(6, len(starts) * 2 // 3), False))], REACH + 4)[0] - whole) for _ in range(20)]
            print(f"    moved by known amounts: given back within {max(err):.2f} s; two thirds of the lines, 20 draws: {np.mean(np.array(some) <= 0.15):.0%} say the same within 0.15 s")
    if a.out:
        json.dump(result, open(a.out, "w"))


if __name__ == "__main__":
    main()
