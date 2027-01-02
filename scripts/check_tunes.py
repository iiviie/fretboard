"""Holds the tabs of the old songs' tunes against their lead sheets, read a second time by other code.

  npx vite-node -c scripts/song.config.ts scripts/tunes-dump.ts > <dump>
  python3 -I scripts/check_tunes.py <folder of the anthology's .xml files> <dump>

It shares nothing with server/oldHits: its own XML reader (the standard library's), its own way through repeats, endings, D.C. and D.S. Compared for every
song, note by note: the pitch class, the step from the note before, when it is struck and how long it sounds, ties put together. Then the hand: the range, one note at a
time, and how far and how fast it has to move. Any difference is said, and the exit status is 1.
"""
import collections
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from fractions import Fraction as F
from pathlib import Path

STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
NAMED = {"whole": F(4), "half": F(2), "quarter": F(1), "eighth": F(1, 2), "16th": F(1, 4), "32nd": F(1, 8)}
# Syllables that stand under no note, with the reason: under a rest in the sheet ("sergeant"); left out of it, and put in by data/sheet-words.json.
NO_NOTE = {"w-c-handy-beale-street-blues": 1, "kern-desylva-look-for-the-silver-lining": 1}


def length(note, div):
    """What the note's head, dots and bracket say; its playing time has to be that, to the file's own rounding."""
    played = F(int(note.findtext("duration")), div)
    kind = note.findtext("type")
    if kind in NAMED:
        told = NAMED[kind]
        for i in range(1, len(note.findall("dot")) + 1):
            told += NAMED[kind] / 2**i
        m = note.find("time-modification")
        if m is not None:
            told = told * int(m.findtext("normal-notes")) / int(m.findtext("actual-notes"))
        if abs(told - played) < F(1, 100):
            return told
    return played


def read(path):
    """(title, bars): each bar its events [(pitch or None, length, stop, start)], and its signs."""
    root = ET.parse(path).getroot()
    div, metre, bars = 1, F(4), []
    grace = 0
    ending = None
    for m in root.find("part").findall("measure"):
        bar = {"ev": [], "fwd": False, "bwd": False, "end": ending, "dc": False, "ds": False, "fine": False, "segno": False, "coda": False}
        for x in m:
            if x.tag == "attributes":
                div = int(x.findtext("divisions") or div)
                if x.find("time") is not None:
                    metre = F(4 * int(x.findtext("time/beats")), int(x.findtext("time/beat-type")))
            elif x.tag == "note":
                if x.find("grace") is not None:
                    grace += 1
                    continue
                p = x.find("pitch")
                ties = {t.get("type") for t in x.findall("tie")}
                midi = None
                if p is not None:
                    midi = 12 + 12 * int(p.findtext("octave")) + STEPS[p.findtext("step")] + int(p.findtext("alter") or 0)
                bar["ev"].append((midi, length(x, div), "stop" in ties, "start" in ties))
            elif x.tag == "barline":
                e = x.find("ending")
                if e is not None and e.get("type") == "start":
                    ending = bar["end"] = {int(n) for n in re.findall(r"\d+", e.get("number"))}
                elif e is not None:
                    ending = None
                r = x.find("repeat")
                if r is not None:
                    bar["fwd" if r.get("direction") == "forward" else "bwd"] = True
            elif x.tag == "direction":
                text = " ".join(w.text or "" for w in x.iter("words")).strip().lower().replace(".", "")
                bar["fine"] |= text == "fine"
                bar["dc"] |= text.startswith("dc al")
                bar["ds"] |= text.startswith("ds al")
                bar["ds"] |= x.find("sound") is not None and x.find("sound").get("dalsegno") is not None
                bar["coda"] |= next(x.iter("coda"), None) is not None
                bar["al"] = bar.get("al", False) or text.endswith("al fine")
                bar["segno"] |= next(x.iter("segno"), None) is not None
        bar["long"] = sum((e[1] for e in bar["ev"]), F(0))
        bar["metre"] = metre
        bars.append(bar)
    title = (root.findtext("work/work-title") or root.findtext("movement-title") or "").strip()
    return title, bars, grace


def short(bar):
    return bar["long"] < bar["metre"]


def route(bars):
    """The bars in the order they are heard. Sections between repeat signs are taken out whole, then a D.C. or D.S. al Fine is added at the end, without repeats."""
    out, i, n = [], 0, len(bars)
    start = 0
    while i < n:
        if bars[i]["fwd"]:
            start = i
        # The stretch up to its ":|", with the endings beside it.
        stop = next((j for j in range(i, n) if bars[j]["bwd"]), None)
        if stop is None:
            out += range(i, n)
            break
        turn = next((j for j in range(i + 1, stop + 1) if bars[j]["fwd"]), None)
        if turn is not None:
            out += range(i, turn)
            i = turn
            continue
        first = next((j for j in range(start, stop + 1) if bars[j]["end"]), None)
        if first is None:
            out += list(range(i, stop + 1)) + list(range(start, stop + 1))
            i = start = stop + 1
            continue
        groups, j = [], first
        while j < n and bars[j]["end"]:
            g = [j]
            while j + 1 < n and bars[j + 1]["end"] == bars[g[0]]["end"]:
                j += 1
                g.append(j)
            groups.append(g)
            j += 1
        # (The first notes before the first bar are in the last one already, unless it leaves room for them.)
        again = 1 if start == 0 and short(bars[0]) and not short(bars[stop]) else start
        for turn in range(1, max(max(bars[g[0]]["end"]) for g in groups) + 1):
            out += range(again if turn > 1 else start, first)
            out += next(g for g in groups if turn in bars[g[0]]["end"])
        i = start = j
    back = next((k for k in range(n) if bars[k]["dc"] or bars[k]["ds"]), None)
    if back is not None:
        out = out[: len(out) - out[::-1].index(back)]
        at = 0 if bars[back]["dc"] else next(k for k in range(n) if bars[k]["segno"])
        if at == 0 and short(bars[0]) and not short(bars[back]):
            at = 1
        ends = next(k for k in range(n) if bars[k]["fine"])
        fine = ends if bars[back].get("al") else n - 1
        for k in range(at, fine + 1):
            e = bars[k]["end"]
            later = any(bars[j]["end"] and bars[j]["end"] is not e for j in range(k + 1, fine + 1)) if e else False
            if not later:
                out.append(k)
        # (To the end, and a coda's sign there: on from the first one to the Fine.)
        signs = [k for k in range(n) if bars[k]["coda"]]
        if fine == n - 1 and len(signs) == 2 and signs[1] == n - 1:
            out += range(signs[0], ends + 1)
    return out


def sung(bars, order):
    """[(midi, when, how long)] with ties put together, from the first bar's first beat."""
    notes, t, tie = [], F(0), False
    for k in order:
        for midi, long, stop, start in bars[k]["ev"]:
            if midi is not None:
                if stop and tie and notes[-1][0] == midi and notes[-1][1] + notes[-1][2] == t:
                    notes[-1][2] += long
                else:
                    notes.append([midi, t, long])
            tie = midi is not None and start
            t += long
    return notes


def plain(s):
    s = unicodedata.normalize("NFKD", s.replace("’", "'").replace("‘", "'")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", s)


def main(folder, dump):
    tabs = collections.defaultdict(list)
    for line in Path(dump).read_text().splitlines():
        if line.startswith("{"):
            t = json.loads(line)
            tabs[plain(t["title"])].append(t)
    bad, count = [], collections.Counter()
    slips = collections.Counter()
    moves = []
    absent = []
    for path in sorted(Path(folder).glob("*.xml")):
        title, bars, grace = read(path)
        found = tabs.pop(plain(title), [])
        if len(found) != 1:
            absent.append(path.stem) if not found else bad.append(f"{title}: {len(found)} tabs")
            continue
        tab = found[0]
        name = tab["id"]
        say = lambda what: (bad.append(f"{name}: {what}"), slips.update([what.split(":")[0]]))
        beat = F(tab["beat"]).limit_denominator(4)
        want = sung(bars, route(bars))
        got = []
        for s, fret, t, d, tied, _ in tab["notes"]:
            midi, t, d = tab["tuning"][s] + fret, F(t * float(beat)).limit_denominator(96), F(d * float(beat)).limit_denominator(96)
            if tied:
                if not got or got[-1][0] != midi or got[-1][1] + got[-1][2] != t:
                    say("tie: held on from nothing")
                got[-1][2] += d
            else:
                got.append([midi, t, d])
        count["songs"] += 1
        count["notes"] += len(want)
        count["heads"] += len(tab["notes"])
        count["grace"] += grace
        if tab["left"] != grace:
            say(f"grace: {grace} written, {tab['left']} told of")
        if len(want) != len(got):
            say(f"count: {len(want)} notes written, {len(got)} in the tab")
            continue
        by = got[0][0] - want[0][0]
        # (The first bar may be filled up before its first notes: one distance for all.)
        lead = got[0][1] - want[0][1]
        if by % 12 or not 0 <= lead < beat:
            say(f"start: moved {by} half steps, {lead} quarters")
        for k, (w, g) in enumerate(zip(want, got)):
            if (w[0] - g[0]) % 12:
                say(f"pitch: note {k + 1}")
            if k and w[0] - want[k - 1][0] != g[0] - got[k - 1][0]:
                say(f"step: note {k + 1}")
            if w[1] + lead != g[1]:
                say(f"onset: note {k + 1}, {w[1] + lead} and {g[1]}")
            if w[2] != g[2]:
                say(f"length: note {k + 1}, {w[2]} and {g[2]}")
        # Its moments are those of its beats, at the page's one tempo; and each syllable has a note.
        pace = 60 / (tab["bpm"] * float(beat))
        for (_, _, t, _, _, at) in tab["notes"]:
            if abs(t * float(beat) * pace - at) > 0.012 + 0.0005 * at:
                say(f"clock: {at} s at beat {t}")
                break
        if tab["times"] != len(tab["notes"]):
            say("clock: times and notes differ")
        starts = [n[5] for n in tab["notes"]]
        off = [s for s in tab["sung"] if min(abs(s - x) for x in starts) > 0.02][NO_NOTE.get(name, 0) :]
        count["syllables"] += len(tab["sung"])
        if off:
            say(f"words: {len(off)} syllables with no note, the first at {off[0]} s")
        # The hand.
        sounding = tab["notes"]
        for a, b in zip(sounding, sounding[1:]):
            if a[2] + a[3] > b[2] + 1e-6:
                say("hand: two notes at once")
        if any(not 0 <= n[0] <= 5 or not 0 <= n[1] <= 12 for n in sounding):
            say("hand: off the neck")
        # As few places for the hand as can be: it stays while one place of four frets holds all it presses.
        low, high, since = 1, 9, None
        for n in sounding:
            if n[1] and not n[4]:
                a, b = max(1, n[1] - 3), n[1]
                if max(low, a) > min(high, b):
                    far = a - high if a > high else low - b
                    moves.append((far, n[5] - (since or 0), name, n[5]))
                    low, high = a, b
                else:
                    low, high = max(low, a), min(high, b)
            if n[1]:
                since = n[5]
        count["top fret %d" % max(n[1] for n in sounding)] += 1
        count["moved %d" % by] += 1
    for left in tabs.values():
        bad.append(f"{left[0]['id']}: no sheet of this name")
    print(dict(count))
    print("sheets with no tab of the tune:", ", ".join(absent) or "none")
    print(f"the hand moves {len(moves)} times, in {len({m[2] for m in moves})} songs; the farthest:", sorted(moves, reverse=True)[:3])
    quick = sorted((m for m in moves if m[1] < 0.3), key=lambda m: m[1])
    print(f"with under 0.3 s for it: {len(quick)}", quick[:5])
    print("differences:", dict(slips) or "none")
    for b in bad:
        print(" ", b)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
