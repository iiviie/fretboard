"""
Which songs are open to a listener's builder and which are sealed, by sha256 of the name alone.

The names of a set are put in the order of their sha256; the first SEALED[set] of them are sealed.
Nothing about how a song sounds or scores goes into it.

    python3 split.py real NAME NAME ...
"""
import hashlib
import sys

SEALED = {'real': 10, 'guitarset': 10, 'made': 12}


def split(kind, names):
    order = sorted(names, key=lambda n: hashlib.sha256(n.encode()).hexdigest())
    n = SEALED[kind]
    return sorted(order[n:]), sorted(order[:n])


if __name__ == '__main__':
    open_, sealed = split(sys.argv[1], sys.argv[2:])
    print('open  ', *open_)
    print('sealed', *sealed)
