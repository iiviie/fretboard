"""
A real hand on real strings: EGDB (Chen and others, ICASSP 2022, ss12f32v.github.io/Guitar-Transcription), 240 clips of one guitarist with
every note written down by string. No licence is given with it, only "feel free to use": it stays on this machine, for this exam alone.
The chords are read from those notes (notes.py). Every clip with chords in it is used; nobody picks.

    python player.py EGDB_FOLDER FOLDER

The sound is one of the makers' real amplifiers where the clip has them, else the plain pickup signal through ours (band.py): driven for
power chords, mostly clean for the rest.
"""
import glob
import hashlib
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), HERE]
import band  # noqa: E402
import smf  # noqa: E402
from midi_songs import poly, save, truth_of  # noqa: E402
from split2 import side_of  # noqa: E402

AMPS = ('Marshall', 'Mesa', 'Plexi', 'JCjazz', 'Ftwin')


def main(root, folder):
    import soundfile as sf
    n = {}
    for f in sorted(glob.glob(f'{root}/audio_label/*.mid*')):
        i = os.path.basename(f).split('.')[0]
        amps = [a for a in AMPS if os.path.exists(f'{root}/audio_{a}/{i}.wav')]
        if not amps and not os.path.exists(f'{root}/audio_DI/{i}.wav'):
            continue
        m = smf.read(f)
        notes = sorted((a, b, p, 'harm') for q in m['parts'] for a, b, p, v in q['notes'])
        if not notes or poly(notes) <= .4:
            continue
        end = max(x[1] for x in notes)
        chords, cut, like = truth_of(notes, 0.0, end)
        if like['settled'] < .7 or like['chords'] < 5:
            continue
        kind = 'plain' if like['bare'] < .4 else 'riff' if like['short'] >= .33 else 'power'
        name = f'player-{i}'
        side = side_of(name)
        n[side, kind] = n.get((side, kind), 0) + 1
        if os.path.exists(f'{folder}/{side}/truth/{name}.json'):
            continue
        r = np.random.default_rng(int(hashlib.sha256(name.encode()).hexdigest()[:16], 16))
        way = amps[int(r.integers(len(amps)))] if amps else 'DI'
        x, sr = sf.read(f'{root}/audio_{way}/{i}.wav')
        x = x if x.ndim == 1 else x.mean(1)
        if sr != band.SR:
            import soxr
            x = soxr.resample(x, sr, band.SR)
        drive = None
        if way == 'DI':
            drive = float(np.exp(r.uniform(np.log(6), np.log(45)))) if kind != 'plain' else float(np.exp(r.uniform(np.log(.6), np.log(5))))
            x = band.amplifier(x, r, drive)
        x = x / (np.quantile(np.abs(x), .9995) + 1e-9) * .8
        band.write(f'{folder}/{side}/audio/{name}.m4a', x)
        # What a strong pick leaves out of tune isn't told anywhere: no tuning, no tempo, no key asked here but the scale.
        save(folder, side, name, 'player', kind, chords, cut, len(x) / band.SR, {'cents': None, 'bpm': None, 'beatsPerBar': 4, 'amp': way, 'drive': drive})
    print(n)


if __name__ == '__main__':
    main(sys.argv[1], os.path.abspath(sys.argv[2]))
