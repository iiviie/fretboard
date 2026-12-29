"""
Open or sealed: by the sha256 of the name, nothing else. A name whose sha256 begins with 0-4 is open (5 in 16), 5-f sealed (11 in 16).
Nothing of how a song sounds or scores goes into it. Made-up songs are named KIND-0001, KIND-0002 ...; the first MANY of a side are made.
"""
import hashlib


def side_of(name):
    return 'open' if hashlib.sha256(name.encode()).hexdigest()[0] in '01234' else 'sealed'


def made_names(kind, side, many):
    out, i = [], 0
    while len(out) < many:
        i += 1
        n = f'{kind}-{i:04d}'
        if side_of(n) == side:
            out.append(n)
    return out


def index(folder, side):
    """
    What stands ready: songs.json and odd.json (for the score) and listen.json (for a listener: every recording, songs and wrong inputs
    mixed, with its parts; its name tells people what it is, a listener doesn't look at names). A recording without its parts yet is left out.
    """
    import json
    import os
    d = f'{folder}/{side}'
    odd = json.load(open(f'{d}/odd.json')) if os.path.exists(f'{d}/odd.json') else {}
    where = lambda n: f'{d}/odd/{n}.m4a' if n in odd else f'{d}/audio/{n}.m4a'
    of = lambda n: {'audio': where(n), 'parts': {p: f'{d}/parts/{n}/{p}.m4a' for p in ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')}}
    no = json.load(open(f'{d}/left_out.json')) if os.path.exists(f'{d}/left_out.json') else {}  # goes.py
    songs = sorted(f[:-5] for f in os.listdir(f'{d}/truth') if f.endswith('.json') and f[:-5] not in no)
    ready = [n for n in [*songs, *odd] if os.path.exists(f'{d}/parts/{n}/harmonic.m4a')]
    ready.sort(key=lambda n: hashlib.sha256(('order' + n).encode()).hexdigest())
    json.dump({n: of(n) for n in ready if n not in odd}, open(f'{d}/songs.json', 'w'), indent=1)
    json.dump({n: of(n) for n in ready}, open(f'{d}/listen.json', 'w'), indent=1)
    print(side, sum(n not in odd for n in ready), 'songs of', len(songs), 'and', sum(n in odd for n in ready), 'wrong inputs of', len(odd), 'have their parts')


if __name__ == '__main__':
    import os
    import sys
    index(os.path.abspath(sys.argv[1]), sys.argv[2])
