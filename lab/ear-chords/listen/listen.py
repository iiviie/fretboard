"""
The chords of a song from its recording alone.

    python listen.py SONG-FOLDER OUT.json             the folder holds the recording (song.*, mix.* or audio.*) and its parts (bass.*, drums.*, vocals.*,
                                                      harmonic.* or guitar/piano/other.*), there or in parts/. Without parts the recording has to do.
    python listen.py --songs SONGS.json OUT-FOLDER    many: {name: {"audio": path, "parts": {"bass": path, ...}}}

Out comes one JSON: key, tempo, how far off concert pitch, beats, bars, chords [t, end, chord, how sure], the song's stretches with every kind
written once, and the capo and shapes that make it easiest. The same recording gives the same answer. No sheet, no words, no net.
"""
import json
import os
import re
import sys

for v in ('OMP_NUM_THREADS', 'VECLIB_MAXIMUM_THREADS', 'OPENBLAS_NUM_THREADS'):
    os.environ.setdefault(v, '1')

import numpy as np  # noqa: E402

import beats as B  # noqa: E402
import decode as D  # noqa: E402
import ear  # noqa: E402
import form  # noqa: E402
import shapes  # noqa: E402
import sound as S  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SOUNDS = ('.wav', '.flac', '.m4a', '.mp3', '.ogg', '.opus', '.webm', '.aac')

# Every number here was chosen on open material only (README.md says how).
SET = dict(net=1.0, template=0.5, change=4.0, key_weight=1.0, key_change=14.0, slip=9.0, waltz=6.0, share_gain=0.3, none=5.0, hush=0.04, again=1.0, slow=88.0, bass=0.3, turned=0.08, dwell=0.0, rest=1.5, cool=0.2)

MAJ, MIN, DIM, AUG, SUS = range(5)
NOTES_OF = [(0, 4, 7), (0, 3, 7), (0, 3, 6), (0, 4, 8), (0, 5, 7)]


def soft(z):
    z = z - z.max(1, keepdims=True)
    return z - np.log(np.exp(z).sum(1, keepdims=True))


def unit(x):
    return x / (np.linalg.norm(x, axis=1, keepdims=True) + 1e-6)


def folded(x, lo, hi):
    """Twelve notes from the rows between two pitches."""
    out = np.zeros((len(x), 12), np.float32)
    for i in range(lo - S.LOW, hi - S.LOW):
        out[:, (S.LOW + i) % 12] += x[:, i]
    return out


TEMPLATE = unit(np.array([[(p - r) % 12 in NOTES_OF[q] for p in range(12)] for q in range(5) for r in range(12)], float))


def by_template(x):
    """How well plain chords lie over the notes heard: no learning in it."""
    high, low = unit(folded(x[:, 0], 40, 95)), unit(folded(x[:, 1], 28, 60))
    m = 16 * (high @ TEMPLATE.T) + 4.8 * np.tile(low, 5)
    m[:, 24:] -= 1.3
    return np.column_stack([m, np.full(len(x), 5.6)])


def alike(x, reach=16):
    """[slots, slots]: how much two moments sound the same, four beats and more on either side of them taken along."""
    v = np.concatenate([unit(folded(x[:, 0], 40, 95)), .6 * unit(folded(x[:, 1], 28, 60))], 1)
    v = unit(v - v.mean(0))
    G = v @ v.T
    n = len(G)
    P, one = np.pad(G, reach), np.pad(np.ones_like(G), reach)
    out, count = np.zeros_like(G), np.zeros_like(G)
    for d, w in zip(range(-reach, reach + 1), np.hanning(2 * reach + 3)[1:-1]):
        s = slice(reach + d, reach + d + n)
        out += w * P[s, s]
        count += w * one[s, s]
    return out / count


def told_together(E, A, top=4, least=0.5, gain=0.3):
    """Every moment hears also what was heard where the song sounded the same."""
    n = len(A)
    i = np.arange(n)
    M = A.copy()
    M[np.abs(i[:, None] - i[None]) < 8] = -1
    left, right = np.pad(M, ((0, 0), (1, 0)), constant_values=-1)[:, :-1], np.pad(M, ((0, 0), (0, 1)), constant_values=-1)[:, 1:]
    V = np.where((M >= left) & (M >= right) & (M > least), M, -1)
    at = np.argsort(-V, 1, kind='stable')[:, :top]
    v = np.take_along_axis(V, at, 1)
    w = np.where(v > least, np.clip((v - least) / (1 - least) * 2, 0, 1), 0)
    total = 1 + w.sum(1)
    return (E + np.einsum('nk,nkc->nc', w, E[at])) / total[:, None] * (total ** gain)[:, None]


def slot_mean(x, edge):
    c = np.concatenate([[0], np.cumsum(x, dtype=np.float64)])
    e = np.clip(np.round(edge).astype(int), 0, len(x))
    return (c[e[1:]] - c[e[:-1]]) / np.maximum(1, e[1:] - e[:-1])


def fits(h, edge, weights, set_):
    """-> what is heard at every half beat, [slots, chords] log fits, and what the ear says of single notes and the bass."""
    x = ear.by_slot(h['full'], h.get('bass'), edge)
    chords, over, low = ear.look(weights, ear.shape_in(x))
    E = np.column_stack([set_['net'] * np.maximum(soft(chords), -12), np.full(len(x), -set_['none'])])
    E = E + set_['template'] * by_template(x)
    if set_['bass']:
        # The bass plays the chord's lowest note, and that is mostly its root.
        b = np.exp(soft(low))
        E[:, :-1] += set_['bass'] * np.log(np.concatenate([sum((1 if i == 0 else set_['turned']) * np.roll(b, -n, 1) for i, n in enumerate(NOTES_OF[q])) for q in range(5)], 1) + .02)
    # No chord: where next to nothing sounds.
    loud, tune = slot_mean(h['loud'], edge), slot_mean(h['harm_loud'], edge)
    quiet = (loud < .05 * np.percentile(loud, 95)) | (tune < set_['hush'] * np.percentile(tune, 95))
    E[quiet, :-1] *= .2
    E[quiet, -1] = set_['rest']
    return x, E, over, soft(low)


def way(E, parts, first, set_):
    best = None
    for beats in ([set_['only']] if set_.get('only') else (4, 3)):
        got = D.path(E, beats, parts, first, **{k: set_[k] for k in ('change', 'key_weight', 'key_change', 'slip', 'dwell')})
        worth = got[3] - (set_['waltz'] if beats == 3 else 0)
        if best is None or worth > best[0]:
            best = (worth, beats, got)
    return best[1], best[2]


def spans(chord):
    """[(from, to)] of the runs of one chord."""
    cut = np.flatnonzero(np.diff(chord)) + 1
    return list(zip([0, *cut.tolist()], [*cut.tolist(), len(chord)]))


def named(root, q, over, low):
    """
    The chord's full name from what was heard over it all the while: over [12] how surely each note above the root is meant (log odds), low [12] the bass.
    Plain unless something more is plainly there.
    """
    o = lambda i: over[i]
    n = ''
    if q == MAJ:
        n = '7' if o(10) > SURE['7'] and o(10) > o(11) else 'maj7' if o(11) > SURE['maj7'] else 'add9' if o(2) > SURE['add9'] else ''
        if o(4) < -SURE['5'] and o(3) < -SURE['5'] and not n:
            n = '5'
    elif q == MIN:
        n = 'm7' if o(10) > SURE['m7'] else 'm'
        if o(3) < -SURE['5'] and o(4) < -SURE['5']:
            n = '5'
    elif q == DIM:
        n = 'm7b5' if o(10) > SURE['m7b5'] and o(10) > o(9) else 'dim7' if o(9) > SURE['dim7'] else 'dim'
    elif q == AUG:
        n = 'aug'
    else:
        n = 'sus2' if o(2) > o(5) else 'sus4'
    bass = None
    own = {4: MAJ, 3: MIN}
    b = int(np.argmax(low))
    step = (b - root) % 12
    if step in (3, 4, 7, 10, 11, 2) and low[b] - low[root] > SURE['slash'] and step in ((3, 7, 10) if q == MIN else (4, 7, 10, 11, 2) if q == MAJ else ()):
        bass = b
    return n, bass


def key_of(runs):
    """
    The song's key from its chords, [(root, type, how long)]: the one whose usual chords these are; the first chord is a hint, so are steps from a fifth above,
    and how long its own chord is held. 0 to 11 major, 12 to 23 minor.
    """
    total = sum(d for *_, d in runs)
    worth = np.zeros(24)
    for root, q, d in runs:
        worth += D.SHARE[:, q * 12 + root] * d / total
    home = lambda k, root, q: root == k % 12 and (q == SUS or q == (k >= 12))
    for k in range(24):
        steps = sum(home(k, *b[:2]) and (a[0] - b[0]) % 12 == 7 for a, b in zip(runs, runs[1:]))
        worth[k] += .3 * home(k, *runs[0][:2]) + steps / len(runs) + .5 * sum(d for root, q, d in runs if home(k, root, q)) / total
    return int(worth.argmax())


SURE = {'7': 1.0, 'maj7': 1.0, 'm7': 1.0, 'add9': 1.5, '5': 2.0, 'm7b5': 0.5, 'dim7': 0.5, 'slash': 2.0}


def listen(song, weights=None, set_=None, heard=None):
    set_ = {**SET, **(set_ or {})}
    weights = weights if weights is not None else dict(np.load(f'{HERE}/ear.npz'))
    h = heard if heard is not None else S.hear(song)
    b = B.track(h)
    # Half beats; quarters where the beat is slow, so that no chord is too short to be told.
    parts = 4 if b['bpm'] < set_['slow'] else 2
    edge, first = B.slots(b['beats'], h['full'].shape[1], parts)
    x, heard_, over, low = fits(h, edge, weights, set_)
    E = told_together(heard_, alike(x), gain=set_['share_gain'])
    beats, (chord, place, key, _) = way(E, parts, first, set_)
    bars = form.bars_of(place)
    sound = unit(np.concatenate([unit(folded(x[:, 0], 40, 95)), .6 * unit(folded(x[:, 1], 28, 60))], 1))
    blocks = form.kinds(*form.likeness(bars, chord, sound, parts * beats))
    if set_['again']:
        # Once more, with every stretch that comes back heard together with its other rounds, bar by bar.
        E = form.together(E, bars, blocks, set_['again'])
        beats, (chord, place, key, _) = way(E, parts, first, {**set_, 'only': beats})
        bars = form.bars_of(place)
        blocks = form.kinds(*form.likeness(bars, chord, sound, parts * beats))
    sure = D.sureness(E * set_['cool'], chord, place, key, beats, parts, set_['change'], set_['key_weight'], set_['dwell'])
    t = edge / S.FPS
    t[-1] = max(t[-2], h['seconds'])
    runs = [(int(chord[i]) % 12, int(chord[i]) // 12, float(t[j] - t[i])) for i, j in spans(chord) if chord[i] != D.NONE and t[j] > t[i]]
    k = key_of(runs) if runs else 0
    # Runs of one chord.
    out = []
    for i, j in spans(chord):
        c = int(chord[i])
        if t[j] > t[i]:
            one = {'t': round(float(t[i]), 3), 'end': round(float(t[j]), 3)}
            if c == D.NONE:
                one['chord'] = 'N'
            else:
                root, q = c % 12, c // 12
                n, bass = named(root, q, over[i:j, root].mean(0), low[i:j].mean(0))
                one['chord'] = shapes.write(root, k % 12, k >= 12, q == DIM) + n + ('/' + shapes.write(bass, k % 12, k >= 12, True) if bass is not None else '')
            one['sure'] = round(float(sure[i:j, c].mean()), 3)
            out.append(one)
    # What is heard only in passing doesn't choose the capo.
    names = [c['chord'] for c in out if c['chord'] != 'N']
    held = {n: sum(c['end'] - c['t'] for c in out if c['chord'] == n) for n in names}
    names = [n for n in names if held[n] >= .02 * sum(held.values())]
    capo, played, easy = shapes.best_capo(names) if names else (0, [], 1.0)
    return {
        'key': shapes.key_name(k % 12, k >= 12), 'tempo': round(float(b['bpm']), 1), 'cents': round(float(h['cents']), 1), 'beatsPerBar': beats,
        'beats': [round(float(v), 3) for v in b['beats']], 'bars': [round(float(t[a]), 3) for a, _ in bars], 'chords': out,
        **form.written(blocks, bars, t, out),
        'capo': capo, 'shapes': dict(zip(dict.fromkeys(names), played)),
    }


def of_folder(folder):
    """What a song's folder holds."""
    got = {}
    for d in (folder, f'{folder}/parts'):
        for f in sorted(os.listdir(d)) if os.path.isdir(d) else []:
            stem, ext = os.path.splitext(f)
            if ext.lower() in SOUNDS:
                got.setdefault(stem.lower(), f'{d}/{f}')
    parts = {k: got[k] for k in ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic') if k in got}
    whole = next((got[k] for k in ('song', 'mix', 'audio', 'recording') if k in got), None) or next((p for k, p in got.items() if k not in parts), None)
    if not whole:
        sys.exit(f'No recording in {folder} (song.*, mix.* or audio.*).')
    return {'audio': whole, 'parts': parts}


def write(path, value):
    with open(path + '.part', 'w') as f:
        json.dump(value, f)
    os.replace(path + '.part', path)


if __name__ == '__main__':
    if sys.argv[1] == '--songs':
        os.makedirs(sys.argv[3], exist_ok=True)
        for name, song in json.load(open(sys.argv[2])).items():
            if not os.path.exists(f'{sys.argv[3]}/{name}.json'):
                write(f'{sys.argv[3]}/{name}.json', listen(song))
    else:
        write(sys.argv[2], listen(of_folder(sys.argv[1])))
