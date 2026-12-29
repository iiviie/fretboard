"""
Real guitars to teach the ear with, by the half beat or by the chord:
    python teach_guitars.py guitarset FOLDER HEARD OUT.npz  GuitarSet's OPEN pieces only (FOLDER as the ruler laid it out, HEARD: kept `sound`)
    python teach_guitars.py pickup FOLDER HEARD ZIP OUT.npz the same pieces from the strings' own pickup (audio_mono-pickup_mix.zip)
    python teach_guitars.py techs ZIP-FOLDER OUT.npz        Guitar-TECHS: every sort of chord in every key, two players through an amplifier
    python teach_guitars.py bank ZIP-FOLDER OUT.npz         Guitar-TECHS: every single note, for teach_songs.py to play with
Both sets are CC BY 4.0. Goes on where it stopped (techs).
"""
import json
import os
import re
import struct
import subprocess
import sys
import time
import zipfile

import numpy as np

import ear
import sound as S
from teach_songs import KINDS, NAMES

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.dirname(HERE))


def kind_of(intervals):
    """Our name for a set of notes above the root, by its best fit."""
    s = set(intervals)
    for k in NAMES:
        if set(KINDS[k][0]) == s:
            return NAMES.index(k)
    best = max(NAMES, key=lambda k: (len(s & set(KINDS[k][0])) - .6 * len(s ^ set(KINDS[k][0])), -len(KINDS[k][0])))
    return NAMES.index(best)


def guitarset(folder, heard, out, pickup=None):
    import beats as B
    X, Y, G, P = [], [], [], []
    songs = json.load(open(f'{folder}/open/songs.json'))
    for n, s in songs.items():
        if s['set'] != 'guitarset':
            continue
        h = dict(np.load(f'{heard}/{n}.npz'))
        t = json.load(open(f'{folder}/open/truth/{n}.json'))
        edge = B.half_beats(B.track(h)['beats'], h['full'].shape[1])
        full = h['full']
        if pickup:
            piece, who = n.rsplit('_', 1)
            name = next(f for f in pickup.namelist() if f.endswith(f'{who}_{piece}_comp_mix.wav'))
            raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-ac', '1', '-ar', str(S.SR), '-f', 'f32le', '-'], input=pickup.read(name), check=True, capture_output=True).stdout
            C = S.spectrum(np.frombuffer(raw, np.float32).copy())
            full = S.fit(S.semitones(S.tuned(C, S.cents_off(C)[0])), full.shape[1])
        x = ear.by_slot(full, None, edge)
        mid = (edge[1:] + edge[:-1]) / 2 / S.FPS
        y = np.full((len(mid), 3), -1, np.int8)
        good = np.zeros(len(mid), bool)
        for c in t['chords']:
            k = (mid >= c['t']) & (mid < c['end'])
            good |= k
            if c.get('root') is not None:
                y[k] = (c['root'], kind_of(c['intervals']), c['bass'])
        X.append(x[good]); Y.append(y[good]); G += [t['group']] * int(good.sum()); P += [n] * int(good.sum())
    np.savez(out, x=np.concatenate(X).astype(np.float16), y=np.concatenate(Y), group=np.array(G), piece=np.array(P))
    print(len(G), 'half beats of', len(set(P)), 'recordings of', len(set(G)), 'pieces')


def pickup(folder, heard, archive, out):
    guitarset(folder, heard, out, zipfile.ZipFile(archive))


def midi_notes(data):
    """[(start s, end s, pitch)] of a MIDI file."""
    div = struct.unpack('>H', data[12:14])[0]
    at, tracks = 14, []
    while at + 8 <= len(data):
        n = struct.unpack('>I', data[at + 4:at + 8])[0]
        if data[at:at + 4] == b'MTrk':
            tracks.append(data[at + 8:at + 8 + n])
        at += 8 + n
    events = []
    for tr in tracks:
        i = tick = status = 0

        def number():
            nonlocal i
            v = 0
            while True:
                b = tr[i]; i += 1
                v = v << 7 | b & 127
                if b < 128:
                    return v
        while i < len(tr):
            tick += number()
            if tr[i] >= 128:
                status = tr[i]; i += 1
            if status == 0xFF:
                kind = tr[i]; i += 1
                n = number()
                if kind == 0x51:
                    events.append((tick, 0, int.from_bytes(tr[i:i + n], 'big'), 0))
                i += n
            elif status in (0xF0, 0xF7):
                i += number()
            elif status >> 4 in (0xC, 0xD):
                i += 1
            else:
                a, b = tr[i], tr[i + 1]; i += 2
                if status >> 4 == 9 and b:
                    events.append((tick, 2, a, b))
                elif status >> 4 in (8, 9):
                    events.append((tick, 1, a, 0))
    events.sort()
    now, last, tempo, on, out = 0.0, 0, 500000, {}, []
    for tick, what, a, _ in events:
        now += (tick - last) * tempo / 1e6 / div
        last = tick
        if what == 0:
            tempo = a
        elif what == 2:
            on.setdefault(a, now)
        elif a in on:
            out.append((on.pop(a), now, a))
    return sorted(out)


TECHS = {'maj': '', 'min': 'm', 'dim': 'dim', 'aug': 'aug', 'm7b5': 'm7b5', '7': '7', 'm7': 'm7', 'Maj7': 'maj7'}


def techs(folder, out):
    os.makedirs(out + '.parts', exist_ok=True)
    t0 = time.time()
    for p in ('P1', 'P2'):
        z = zipfile.ZipFile(f'{folder}/{p}_chords.zip')
        for f in sorted(z.namelist()):
            m = re.fullmatch(p + r'_chords/audio/micamp/micamp_(\w+?)_(\w+)\.wav', f)
            path = f'{out}.parts/{p}_{m[1]}_{m[2]}.npz' if m else None
            if not m or m[2] not in TECHS or os.path.exists(path):
                continue
            kind = TECHS[m[2]]
            raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-ac', '1', '-ar', str(S.SR), '-f', 'f32le', '-'], input=z.read(f), check=True, capture_output=True).stdout
            C = S.spectrum(np.frombuffer(raw, np.float32).copy())
            F = S.semitones(S.tuned(C, S.cents_off(C)[0]))
            notes = midi_notes(z.read(f'{p}_chords/midi/midi_{m[1]}_{m[2]}.mid'))
            groups = []
            for a, b, q in notes:
                if groups and a - groups[-1][0] < .25:
                    groups[-1][1] = max(groups[-1][1], b); groups[-1][2].append(q)
                else:
                    groups.append([a, b, [q]])
            edge, y = [], []
            iv = set(KINDS[kind][0])
            for a, b, q in groups:
                pcs = {x % 12 for x in q}
                roots = [r for r in range(12) if {(r + i) % 12 for i in iv} == pcs]
                if not roots or b - a < .2:
                    continue
                root = min(q) % 12 if min(q) % 12 in roots else roots[0]
                parts = max(1, int(min(b - a, 2) / .4))
                for k in range(parts):
                    edge.append(((a + (b - a) * k / parts) * S.FPS, (a + (b - a) * (k + 1) / parts) * S.FPS)); y.append((root, NAMES.index(kind), min(q) % 12))
            x = np.concatenate([ear.by_slot(F, None, np.array(e)) for e in edge]) if edge else np.zeros((0, 2, 84))
            np.savez(path + '.part.npz', x=x.astype(np.float16), y=np.array(y, np.int8).reshape(-1, 3))
            os.replace(path + '.part.npz', path)
            print(p, m[1], m[2], len(notes), len(groups), len(y), round(time.time() - t0), flush=True)
            if time.time() - t0 > 540:
                return print('more to do')
    got = [np.load(f'{out}.parts/{f}') for f in sorted(os.listdir(out + '.parts'))]
    np.savez(out, x=np.concatenate([g['x'] for g in got]), y=np.concatenate([g['y'] for g in got]))
    print('done', sum(len(g['y']) for g in got))


def bank(folder, out, secs=2.6):
    """[takes, pitches 40 to 88, samples]: a note each, from its stroke on."""
    n = int(secs * S.SR)
    takes, names = [], []
    for p in ('P1', 'P2'):
        z = zipfile.ZipFile(f'{folder}/{p}_singlenotes.zip')
        notes = midi_notes(z.read(f'{p}_singlenotes/midi/midi_allsinglenotes.mid'))
        for way in ('micamp', 'directinput'):
            raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-ac', '1', '-ar', str(S.SR), '-f', 'f32le', '-'], input=z.read(f'{p}_singlenotes/audio/{way}/{way}_allsinglenotes.wav'), check=True, capture_output=True).stdout
            y = np.frombuffer(raw, np.float32)
            got = np.zeros((49, n), np.float32)
            for i, (a, b, m) in enumerate(notes):
                if not 40 <= m <= 88 or got[m - 40].any():
                    continue
                # Its own stroke, near the time the file says.
                k = int(max(0, a - .06) * S.SR)
                x = y[k:k + int(.2 * S.SR)]
                if len(x) < 2000:
                    continue
                e = np.convolve(x ** 2, np.ones(110) / 110, 'same')
                k += max(0, int(np.argmax(e > .25 * e.max())) - 60)
                end = int(min(b, a + secs) * S.SR)
                s = y[k:min(k + n, max(end, k + 4000))].copy()
                f = min(len(s), 1500)
                s[-f:] *= np.linspace(1, 0, f)
                got[m - 40, :len(s)] = s / (np.sqrt((s[:S.SR] ** 2).mean()) + 1e-9)
            takes.append(got); names.append(f'{p}-{way}')
            print(p, way, int((np.abs(got).max(1) > 0).sum()), 'pitches of', len(notes), 'notes', flush=True)
    np.savez(out, x=np.stack(takes).astype(np.float16), names=np.array(names))


if __name__ == '__main__':
    {'guitarset': guitarset, 'pickup': pickup, 'techs': techs, 'bank': bank}[sys.argv[1]](*sys.argv[2:])
