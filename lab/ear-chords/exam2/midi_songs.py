"""
Real songs' own notes, played by a machine: the Lakh MIDI Dataset's named songs (CC BY 4.0, colinraffel.com/projects/lmd) through the same
sampled instruments and amplifier as the made-up ones, and BabySlakh (CC BY 4.0, zenodo.org/records/4603870), whose sound its makers made
with studio instruments. Somebody wrote each part down by ear, so the harmony, the riffs and the way parts lean on each other are real
music; the chords are read from the notes (notes.py), not from anybody's sheet.

    python midi_songs.py find  LAKH_FOLDER FOLDER             which files will do, from their notes alone → FOLDER/found.json (names stay here)
    python midi_songs.py lakh  LAKH_FOLDER FOLDER open|sealed POWER RIFF PLAIN      that many of each kind
    python midi_songs.py slakh SLAKH_FOLDER FOLDER

A song's name here is midi- and the first ten signs of the sha256 of its file's name; what song it is stands only in FOLDER/found.json.
"""
import hashlib
import json
import os
import re
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import band  # noqa: E402
import notes as T  # noqa: E402
import smf  # noqa: E402
from make_songs import sung  # noqa: E402
from songs import BANKS, SOUNDS, salt_of, stop_in_time  # noqa: E402
from split2 import side_of  # noqa: E402

LONG = 72.0
VOICE = re.compile(r'voc|voix|voice|sing|melod|lyric|canto|vox|gesang|stimme|lead v', re.I)


def poly(notes):
    """The share of its sounding time in which a part holds two notes and more."""
    e = sorted([(a, 1) for a, *_ in notes] + [(b, -1) for _, b, *_ in notes], key=lambda x: (x[0], x[1]))
    n, last, one, two = 0, 0.0, 0.0, 0.0
    for t, d in e:
        one += (t - last) * (n >= 1)
        two += (t - last) * (n >= 2)
        n, last = n + d, t
    return two / one if one else 0.0


def cast(parts, bends=False):
    """
    Gives each part a role and a sound. → [(family, role, part)], or a reason why the song won't do. Our own playing leaves bends out, so the
    notes are what sounds; `bends`: the sound has them (BabySlakh), and a song whose chord parts bend for long won't do.
    """
    out = []
    for p in parts:
        if p['drums']:
            out.append(('drums', None, p))
            continue
        g = p['program']
        if g >= 112 or g in (47, 55):  # effects, percussion with a pitch
            continue
        many, name = poly(p['notes']), p['name']
        middle = float(np.median([n[2] for n in p['notes']]))
        if 32 <= g <= 39 or ('bass' in name.lower() and many < .3 and middle < 52):
            role = 'bass'
        elif VOICE.search(name) or 52 <= g <= 54 or 64 <= g <= 87 and many < .5:
            role = 'tune'
        else:
            role = 'harm' if many >= .25 else 'single'
        if bends and role in ('harm', 'bass') and p['bent'] > (.05 if role == 'harm' else .15) * sum(n[1] - n[0] for n in p['notes']):
            return 'a chord part or the bass bends its notes'
        family = 'amp' if g in (29, 30) else 'guitar' if 24 <= g <= 31 else 'bass' if role == 'bass' else 'piano' if g < 16 else 'organ' if g < 24 or 40 <= g < 52 or g >= 88 else 'lead'
        out.append((family, role, p))
    return out


def roles(casted):
    """All pitched notes with 'harm', 'bass' or 'lead'. A part in single notes makes chords only where nothing with chords in it plays."""
    full = sorted((a, b) for _, r, p in casted if r == 'harm' for a, b, *_ in p['notes'])
    joined = []
    for a, b in full:
        if joined and a <= joined[-1][1]:
            joined[-1][1] = max(joined[-1][1], b)
        else:
            joined.append([a, b])
    A, B = np.array([j[0] for j in joined] or [0.0]), np.array([j[1] for j in joined] or [0.0])
    covered = lambda t: float(np.clip(np.minimum(B, t + 2) - np.maximum(A, t - 2), 0, None).sum()) / 4
    out = []
    for _, r, p in casted:
        if r is None:
            continue
        for a, b, m, _ in p['notes']:
            out.append((a, b, m, 'lead' if r == 'tune' or r == 'single' and covered(a) >= .2 else 'harm' if r == 'single' else r))
    return sorted(out)


def window(notes, end, dice):
    """Where to listen: half the time from the start (so beginnings are heard), else anywhere a chord starts."""
    if end <= LONG + 4 or dice[0] % 2 == 0:
        return 0.0, min(end, LONG)
    at = sorted({a for a, _, _, r in notes if r == 'harm' and a < end - LONG - 2})
    a = at[int.from_bytes(dice[1:5], 'big') % len(at)] if at else 0.0
    return max(0.0, a - 0.25), a - 0.25 + LONG if a > .25 else LONG


def truth_of(notes, a, b):
    """The truth of [a, b], the clock starting at a. → (chords, notes, what it is like)"""
    cut = [(max(x, a) - a, min(y, b) - a, m, r) for x, y, m, r in notes if y > a + .03 and x < b - .03]
    chords = T.chords_of(cut, 0.0, b - a)
    told = [c for c in chords if c['name'] not in 'N?']
    long = sum(c['end'] - c['t'] for c in told)
    bare = [c for c in told if len(c['intervals']) == 2]
    # Real power chords: the fifth is played with the root, not a bass by itself.
    H = T.Around([n for n in cut if n[3] == 'harm']) if any(n[3] == 'harm' for n in cut) else None

    def fifth(c):
        i, j = np.searchsorted(H.edges, [c['t'], c['end']])
        w = H.sum[min(j, len(H.edges) - 1)] - H.sum[max(0, i - 1)]
        return w[(c['root'] + 7) % 12] >= .3 * (c['end'] - c['t'])
    power = sum(c['end'] - c['t'] for c in bare if H and fifth(c))
    d = np.array([c['end'] - c['t'] for c in told] or [0.0])
    like = {'settled': (long + sum(c['end'] - c['t'] for c in chords if c['name'] == 'N')) / (b - a), 'told': long / (b - a), 'bare': sum(c['end'] - c['t'] for c in bare) / max(long, 1e-9), 'power': power / max(long, 1e-9), 'short': float((d < 1).mean()), 'chords': len(told), 'roots': len({c['root'] for c in told})}
    return chords, cut, like


def kind_of(x):
    """riff: mostly power chords, a third and more of them under a second; power: mostly power chords; plain: the rest."""
    if x['settled'] < .75 or x['told'] < .5 or x['chords'] < 8 or x['roots'] < 3:
        return None
    if x['bare'] >= .4:
        return None if x['power'] < .7 * x['bare'] else 'riff' if x['short'] >= .33 else 'power'
    return 'plain'


def look(path):
    m = smf.read(path)
    if not 90 <= m['end'] <= 480:
        return 'too short or too long'
    c = cast(m['parts'])
    if isinstance(c, str):
        return c
    if not any(f == 'drums' for f, *_ in c) or not any(r == 'bass' for _, r, _ in c) or not any(r == 'harm' for _, r, _ in c):
        return 'no drums, no bass or nothing with chords'
    return c, m


def known(who):
    """Is it one of the app's own songs, which both listeners were built and judged on? (By the names of its files, where they are.)"""
    if known.names is None:
        main = os.path.dirname(os.path.dirname(os.path.dirname(HERE))).split('/.claude/worktrees/')[0]
        known.names = {f.split('.')[0] for d in (f'{main}/data/songs', f'{main}/.cache/eval/songs') if os.path.isdir(d) for f in os.listdir(d)}
    slug = lambda x: re.sub('[^a-z0-9]+', '-', x.lower().replace("'", '')).strip('-')
    title = slug(who.split('/')[1])
    return len(title) > 3 and any(n.endswith(title) for n in known.names)


known.names = None


def find(lakh, folder):
    """In the order of the sha256 of the names, so that stopping early picks nobody; what is found is kept, and a next run goes on. Stops after eight minutes."""
    t0, path = time.time(), f'{folder}/found.json'
    os.makedirs(folder, exist_ok=True)
    kept = json.load(open(path)) if os.path.exists(path) else {'songs': {}, 'left out': {}, 'looked at': 0}
    out, no = kept['songs'], kept['left out']
    songs = {}
    for d, _, files in sorted(os.walk(lakh)):
        for f in sorted(files):
            if f.lower().endswith('.mid') and not f.startswith('.'):
                songs.setdefault(f"{os.path.basename(d)}/{re.sub(r'[.][0-9]+$', '', f[:-4])}".lower(), []).append(f'{d}/{f}')
    order = sorted(songs, key=lambda w: hashlib.sha256(w.encode()).hexdigest())
    for i, who in enumerate(order):
        if i < kept['looked at']:
            continue
        if time.time() - t0 > 480:
            break
        kept['looked at'] = i + 1
        if known(who):
            no["one of the app's own songs"] = no.get("one of the app's own songs", 0) + 1
            continue
        name = 'midi-' + hashlib.sha256(who.encode()).hexdigest()[:10]
        why = None
        for f in songs[who][:3]:  # a song with several files: the first that will do
            try:
                got = look(f)
            except Exception as e:
                got = 'not readable'
            if isinstance(got, str):
                why = why or got
                continue
            c, m = got
            notes = roles(c)
            a, b = window(notes, m['end'], hashlib.sha256(('window' + who).encode()).digest())
            like = truth_of(notes, a, b)[2]
            k = kind_of(like)
            if k is None:
                why = why or 'the notes settle too little, or too few chords'
                continue
            why = None
            out[name] = {'file': os.path.relpath(f, lakh), 'from': a, 'to': b, 'kind': k, 'side': side_of(name), **{x: round(y, 3) for x, y in like.items()}}
            break
        if why:
            no[why] = no.get(why, 0) + 1
    json.dump(kept, open(path + '.part', 'w'), indent=1)
    os.replace(path + '.part', path)
    n = {}
    for s in out.values():
        k = f"{s['side']} {s['kind']}"
        n[k] = n.get(k, 0) + 1
    print(kept['looked at'], 'of', len(order), n, no)


def play(r, casted, a, b, cents):
    secs = b - a + 1.5
    first = f'{SOUNDS}/{BANKS[int(r.integers(2))]}'
    B = band.bank(first)
    cut = lambda p: [(max(0.0, x - a), min(y, b + .3) - a, m, v) for x, y, m, v in p['notes'] if y > a + .03 and x < b]
    tracks = []
    # Who sings? The part that says so, else now and then the busiest tune.
    tunes = [(sum(n[1] - n[0] for n in p['notes']), i) for i, (f, role, p) in enumerate(casted) if role == 'tune' and poly(p['notes']) < .2]
    singer = max(tunes)[1] if tunes else None
    for i, (family, role, p) in enumerate(casted):
        x = cut(p)
        if not x:
            continue
        if i == singer:
            up = 0
            while np.median([n[2] for n in x]) + up > 77: up -= 12
            while np.median([n[2] for n in x]) + up < 55: up += 12
            line, last = [], -1.0
            for s, e, m, _ in x:
                if s >= last - .02 and e - s > .05:
                    line.append((s, e - s, m + up))
                    last = e
            if line:
                tracks.append(('voice', sung(r, line, secs, cents)))
            continue
        g = p['program'] % 128 if p['program'] not in (26, 27) else int(r.choice(B.electric))
        if family == 'amp':
            dry = B.play(x, secs, int(r.choice(B.electric)), cents=cents)
            tracks.append(('amp', band.amplifier(dry, r, float(np.exp(r.uniform(np.log(6), np.log(45)))))))
        else:
            tracks.append((family, B.play(x, secs, g, drums=family == 'drums', cents=cents)))
    return tracks, secs


LEVELS = {'amp': 0.15, 'guitar': 0.14, 'piano': 0.13, 'organ': 0.08, 'lead': 0.10, 'bass': 0.17, 'drums': 0.17, 'voice': 0.17}


def save(folder, side, name, set_, kind, chords, notes, long, more):
    truth = {'id': name, 'set': set_, 'kind': kind, 'group': name, 'duration': long, 'scale': T.notes_of_key(notes), 'chords': [{k: c[k] for k in ('t', 'end', 'name', 'root', 'intervals', 'bass') if k in c} for c in chords],
             'notes': [[round(x, 3), round(y, 3), int(m), r] for x, y, m, r in notes], **more}
    os.makedirs(f'{folder}/{side}/truth', exist_ok=True)
    with open(f'{folder}/{side}/truth/{name}.json.part', 'w') as f:
        json.dump(truth, f)
    os.replace(f'{folder}/{side}/truth/{name}.json.part', f'{folder}/{side}/truth/{name}.json')


def tempo_of(m, a, b):
    """The tempo, where one holds for nine tenths of the window."""
    t = m['tempos'] + [(m['end'], 0)]
    held = {}
    for (x, bpm), (y, _) in zip(t, t[1:]):
        d = min(b, y) - max(a, x)
        if d > 0:
            held[round(bpm, 1)] = held.get(round(bpm, 1), 0) + d
    if not held:
        return None
    k = max(held, key=held.get)
    return k if sum(v for q, v in held.items() if abs(q / k - 1) < .03) >= .9 * (b - a) else None


def lakh(root, folder, side, want):
    found = json.load(open(f'{folder}/found.json'))['songs']
    salt = salt_of(folder, side)
    for kind, many in want.items():
        # Open: in the order they were looked at. Sealed: in the order of the sha256 of salt and name, once all are looked at. Nobody picks.
        names = sorted((n for n, s in found.items() if s['side'] == side and s['kind'] == kind), key=lambda n: hashlib.sha256((salt + n).encode()).hexdigest() if side == 'sealed' else n)[:many]
        for n in names:
            if os.path.exists(f'{folder}/{side}/truth/{n}.json'):
                continue
            stop_in_time()
            s = found[n]
            c, m = look(f"{root}/{s['file']}")
            r = np.random.default_rng(int(hashlib.sha256((salt + n).encode()).hexdigest()[:16], 16))
            cents = float(np.round(r.uniform(-35, 35), 1)) if r.random() < .5 else 0.0
            chords, notes, _ = truth_of(roles(c), s['from'], s['to'])
            tracks, secs = play(r, c, s['from'], s['to'], cents)
            x = band.desk(tracks, r, secs, LEVELS)
            band.write(f'{folder}/{side}/audio/{n}.m4a', x)
            save(folder, side, n, 'midi', kind, chords, notes, len(x) / band.SR, {'cents': cents, 'bpm': tempo_of(m, s['from'], s['to']), 'beatsPerBar': 4})
            print(n, side, kind, len(chords), 'chords', round(secs), 's', flush=True)


def slakh(root, folder):
    import subprocess
    import yaml
    for t in sorted(os.listdir(root)):
        d, name = f'{root}/{t}', f'slakh-{t[-5:]}'
        if not os.path.exists(f'{d}/mix.wav'):
            continue
        meta = yaml.safe_load(open(f'{d}/metadata.yaml'))
        parts = []
        for s, x in meta['stems'].items():
            if not os.path.exists(f'{d}/MIDI/{s}.mid'):
                continue
            for p in smf.read(f'{d}/MIDI/{s}.mid')['parts']:
                parts.append({**p, 'drums': bool(x['is_drum']), 'program': x['program_num'] % 128, 'name': x.get('midi_program_name') or ''})
        c = cast(parts, bends=True)
        if isinstance(c, str):
            print(name, c)
            continue
        notes = roles(c)
        end = max(n[1] for n in notes)
        a, b = window(notes, end, hashlib.sha256(('window' + name).encode()).digest())
        chords, cut, like = truth_of(notes, a, b)
        kind = kind_of(like)
        if kind is None:
            print(name, 'the notes settle too little', like)
            continue
        side = side_of(name)
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', f'{d}/mix.wav', '-ac', '1', '-ar', str(band.SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
        band.write(f'{folder}/{side}/audio/{name}.m4a', np.frombuffer(raw, np.float32))
        save(folder, side, name, 'slakh', kind, chords, cut, b - a, {'cents': 0.0, 'bpm': None, 'beatsPerBar': 4})
        print(name, side, kind, like, flush=True)


if __name__ == '__main__':
    if sys.argv[1] == 'find':
        find(sys.argv[2], os.path.abspath(sys.argv[3]))
    elif sys.argv[1] == 'lakh':
        lakh(sys.argv[2], os.path.abspath(sys.argv[3]), sys.argv[4], dict(zip(('power', 'riff', 'plain'), map(int, sys.argv[5:8]))))
    else:
        slakh(sys.argv[2], os.path.abspath(sys.argv[3]))
