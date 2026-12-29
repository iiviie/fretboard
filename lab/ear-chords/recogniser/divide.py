"""
Which of the second exam's 444 opened songs may be worked with, and which are held out until the end.

    python divide.py X            # X: the exam's folder, with open/ and sealed/; prints how many of each kind, and the sha256 of the held-out names

A song is held out when sha256("held out:" + its group) is 0 modulo 3. Written and pushed on 2026-12-29 before any of the songs' recordings were heard
again. The held-out ones are heard by a new listener at most twice, and README.md says when.
"""
import collections
import hashlib
import json
import sys


def held_out(group):
    return int(hashlib.sha256(('held out:' + group).encode()).hexdigest(), 16) % 3 == 0


def songs(folder):
    """{name: its truth}, open and sealed together."""
    return {n: json.load(open(f'{folder}/{p}/truth/{n}.json')) for p in ('open', 'sealed') for n in json.load(open(f'{folder}/{p}/songs.json'))}


if __name__ == '__main__':
    all_ = songs(sys.argv[1])
    count = collections.defaultdict(lambda: [0, 0])
    for t in all_.values():
        for k in (f"{t['set']} {t['kind']}", 'all'):
            count[k][held_out(t['group'])] += 1
    for k, (a, b) in sorted(count.items()):
        print(f'{k.ljust(14)} work {a:4d}   held out {b:4d}')
    names = sorted(n for n, t in all_.items() if held_out(t['group']))
    print('sha256 of the held-out names, sorted, a line each:', hashlib.sha256('\n'.join(names).encode()).hexdigest())
