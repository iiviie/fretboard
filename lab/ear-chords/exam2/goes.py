"""
Do the written notes belong to the sound? For what others recorded and wrote down (EGDB, BabySlakh); ours is made from the notes.

    python goes.py FOLDER           writes FOLDER/{open,sealed}/left_out.json, which split2.py's lists leave out

The written notes as a roll of the twelve, ten times a second, against the sound's own twelve (librosa's chroma), each without its mean: 1 is the
same, 0 has nothing to do with it. Under 0.3 the notes are another clip's, or shifted. No chord is looked at, nobody listens to chords.
"""
import json
import os
import subprocess
import sys
import warnings

import numpy as np

warnings.filterwarnings('ignore')
LEAST = 0.3


def fit(audio, notes):
    import librosa
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', audio, '-ac', '1', '-ar', '11025', '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    c = librosa.feature.chroma_stft(y=np.frombuffer(raw, np.float32), sr=11025, n_fft=2048, hop_length=1102)
    r = np.zeros((12, c.shape[1]))
    for a, b, m, _ in notes:
        r[m % 12, int(a * 10):max(int(a * 10) + 1, int(b * 10))] = 1
    c, on = c - c.mean(0), r.any(0)
    r = r - r.mean(0)
    return float(((c * r).sum(0) / (np.linalg.norm(c, axis=0) * np.linalg.norm(r, axis=0) + 1e-9))[on].mean())


if __name__ == '__main__':
    for side in ('open', 'sealed'):
        d = f'{sys.argv[1]}/{side}'
        out, all_ = {}, {}
        for f in sorted(os.listdir(f'{d}/truth')):
            n = f[:-5]
            if n.startswith(('player-', 'slakh-')):
                all_[n] = fit(f'{d}/audio/{n}.m4a', json.load(open(f'{d}/truth/{f}'))['notes'])
                if all_[n] < LEAST:
                    out[n] = f'its notes are not what sounds (fit {all_[n]:.2f})'
        json.dump(out, open(f'{d}/left_out.json', 'w'), indent=1)
        v = sorted(all_.values())
        print(side, len(v), f'clips, fit {np.median(v):.2f} in the middle; the lowest', [round(x, 2) for x in v[:5]], '; left out:', out)
