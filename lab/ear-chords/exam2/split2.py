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
