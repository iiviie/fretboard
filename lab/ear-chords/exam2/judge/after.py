"""
What score2.py doesn't print of a part that has been opened: a line a song, two listeners side by side, the shown songs from the worst up.

    python after.py FOLDER sealed|open ONE OTHER OUT.json [--worst 12]

On the sealed part only once score2.py has noted both listeners in sealed/opened.log. OUT.json (a row a song) stays on the machine that holds the songs.
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import score2 as S  # noqa: E402


def print_of(folder):
    h = hashlib.sha256()
    for f in sorted(os.listdir(folder)):
        if f.endswith('.json'):
            h.update(f.encode() + open(f'{folder}/{f}', 'rb').read())
    return h.hexdigest()


def main():
    folder, side, one, other, out = [a for a in sys.argv[1:] if not a.startswith('--')][:5]
    many = int(sys.argv[sys.argv.index('--worst') + 1]) if '--worst' in sys.argv else 12
    if side == 'sealed' and not all(o in open(f'{folder}/sealed/opened.log').read() for o in (one, other)):
        sys.exit('score2.py --sealed first, for both')
    songs = S.load(folder, side)
    a, b = ([S.one(t, S.read(f"{o}/{n}.json")) for n, t in songs.items()] for o in (one, other))
    json.dump({'one': a, 'other': b}, open(out, 'w'), default=float)
    print('better by, in points (95 of 100 draws of the songs)')
    for g, x in S.groups([{**r, 'd': {m: r[m] - o[m] if r[m] is not None and o[m] is not None else None for m in S.MAIN}, 'o': o} for r, o in zip(a, b)]).items():
        v = {m: S.spread([r['d'][m] for r in x]) for m in ('right', 'first', 'found', 'steps', 'hit', 'extra')}
        up, down = sum(r['d']['right'] > .02 for r in x), sum(r['d']['right'] < -.02 for r in x)
        lost = sum(r['o']['right'] >= S.GOOD > r['right'] for r in x)
        print(f"  {g.ljust(14)}{str(len(x)).rjust(4)}  " + '  '.join(f'{m} {100 * q[0]:+.1f} ({100 * q[1]:+.0f} to {100 * q[2]:+.0f})' for m, q in v.items() if q) + f'  songs better {up}, worse {down}, good before and not now {lost}')
    for name, rows, twin in (('one', a, b), ('other', b, a)):
        yes = sorted((r for r in rows if r['shown']), key=lambda r: r['right'])
        print(f'\n{name}: {len(yes)} shown, from the worst up')
        for r in yes[:many]:
            t = next(x for x in twin if x['id'] == r['id'])
            h = sorted(((k, v) for k, v in r['how'].items() if v > .03), key=lambda k: -k[1])
            print(f"  {r['id'].ljust(16)} {r['kind'].ljust(6)} right {100 * r['right']:3.0f} root {100 * r['root']:3.0f} first {100 * r['first']:3.0f}  the twin {100 * t['right']:3.0f} {'shown' if t['shown'] else 'hidden'}   " + ' '.join(f'{k} {100 * v:.0f}' for k, v in h))


if __name__ == '__main__':
    main()
