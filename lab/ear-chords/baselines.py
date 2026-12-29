"""
Plain listeners, to know what has to be beaten. No sheet, no truth: songs.json and the sound.

    uv run --no-project --python 3.11 --with-requirements ../../scripts/requirements-audio.txt python baselines.py FOLDER [hear | say]

hear: beats and twelve notes a beat for every open song (kept in FOLDER/open/heard; goes on where it stopped)
say:  the listeners' outputs, FOLDER/out/NAME/*.json
    chroma-mix     librosa's chroma of the whole recording, 24 major and minor triads, a cost for changing
    chroma-parts   the same of its parts without drums and voice (GuitarSet has none: the whole recording)
    page-ear       what the repo has: src/lib/fits.ts notesAt on every beat, the aligner's templates (scripts/sync.py
                   chord_template, the same as server/pipeline/chordTemplate.ts) of the same triads, the same cost
    page-ear-raw   the same with no cost: each beat's best triad
"""
import json
import os
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [f'{REPO}/scripts', HERE]
from chords import NAMES  # noqa: E402

TRIADS = [(r, q) for q in ('', 'm') for r in range(12)]
# How often each note of a key sounds (Krumhansl and Kessler's).
MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def hear(folder):
    import sync as S
    librosa = S.librosa
    songs = json.load(open(f'{folder}/open/songs.json'))
    os.makedirs(f'{folder}/open/heard', exist_ok=True)
    jobs = []
    for n, s in songs.items():
        path = f'{folder}/open/heard/{n}.npz'
        if not os.path.exists(path):
            y = S.load(s['audio'])
            _, beats, _, _ = S.beat_grid(y)
            harmonic = s['parts'].get('harmonic')
            whole = S.chroma_of(y)
            parts = whole
            if harmonic:
                h = S.load(harmonic)
                parts = S.chroma_of(np.pad(h, (0, max(0, len(y) - len(h))))[:len(y)])
            rms = librosa.feature.rms(y=y, hop_length=S.HOP)[0]
            edge = np.unique(np.concatenate([[0], beats, [whole.shape[1]]]))
            per = lambda x: np.stack([x[..., a:b].mean(-1) for a, b in zip(edge[:-1], edge[1:])], -1)
            np.savez(path + '.part.npz', times=np.append(librosa.frames_to_time(edge[:-1], sr=S.SR, hop_length=S.HOP), len(y) / S.SR), whole=per(whole), parts=per(parts), loud=per(rms))
            os.replace(path + '.part.npz', path)
            print(n, flush=True)
        ear = f'{folder}/open/heard/{n}.ear.json'
        if not os.path.exists(ear):
            jobs.append({'audio': s['audio'], 'times': np.load(path)['times'][:-1].round(4).tolist(), 'out': ear})
    json.dump(jobs, open(f'{folder}/open/heard/jobs.json', 'w'))
    subprocess.run(['npx', 'vite-node', '-c', 'scripts/song.config.ts', 'lab/ear-chords/heard.ts', f'{folder}/open/heard/jobs.json'], cwd=REPO, check=True)


def decode(notes, loud, cost, weight=12.0):
    """The best triad a beat (−1: none), changing only when it pays."""
    import sync as S
    T = np.stack([S.chord_template([r, r + (3 if q else 4), r + 7], r) for r, q in TRIADS])
    x = notes / (np.linalg.norm(notes, axis=0, keepdims=True) + 1e-9)
    say = weight * (T @ x)
    quiet = loud < 0.05 * np.percentile(loud, 95)
    none = np.where(quiet, 2 * weight, 0.3 * weight)
    E = np.vstack([say, none])
    best, back = E[:, 0], []
    for b in range(1, E.shape[1]):
        top = best.argmax()
        stay = best >= best[top] - cost
        back.append(np.where(stay, np.arange(len(best)), top))
        best = np.where(stay, best, best[top] - cost) + E[:, b]
    path = [int(best.argmax())]
    for b in reversed(back):
        path.append(int(b[path[-1]]))
    return [p if p < 24 else -1 for p in path[::-1]]


def key_of(notes, loud):
    m = (notes / (np.linalg.norm(notes, axis=0, keepdims=True) + 1e-9) * loud).sum(1)
    fits = [(np.corrcoef(np.roll(p, t), m)[0, 1], NAMES[t] + q) for p, q in ((MAJOR, ''), (MINOR, 'm')) for t in range(12)]
    return max(fits)[1]


def say(folder, cost=3.0):
    songs = json.load(open(f'{folder}/open/songs.json'))
    for n in songs:
        h = np.load(f'{folder}/open/heard/{n}.npz')
        ear = json.load(open(f'{folder}/open/heard/{n}.ear.json'))
        ear = np.array([e or [0] * 12 for e in ear]).T
        for name, notes, c in (('chroma-mix', h['whole'], cost), ('chroma-parts', h['parts'], cost), ('page-ear', ear, cost), ('page-ear-raw', ear, 0.0)):
            path = decode(notes, h['loud'], c)
            out, t = [], h['times']
            for i, p in enumerate(path):
                label = 'N' if p < 0 else NAMES[TRIADS[p][0]] + TRIADS[p][1]
                if out and out[-1]['chord'] == label:
                    out[-1]['end'] = float(t[i + 1])
                else:
                    out.append({'t': float(t[i]), 'end': float(t[i + 1]), 'chord': label})
            os.makedirs(f'{folder}/out/{name}', exist_ok=True)
            json.dump({'key': key_of(notes, h['loud']), 'chords': out}, open(f'{folder}/out/{name}/{n}.json', 'w'))


if __name__ == '__main__':
    {'hear': hear, 'say': say}[sys.argv[2]](sys.argv[1])
