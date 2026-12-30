"""
Takes what was made (X/build/sealed) apart into what a listener may have and what only the score may read, under names that say nothing.

    python neutral.py X            X/listen/audio/NAME.m4a, songs and wrong inputs together, and X/truth/sealed/{truth/NAME.json,songs.json,odd.json,names.json}
    python neutral.py list X       once ../exam2/parts.py X/listen is done: X/listen/listen.json, the listener's list, and X/MANIFEST.sha256

A name is the first twelve signs of sha256("name" + salt + the name it was made under). The score: ../exam2/score2.py X/truth OUTPUTS --odd OUTPUTS --sealed --marks ../exam2/marks2.json
"""
import hashlib
import json
import os
import sys

PARTS = ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')
DAY = 1798588800  # every file bears the same time


def put(path, d):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f:
        json.dump(d, f)


def main(X):
    B, L, T = f'{X}/build/sealed', f'{X}/listen', f'{X}/truth/sealed'
    salt = open(f'{B}/salt.txt').read().strip()
    new = lambda n: hashlib.sha256(('name' + salt + n).encode()).hexdigest()[:12]
    odd, who = json.load(open(f'{B}/odd.json')), {}
    os.makedirs(f'{L}/audio')
    for f in sorted(os.listdir(f'{B}/truth')):
        t = json.load(open(f'{B}/truth/{f}'))
        n = who[f[:-5]] = new(f[:-5])
        os.rename(f'{B}/audio/{f[:-5]}.m4a', f'{L}/audio/{n}.m4a')
        put(f'{T}/truth/{n}.json', {**t, 'id': n, 'group': n})
    for o in odd:
        who[o] = new(o)
        os.rename(f'{B}/odd/{o}.m4a', f'{L}/audio/{who[o]}.m4a')
    assert len(set(who.values())) == len(who)
    put(f'{T}/odd.json', {who[o]: {'kind': v['kind'], 'what': v['what']} for o, v in odd.items()})
    put(f'{T}/names.json', who)
    put(f'{T}/songs.json', {n: 0 for o, n in sorted(who.items(), key=lambda x: x[1]) if o not in odd})
    for f in os.listdir(f'{L}/audio'):
        os.utime(f'{L}/audio/{f}', (DAY, DAY))
    print(len(who), 'recordings,', len(odd), 'of them wrong inputs')


def list_(X):
    L = f'{X}/listen'
    names = sorted(f[:-4] for f in os.listdir(f'{L}/audio'))
    of = {n: {'audio': f'{L}/audio/{n}.m4a', 'parts': {p: f'{L}/parts/{n}/{p}.m4a' for p in PARTS}} for n in names}
    gone = [p for s in of.values() for p in s['parts'].values() if not os.path.getsize(p)]
    assert not gone, gone
    put(f'{L}/listen.json', of)
    lines = []
    for top in ('listen', 'truth'):
        for d, _, fs in sorted(os.walk(f'{X}/{top}')):
            for f in sorted(fs):
                if f == 'opened.log':
                    continue
                lines.append(f"{hashlib.sha256(open(f'{d}/{f}', 'rb').read()).hexdigest()}  {os.path.relpath(f'{d}/{f}', X)}")
    text = '\n'.join(sorted(lines, key=lambda l: l[66:])) + '\n'
    open(f'{X}/MANIFEST.sha256', 'w').write(text)
    print(len(names), 'to listen to;', len(lines), 'files; the list of them all', hashlib.sha256(text.encode()).hexdigest())


if __name__ == '__main__':
    list_(os.path.abspath(sys.argv[2])) if sys.argv[1] == 'list' else main(os.path.abspath(sys.argv[1]))
