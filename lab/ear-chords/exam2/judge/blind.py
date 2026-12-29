"""
A listener's list with names and paths that say nothing, and its outputs with their names again.

    python blind.py LISTEN.json FOLDER              writes FOLDER/listen-blind.json, FOLDER/blind/... (links) and FOLDER/blind.json (who is who)
    python blind.py --back FOLDER OUTPUTS NAMED
"""
import hashlib
import json
import os
import secrets
import shutil
import sys


def main():
    if sys.argv[1] == '--back':
        folder, outputs, named = sys.argv[2:5]
        who = json.load(open(f'{folder}/blind.json'))
        os.makedirs(named, exist_ok=True)
        there = [(h, n) for h, n in who.items() if os.path.exists(f'{outputs}/{h}.json')]
        for h, n in there:
            shutil.copyfile(f'{outputs}/{h}.json', f'{named}/{n}.json')
        print(len(there), 'of', len(who), 'named again')
        return
    songs, folder = json.load(open(sys.argv[1])), os.path.abspath(sys.argv[2])
    salt, who, out = secrets.token_hex(16), {}, {}
    for n, s in songs.items():
        h = hashlib.sha256((salt + n).encode()).hexdigest()[:12]
        d = f'{folder}/blind/{h}'
        os.makedirs(d + '/parts')
        end = lambda f: os.path.splitext(f)[1]
        os.symlink(s['audio'], f"{d}/song{end(s['audio'])}")
        for p, f in s['parts'].items():
            os.symlink(f, f'{d}/parts/{p}{end(f)}')
        who[h] = n
        out[h] = {'audio': f"{d}/song{end(s['audio'])}", 'parts': {p: f'{d}/parts/{p}{end(f)}' for p, f in s['parts'].items()}}
    json.dump(who, open(f'{folder}/blind.json', 'w'))
    json.dump({h: out[h] for h in sorted(out)}, open(f'{folder}/listen-blind.json', 'w'), indent=1)
    print(len(out))


if __name__ == '__main__':
    main()
