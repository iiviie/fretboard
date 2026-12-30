"""
The draw of the third exam (PLAN.txt), by exam2's own programs.

    python draw.py salt  X COMMIT                       X/secret.txt → X/build/sealed/salt.txt
    python draw.py lakh  X X2 LAKH.tar.gz CATALOGUE     which of Lakh's songs → X/build/found.json, for ../exam2/midi_songs.py lakh
    python draw.py slakh X X2                           seven tracks of Slakh2100, sound and truth → X/build/sealed/{audio,truth}
    python draw.py odd   X X2 GUITARSET_ZIP             wrong inputs → X/build/sealed/odd (../exam2/odd2.py with sources not used before)

X2: the second exam's folder. CATALOGUE: a file with the names of songs the app and the first exam have, a line each.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
import time
import urllib.parse
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(HERE), 'exam2'), HERE]
import same_tune as S  # noqa: E402
from split2 import side_of  # noqa: E402

WANT = {'power': 44, 'riff': 40, 'plain': 36}
SLAKH = 7
HF = 'https://huggingface.co/datasets/J1mmymm/MIMuT_Data_v2/resolve/main/'  # Slakh2100 redux (CC BY 4.0) as single files; Zenodo has it in one of 104 GB

sha = lambda s: hashlib.sha256(s.encode()).hexdigest()
slug = lambda x: re.sub('[^a-z0-9]+', '-', re.sub(r'[(\[].*?[)\]]', '', x.lower()).replace("'", '')).strip('-')


def salt(X, commit):
    with open(f'{X}/build/sealed/salt.txt', 'w') as f:
        f.write(sha(commit + open(f'{X}/secret.txt').read().strip()))


def lakh(X, X2, archive, catalogue):
    s = open(f'{X}/build/sealed/salt.txt').read().strip()
    found = json.load(open(f'{X2}/sealed/found.json'))
    songs = found['songs']
    used = {f[:-5] for side in ('open', 'sealed') for f in os.listdir(f'{X2}/{side}/truth') if f.startswith('midi-')}
    assert used <= set(songs), 'a song used before that is not in the list'
    title = lambda n: slug(re.sub(r'([.][0-9]+)?[.]mid$', '', os.path.basename(songs[n]['file']), flags=re.I))
    titles = {title(n): 'used before' for n in used}
    ours = [slug(l) for l in open(catalogue) if l.strip()]
    heard = {n: S.marks(f"{X2}/get/lakh/{songs[n]['file']}") for n in sorted(used)}
    before = f'{X}/get/babyslakh'
    heard.update({f'baby{i}': S.marks(f'{before}/{f}') for i, f in enumerate(sorted(os.listdir(before)))})
    row = {k: sorted((n for n, x in songs.items() if x['side'] == 'sealed' and x['kind'] == k and n not in used), key=lambda n: sha(s + n)) for k in WANT}
    print({k: len(v) for k, v in row.items()}, 'songs to draw from;', len(used), 'used before,', len(heard) - len(used), "of BabySlakh's")
    near = {songs[n]['file'] for k in WANT for n in row[k][:WANT[k] * 3]}
    d = f'{X}/get/lakh'
    with tarfile.open(archive) as t:
        for m in t:
            if m.name in near and m.isfile():
                t.extract(m, d, filter='data')
    out, no = {}, {}
    for k, many in WANT.items():
        got = 0
        for n in row[k][:many * 3]:
            if got == many:
                break
            t = title(n)
            mine = S.marks(f"{d}/{songs[n]['file']}")
            twin = max(((S.like(mine, m), o) for o, m in heard.items()), default=(0, ''))
            why = 'the title of one used or drawn before' if t in titles else 'a song of the app or the first exam' if len(t) > 3 and any(o.endswith(t) for o in ours) else 'the tune of one used or drawn before' if twin[0] >= S.SAME else 'too few notes in a row to compare' if len(mine) < 30 else None
            if why:
                no[why] = no.get(why, 0) + 1
                continue
            titles[t] = heard[n] = mine
            out[n] = songs[n]
            got += 1
        print(k, got, 'of', many)
    json.dump({'songs': out, 'left out': no, 'looked at': found['looked at']}, open(f'{X}/build/found.json', 'w'), indent=1)
    print('passed over:', no)


def fetch(path, to):
    os.makedirs(os.path.dirname(to), exist_ok=True)
    r = urllib.request.Request(HF + urllib.parse.quote(path), headers={'User-Agent': 'dataset-reader/1.0'})
    with urllib.request.urlopen(r, timeout=120) as a, open(to + '.part', 'wb') as b:
        while x := a.read(1 << 20):
            b.write(x)
    os.replace(to + '.part', to)


def tracks(X):
    """{track: its files' paths}, without the ones the makers set aside for having the same notes as another."""
    p = f'{X}/get/slakh-files.json'
    if not os.path.exists(p):
        r = urllib.request.Request('https://huggingface.co/api/datasets/J1mmymm/MIMuT_Data_v2', headers={'User-Agent': 'dataset-reader/1.0'})
        json.dump([x['rfilename'] for x in json.load(urllib.request.urlopen(r, timeout=120))['siblings'] if '/Slakh2100_redux/' in x['rfilename']], open(p, 'w'))
    out = {}
    for f in json.load(open(p)):
        m = re.search(r'/Slakh2100_redux/(\w+)/(Track\d+)/(.+)', f)
        if m:
            out.setdefault(m[2], []).append((f, m[3], m[1]))
    return out


def baby(X):
    for t, fs in tracks(X).items():
        if int(t[5:]) <= 20:
            for f, name, _ in fs:
                if name == 'all_src.mid':
                    fetch(f, f'{X}/get/babyslakh/{t}.mid')
    print(len(os.listdir(f'{X}/get/babyslakh')), "of BabySlakh's 20 songs")


def slakh(X, X2):
    import goes
    import midi_songs
    s, B = open(f'{X}/build/sealed/salt.txt').read().strip(), f'{X}/build'
    songs = {**json.load(open(f'{X2}/sealed/found.json'))['songs'], **json.load(open(f'{B}/found.json'))['songs']}
    used = [f[:-5] for side in ('open', 'sealed') for f in os.listdir(f'{X2}/{side}/truth') if f.startswith('midi-')]
    drawn = json.load(open(f'{B}/found.json'))['songs']
    heard = [S.marks(f"{X2}/get/lakh/{songs[n]['file']}") for n in used] + [S.marks(f"{X}/get/lakh/{songs[n]['file']}") for n in drawn] + [S.marks(f'{X}/get/babyslakh/{f}') for f in os.listdir(f'{X}/get/babyslakh')]
    all_ = tracks(X)
    row = sorted((t for t, fs in all_.items() if fs[0][2] != 'omitted' and int(t[5:]) > 20 and side_of(f'slakh-{t[-5:]}') == 'sealed'), key=lambda t: sha(f'{s}slakh-{t[-5:]}'))
    print(len(row), 'tracks to draw from')
    got, no, log = 0, {}, []
    for t in row:
        if got == SLAKH:
            break
        name, root = f'slakh-{t[-5:]}', f'{X}/get/slakh'
        log.append(name)
        if os.path.exists(f'{B}/sealed/truth/{name}.json'):
            got += 1
            heard.append(S.marks(f'{root}/{t}/all_src.mid'))
            continue
        for f, n, _ in all_[t]:
            if n.endswith(('.mid', '.yaml')) and not os.path.exists(f'{root}/{t}/{n}'):
                fetch(f, f'{root}/{t}/{n}')
        mine, why = S.marks(f'{root}/{t}/all_src.mid'), None
        if max(S.like(mine, m) for m in heard) >= S.SAME:
            why = 'the tune of one used or drawn before'
        elif len(mine) < 30:
            why = 'too few notes in a row to compare'
        else:
            fetch(next(f for f, n, _ in all_[t] if n == 'mix.flac'), f'{root}/{t}/mix.flac')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{root}/{t}/mix.flac', f'{root}/{t}/mix.wav'], check=True)
            one = f'{X}/get/one'
            subprocess.run(['rm', '-rf', one], check=True)
            os.makedirs(one)
            os.symlink(f'{root}/{t}', f'{one}/{t}')
            midi_songs.slakh(one, B)
            os.remove(f'{root}/{t}/mix.flac'), os.remove(f'{root}/{t}/mix.wav')
            p = f'{B}/sealed/truth/{name}.json'
            if not os.path.exists(p):
                why = "exam2's program refuses it"
            elif goes.fit(f'{B}/sealed/audio/{name}.m4a', json.load(open(p))['notes']) < goes.LEAST:
                why = 'its notes are not what sounds'
                os.remove(p), os.remove(f'{B}/sealed/audio/{name}.m4a')
        if why:
            no[why] = no.get(why, 0) + 1
            continue
        heard.append(mine)
        got += 1
    print(got, 'tracks; passed over:', no)


SAID = (
    'The lift stops between floors when it rains, so take the stairs and hold the rail. There are ninety of them, and the last one is higher than the rest. ',
    'She wrote the address on her hand and then washed her hands. For the rest of the afternoon we asked every second person where the violin maker lived. ',
    'Good evening. The road over the pass is closed until Thursday. Buses go round by the lake, which takes forty minutes more and is much prettier. ',
    'To mend a bicycle tyre you need a bowl of water, some patience, and a dry place to sit. The bubbles show you where the hole is. The patience is for the rest. ',
    'My neighbour paints only cows. He has never owned one. He says that if he did, he would have to choose between feeding them and painting them. ',
    'Please put the glass in the green box and the paper in the blue one. The brown box is for the garden, and the black one is a mystery to all of us. ',
    'The museum has one room that nobody visits. In it is a clock that runs backwards, and a guard who is always, in his own way, early. ',
    'We counted the ships from the hill. By noon there were eleven, by three there were nine, and by evening my brother admitted that he had been counting an island. ',
)


class Far(__import__('io').RawIOBase):
    """A zip file that stays where it is: only the pieces asked for are fetched."""
    def __init__(self, url):
        self.url, self.at = url, 0
        self.size = int(self.ask(0, 1).headers['Content-Range'].split('/')[1])

    def ask(self, a, b):
        for wait in (5, 15, 40, 90, None):
            try:
                return urllib.request.urlopen(urllib.request.Request(self.url, headers={'User-Agent': 'dataset-reader/1.0', 'Range': f'bytes={a}-{b - 1}'}), timeout=60)
            except OSError:
                if wait is None:
                    raise
                time.sleep(wait)

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.at

    def seek(self, n, how=0):
        self.at = n + (0, self.at, self.size)[how]
        return self.at

    def readinto(self, b):
        e = min(self.size, self.at + len(b))
        if e <= self.at:
            return 0
        x = self.ask(self.at, e).read()
        b[:len(x)] = x
        self.at += len(x)
        return len(x)


GROOVE = 'https://storage.googleapis.com/magentadata/datasets/groove/groove-v1.0.0.zip'  # ten drummers, CC BY 4.0
VOCALSET = 'https://zenodo.org/api/records/1193957/files/VocalSet.zip/content'  # twenty singers, CC BY 4.0


def odd(X, X2, solos):
    """exam2's odd2.py; its drums and singers were MUSDB18's, of whose 12 songs here all but one are used: others in their place."""
    import io
    import zipfile
    import odd2
    import soundfile as sf
    import soxr
    seen = [v['what'].split()[-1] for side in ('open', 'sealed') for v in json.load(open(f'{X2}/{side}/odd.json')).values() if v['what'].startswith('guitar solo')]
    odd2.SAID = SAID
    odd2.SOLOS_USED = tuple(odd2.SOLOS_USED) + tuple(x.replace('_solo_mic.wav', '') for x in seen)
    far = {'drums': zipfile.ZipFile(io.BufferedReader(Far(GROOVE), 1 << 20)), 'vocals': zipfile.ZipFile(io.BufferedReader(Far(VOCALSET), 1 << 20))}
    who_of = lambda n, part: n.split('/')[-1] if part == 'drums' else re.sub(r'^([a-z]\d+)_.*', r'\1', n.split('/')[-1])
    p = f'{X}/build/sealed/odd.json'
    taken = {who_of(v['what'].split(': ')[1], v['what'].split(': ')[0]) for v in (json.load(open(p)) if os.path.exists(p) else {}).values() if ': ' in v['what']}

    def stem(_, r, part, side):
        z = far[part]
        names = sorted(i.filename for i in z.infolist() if i.filename.endswith('.wav') and '__MACOSX' not in i.filename and i.file_size > 2 * 44100 * (50 if part == 'drums' else 12) and (part == 'drums' or 'excerpts' in i.filename.lower()))
        for _ in range(40):
            n = names[int(r.integers(len(names)))]
            who = who_of(n, part)
            if who in taken:
                continue
            x, sr = sf.read(io.BytesIO(z.read(n)))
            x = x if x.ndim == 1 else x.mean(1)
            x = x if sr == odd2.SR else soxr.resample(x, sr, odd2.SR)
            m = odd2.LONG * odd2.SR
            if part == 'vocals' and len(x) < m:  # a short excerpt: the same singer goes on with others
                for o in names:
                    if len(x) >= m:
                        break
                    if o != n and who_of(o, part) == who:
                        y, s2 = sf.read(io.BytesIO(z.read(o)))
                        y = y if y.ndim == 1 else y.mean(1)
                        x = np.concatenate([x, np.zeros(odd2.SR // 2), y if s2 == odd2.SR else soxr.resample(y, s2, odd2.SR)])
            a = int(r.integers(0, max(1, len(x) - m)))
            x = x[a:a + m]
            e = np.sqrt((x[:len(x) // odd2.SR * odd2.SR].reshape(-1, odd2.SR) ** 2).mean(1))
            if (e > .1 * (np.quantile(np.abs(x), .999) + 1e-9)).mean() > .6 and np.abs(x).max() > .02:
                taken.add(who)
                return x, f"{part}: {n}"
        raise RuntimeError('no such stem')
    odd2.stem = stem
    odd2.main(f'{X}/build', 'sealed', '', solos)


if __name__ == '__main__':
    {'salt': salt, 'baby': baby, 'lakh': lakh, 'slakh': slakh, 'odd': odd}[sys.argv[1]](*[os.path.abspath(a) if i < 2 and a[0] in './' else a for i, a in enumerate(sys.argv[2:])])
