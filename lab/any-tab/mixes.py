"""
Recordings with known tabs, as they are and inside a band: what the listeners of hear.py are measured on.

    python mixes.py OUT        needs ANYTAB_DATA: the folder that holds guitarset/, egdb/ and r4/ (none of it is committed)

gs_*   GuitarSet (CC BY 4.0), player 5 only, by the microphone: 12 takes of chords, 12 of melody
eg_*   EGDB (its makers: "feel free to use"; no licence stated, so for measuring only), up to 24 pieces through five real amplifiers; RealData is left alone
cm_*   real songs of the Cambridge multitracks (for education: for measuring, and nothing of them leaves the machine): no tab is known, but the guitars are
       there on their own, so that what is heard in the split-out guitar can be held against what is heard in the real one

OUT/NAME/{guitar,mixture}.wav and truth.json ([t, off, string 0 = low E, midi]; none for cm_*). The band of gs_ and eg_ is voice, drums and bass of a cm_ song;
the guitar lies REL dB under it.
"""
import hashlib
import io
import json
import os
import sys
import zipfile
from pathlib import Path

import mido
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

DATA = Path(os.environ['ANYTAB_DATA'])
SR, REL, LONGEST = 44100, -6.0, 30
OPEN = (40, 45, 50, 55, 59, 64)
AMPS = ('Marshall', 'Mesa', 'Plexi', 'Ftwin', 'JCjazz')


def key(n):
    return hashlib.sha256(f'any tab {n}'.encode()).hexdigest()


def mono(f):
    y, sr = sf.read(f, dtype='float64', always_2d=True)
    y = y.mean(1)
    return resample_poly(y, 147, 160) if sr == 48000 else y


def guitarset():
    with zipfile.ZipFile(DATA / 'guitarset/annotation.zip') as za, zipfile.ZipFile(DATA / 'guitarset/audio_mono-mic.zip') as zs:
        files = {n.split('/')[-1]: n for n in zs.namelist() if 'MACOSX' not in n}
        jams = sorted(n for n in za.namelist() if n.split('/')[-1].startswith('05_') and n.endswith('.jams') and 'MACOSX' not in n)
        for kind in ('comp', 'solo'):
            for n in sorted((n for n in jams if n.endswith(f'{kind}.jams')), key=key)[:12]:
                j = json.loads(za.read(n))
                rows = [a['data'] for a in j['annotations'] if a['namespace'] == 'note_midi']
                base = n.split('/')[-1][:-5]
                yield 'gs_' + base, mono(io.BytesIO(zs.read(files[base + '_mic.wav']))), [
                    (d['time'], d['time'] + d['duration'], s, int(round(d['value']))) for s, row in enumerate(rows) for d in row]


def egdb():
    k = 0
    for i in sorted((i for i in range(1, 241) if all((DATA / f'egdb/audio_{a}/{i}.wav').exists() for a in AMPS)), key=key):
        if k == 24:
            return
        now, on, notes, bad = 0, {}, [], 0
        for x in mido.MidiFile(DATA / f'egdb/audio_label/{i}.midi'):
            now += x.time
            if x.type not in ('note_on', 'note_off'):
                continue
            if (x.channel, x.note) in on:
                t = on.pop((x.channel, x.note))
                s = 5 - x.channel
                good = 0 <= s < 6 and 0 <= x.note - OPEN[s] <= 24
                bad += not good
                if good and now - t > .02:
                    notes.append((t, now, s, x.note))
            if x.type == 'note_on' and x.velocity > 0:
                on[(x.channel, x.note)] = now
        if bad or len(notes) < 20:
            continue  # its labels are broken
        amp = AMPS[k % 5]
        k += 1
        yield f'eg_{i}_{amp}', mono(DATA / f'egdb/audio_{amp}/{i}.wav'), notes


def main(out):
    songs = sorted(p for d in ('cmtx', 'cmt8') for p in (DATA / 'r4' / d).iterdir())

    def load(p, s):
        return sf.read(p / f'{s}.wav', dtype='float32', always_2d=True)[0]

    for p in songs:
        d = out / f'cm_{p.name}'
        d.mkdir(parents=True, exist_ok=True)
        for s in ('guitar', 'mixture'):
            sf.write(d / f'{s}.wav', load(p, s)[:60 * SR], SR, subtype='PCM_16')
    for k, (name, y, notes) in enumerate([*guitarset(), *egdb()]):
        y = y[:LONGEST * SR]
        p = songs[k % len(songs)]
        band = sum(load(p, s) for s in ('vocals', 'drums', 'bass'))
        band = np.tile(band, (-(-len(y) // len(band)), 1))[:len(y)]
        g = y / np.sqrt((y ** 2).mean()) * np.sqrt((band ** 2).mean()) * 10 ** (REL / 20)
        g = np.stack([g, g], 1)
        top = max(np.abs(band + g).max(), np.abs(g).max()) / .95
        d = out / name
        d.mkdir(parents=True, exist_ok=True)
        sf.write(d / 'guitar.wav', g / top, SR, subtype='PCM_16')
        sf.write(d / 'mixture.wav', (g + band) / top, SR, subtype='PCM_16')
        (d / 'truth.json').write_text(json.dumps(sorted(n for n in notes if n[0] < len(y) / SR - .1)))
        print(name, p.name, f'{len(y) / SR:.0f} s', len(notes), flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
