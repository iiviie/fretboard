"""
Made-up rock songs to teach and try the listener with: riffs of quick power chords, power chords beside whole ones, clean songs between them.
They are played by ../make_songs.py, with the notes of real guitars (Guitar-TECHS, CC BY 4.0: BANK, made by ear-chords-a's teach_guitars.py `bank`).
They are not the ruler's songs and no test of how good the listener is.

    BANK=bank.npz python make_rock.py FOLDER FROM TO        # FOLDER/{made/NAME,truth/NAME.json,songs.json}; goes on where it stopped
"""
import hashlib
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import make_songs as M  # noqa: E402

STEPS = [[1, 1, 1, 1], [2, 1, 1], [1.5, .5, 1, 1], [1.5, 1.5, 1], [1, 1, 2], [.5, .5, 1, .5, .5, 1], [2, 2], [3, 1], [1.5, .5, 2], [3, .5, .5], [4], [1, .5, .5, 1, 1], [2.5, .5, 1]]
WALK = {True: ([0, 3, 5, 7, 8, 10, 1, 6], [6, 4, 4, 3, 3, 4, 1, .5]), False: ([0, 10, 5, 7, 3, 8, 2, 9], [6, 3, 4, 4, 1.5, 1, 1.5, 1.5])}
THIRD = {True: {0: 'm', 2: 'dim', 3: '', 5: 'm', 7: 'm', 8: '', 10: '', 1: '', 6: 'dim'}, False: {0: '', 2: 'm', 4: 'm', 5: '', 7: '', 9: 'm', 10: '', 3: '', 8: ''}}


def riff(r, minor, bpm, slow):
    """A bar or two of steps: [(steps above the key's note, beats)]."""
    fit = [s for s in STEPS if min(s) * 60 / bpm >= .28 and (not slow or min(s) >= 2)]
    out = []
    for _ in range(int(r.choice([1, 2, 2, 4] if not slow else [2, 4, 4]))):
        for d in fit[r.integers(len(fit))]:
            at, w = WALK[minor]
            w = np.array(w, float)
            if out:
                w[at.index(out[-1][0])] = 0
            out.append((0 if not out else int(r.choice(at, p=w / w.sum())), d))
    return out


def compose(r):
    minor = bool(r.random() < .65)
    tonic = int(r.integers(12))
    bpm = float(np.round(r.uniform(66, 170), 1))
    loud = r.random() < .62                      # through an amplifier turned up
    fast = r.random() < (.75 if loud else .25)   # a riff, or chords by the bar
    bare = float(r.choice([1, .85, .5, .15])) if loud else float(r.choice([0, 0, .1, .4]))   # how many of its chords have no third
    colour = 0 if fast else float(r.choice([0, .2, .5]))
    parts = {}
    for label, quick in (('verse', fast), ('chorus', fast and r.random() < .5), ('bridge', False)):
        steps = riff(r, minor, bpm, not quick)
        names, own = [], {}
        for at, d in steps:
            root = (tonic + at) % 12
            if at not in own or r.random() < .1:
                q = THIRD[minor][at]
                if minor and at == 7 and r.random() < .5:
                    q = ''
                n = M.name_of(root)
                if r.random() < bare:
                    own[at] = n + '5'
                elif q != 'dim' and r.random() < colour:
                    own[at] = n + (r.choice(['m7', 'm7', 'sus4']) if q == 'm' else r.choice(['7', 'maj7', 'sus4', 'sus2', 'add9']) if at != 7 else r.choice(['7', 'sus4']))
                else:
                    own[at] = n + q
            names.append((own[at], d))
        parts[label] = names
    parts['intro'] = parts['verse']
    form = [('intro', 4), ('verse', 8), ('chorus', 8), ('verse', 8), ('bridge', 8), ('chorus', 8)]
    out, beat = [], 0.0
    for i, (label, bars) in enumerate(form):
        end = beat + 4 * bars
        k = 0
        while beat < end - 1e-9:
            n, d = parts[label][k % len(parts[label])]
            d = min(d, end - beat)
            out.append({'beat': beat, 'name': n, 'part': label, 'round': i})
            beat += d
            k += 1
        if beat * 60 / bpm > 80:
            break
    style = 'rock' if loud else str(r.choice(['strum', 'pick', 'piano'], p=[.6, .25, .15]))
    return {'minor': minor, 'tonic': tonic, 'style': style, 'bpb': 4, 'bpm': bpm, 'chords': out, 'beats': beat, 'cents': float(np.round(r.uniform(-33, 33), 1)), 'push': 0.0, 'up': 0}


def real_notes(path):
    """make_songs' string, from real guitars' notes: the nearest one of a take, moved to the pitch asked for."""
    bank = np.load(path)['x'].astype(np.float32)
    made = M.plucked
    take = {}

    def note(r, f, secs, bright, tau, pos=0.18, stiff=6e-5, pick=0.25):
        if bright >= 1.45:   # the bass, the piano and nylon strings stay make_songs' own
            return made(r, f, secs, bright, tau, pos, stiff, pick)
        if take.get('for') is not r:
            take.update({'for': r, 'at': int(r.integers(len(bank)))})
        m = 69 + 12 * np.log2(f / 440)
        have = [i for i in range(49) if bank[take['at'], i].any()]
        i = min(have, key=lambda i: abs(40 + i - m))
        x = bank[take['at'], i]
        step = 2 ** ((m - 40 - i) / 12) * 22050 / M.SR
        t = np.arange(int(min(secs * M.SR, (len(x) - 2) / step))) * step
        y = np.interp(t, np.arange(len(x)), x)
        return y / (np.abs(y).max() + 1e-9)
    M.plucked = note


def main():
    folder, a, b = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    real_notes(os.environ['BANK'])
    plain = M.compose
    for i in range(a, b):
        M.compose = compose if i < 100 else plain  # from 100 on: make_songs' own songs (7ths, slash chords), with real guitars' notes
        M.make(folder, f'rock-{i:03d}', 'open', 'rock ')
    names = sorted(n[:-5] for n in os.listdir(f'{folder}/open/truth') if n.endswith('.json'))
    out = {}
    for n in names:
        d = f'{folder}/open/made/{n}'
        out[n] = {'set': 'made', 'audio': f'{d}/song.m4a', 'parts': {k: f'{d}/parts/{k}.m4a' for k in ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')}}
    json.dump(out, open(f'{folder}/open/songs.json', 'w'), indent=1)


if __name__ == '__main__':
    main()
