"""
Do two MIDI files hold the same tune, whatever they are called, in any key and at any pace? From their notes alone.

    marks(path)   the set of a song's ten-note turns: in each part that isn't drums, the highest note of each stroke, as steps up and down from one to the
                  next; ten steps in a row are one turn. Turns with fewer than four different steps (scales, one note repeated) say nothing and are left out
    like(a, b)    how many turns two songs share, as a share of the smaller set
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'exam2'))
import smf  # noqa: E402

LONG = 10
SAME = 0.03  # of 248 pairs of one title 82 % reach it, of 61,256 pairs of different titles 10 (README.md)


def marks(path):
    out = set()
    for p in smf.read(path)['parts']:
        if p['drums']:
            continue
        line, at = [], -1.0
        for a, _, m, *_ in sorted(p['notes'], key=lambda n: (n[0], -n[2])):
            if a > at + .03:
                line.append(int(m))
                at = a
        steps = [y - x for x, y in zip(line, line[1:])]
        for i in range(len(steps) - LONG + 1):
            t = tuple(steps[i:i + LONG])
            if len(set(t)) >= 4:
                out.add(t)
    return frozenset(hash(t) for t in out)


def like(a, b):
    return len(a & b) / max(1, min(len(a), len(b)))
