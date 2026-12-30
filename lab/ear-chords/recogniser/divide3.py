"""
Which of the third exam's 215 opened songs and 56 wrong inputs may be worked with, and which are held out until the end.

    python divide3.py X            # X: the exam's folder; prints how many of each kind, and the sha256 of the held-out names

A name is twelve hexadecimal digits that say nothing. Held out is one whose last digit is even. The held-out ones are heard by a new listener ONCE, after its
code, weights and show rule have been pushed, and README.md says when. All 444 songs of the second exam (DIVISION.txt) are work now.
"""
import collections
import hashlib
import json
import sys


def held_out(name):
    return int(name[-1], 16) % 2 == 0


if __name__ == '__main__':
    x = f'{sys.argv[1]}/truth/sealed'
    kind = {}
    for n in json.load(open(f'{x}/songs.json')):
        t = json.load(open(f'{x}/truth/{n}.json'))
        kind[n] = f"{t['set']} {t['kind']}"
    odd = json.load(open(f'{x}/odd.json'))
    for n, o in odd.items():
        kind[n] = 'wrong input ' + o['kind']
    assert len(kind) == len(json.load(open(f'{sys.argv[1]}/listen/listen.json')))
    count = collections.defaultdict(lambda: [0, 0])
    for n, k in kind.items():
        for g in (k, 'all wrong inputs' if k.startswith('wrong') else 'all songs'):
            count[g][held_out(n)] += 1
    for k, (a, b) in sorted(count.items()):
        print(f'{k.ljust(20)} work {a:4d}   held out {b:4d}')
    names = sorted(n for n in kind if held_out(n))
    print('sha256 of the held-out names, sorted, a line each:', hashlib.sha256('\n'.join(names).encode()).hexdigest())
