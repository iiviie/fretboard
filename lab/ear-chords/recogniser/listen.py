"""
A song's chords from its recording.

    uv run --no-project --python 3.11 --with-requirements requirements.txt python listen.py SONG_FOLDER OUT.json --models MODELS
    ... listen.py --audio song.m4a --parts PARTS_FOLDER OUT.json --models MODELS

SONG_FOLDER holds the recording (song.*, or the only sound file) and, if there are any, its separated parts beside it or in parts/:
vocals, drums, bass, and guitar, piano, other or a ready harmonic (all but voice and drums). Without parts it listens to the recording alone.
MODELS is where models.py put its files. One file in, one JSON out, the same every time. See README.md for what the JSON says.
"""
import argparse
import glob
import json
import os
import subprocess
import sys
import time
import traceback

import numpy as np

import decide as D
import ears as H
import reader as Re
import second
import sureness as S
import tidy as T
from pulse import pulse

SOUND = ('.m4a', '.flac', '.wav', '.mp3', '.ogg', '.opus', '.webm', '.mp4')
PARTS = ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')
NEAR = (-2, -1, 1, 2)
LEAST = 6.0       # a shorter recording is heard with silence after it, s


class Unheard(Exception):
    """Nothing can be heard in this file."""


def find(folder):
    """The recording and its parts in a song's folder."""
    files = [f for d in (folder, f'{folder}/parts') if os.path.isdir(d) for f in sorted(glob.glob(f'{glob.escape(d)}/*')) if f.lower().endswith(SOUND)]
    name = lambda f: os.path.splitext(os.path.basename(f))[0].lower()
    parts = {name(f): f for f in files if name(f) in PARTS}
    rest = [f for f in files if name(f) not in PARTS]
    song = [f for f in rest if name(f) == 'song'] or rest
    if not song:
        raise SystemExit(f'no recording in {folder}')
    return song[0], parts


def sound(path):
    try:
        return H.load(path)
    except (subprocess.CalledProcessError, ValueError, OSError) as e:
        raise Unheard('it can\'t be read as sound') from e


def whole(path, seconds):
    """A part, or None where it can't be read or lacks a tenth of the song and more: then it is as if there were none."""
    try:
        x = sound(path)
    except Unheard:
        return None
    return x if len(x) >= 0.9 * seconds * H.SR and np.abs(x).max() > 1e-5 else None


def hear(audio, parts, ears):
    """Everything the networks and the ears say of a song: what decide.listen reads."""
    y = sound(audio)
    seconds = len(y) / H.SR
    if seconds < 1.0:
        raise Unheard('there is hardly any sound in it')
    y = np.pad(y, (0, max(0, int(LEAST * H.SR) - len(y))))
    fit = lambda x: np.pad(x, (0, max(0, len(y) - len(x))))[:len(y)]
    parts = {k: x for k, x in ((k, whole(p, seconds)) for k, p in parts.items() if k in ('harmonic', 'bass', 'guitar', 'piano', 'other')) if x is not None}
    d = {'seconds': seconds, 'rms': H.librosa.feature.rms(y=y, hop_length=512)[0], 'beat': H.beat_logits(ears.net['beats_small0'], y)}
    sounds = {'w': lambda: y}
    if 'harmonic' in parts:
        sounds['h'] = lambda: fit(parts['harmonic'])
    elif 'bass' in parts and 'other' in parts:
        sounds['h'] = lambda: sum(fit(parts[p]) for p in ('bass', 'guitar', 'piano', 'other') if p in parts)
    tune = None
    for k in reversed(sounds):  # the one without voice and drums first: the tuning comes from it
        x = sounds[k]()
        if tune is None:
            tune = d['tune'] = H.tuning_of(x)
        spec = ears.spectrum(x, tune)
        for m in ('btc', 'two'):
            d[f'{m}_{k}_n'] = ears.mini(spec, m, NEAR)
        wide = ears.wide(x, tune)
        if 'lvc' in ears.net:
            d[f'lvc_{k}_0'] = ears.lvc(wide)
        d[f'chroma_{k}'] = H.chroma_of(wide)
        if 'wide' not in d:
            d['wide'] = H.folded(wide)
        if k == 'w':
            d['bass_w'], _ = H.bass_of(y, tune)
            d['wide_w'] = H.folded(wide)
        del x, spec, wide
    if 'bass' in parts:
        x = fit(parts['bass'])
        d['bass'], d['bassloud'] = H.bass_of(x, tune)
        d['line'] = H.bassline(x, tune)
        d['lows'] = H.lows(x, tune)
    d['ear_c'] = second.hear(d['wide'].astype(np.float16), d['lows'].astype(np.float16) if 'lows' in d else None)
    if pulse(d['beat'], d['seconds']) is None:
        d['beats'] = H.librosa.beat.beat_track(y=y, sr=H.SR, hop_length=512, units='time', tightness=120)[1]
    return {k: v.astype(np.float16) if isinstance(v, np.ndarray) and v.ndim == 2 else v for k, v in d.items()}  # so that what is kept says the same as what was heard


def silent(why, seconds=0.0):
    """What is written of a recording nothing can be told of."""
    return {'version': 2, 'seconds': seconds, 'key': None, 'keyAhead': 0.0, 'centsOff': 0, 'bpm': None, 'beats': [], 'chords': [], 'show': False, 'trust': {'sounds': 0.0, 'sure': 0.0, 'right': 0.0, 'why': [why]}, 'bar': None}


def tell(d, said, P=D.PARAMS):
    """The song as it is written down: one dict, ready for JSON. `said`: what the reader says of `d`."""
    if 'beat' in d and 'pulse' not in d:
        d = {**d, 'pulse': pulse(d['beat'].astype(float), float(d['seconds']))}
    r = D.listen(d, said, P)
    w = D.words(d, said, r, P)
    tonic, minor = r['key'] % 12, r['key'] >= 12
    names = T.names_in(tonic, minor)
    keys = np.sort(r['fit'])[::-1]
    p = d.get('pulse')
    beats, whole_beats = r['edges'], r['whole'][:-1]
    chords, (sure, right) = [], S.of(d, said, r, w)
    for o, q in zip(w, sure):
        name = T.spell(o['chord'], names)
        if chords and chords[-1]['chord'] == name:
            a, b = chords[-1]['end'] - chords[-1]['t'], o['end'] - o['t']
            chords[-1].update(end=round(o['end'], 3), sure=round((chords[-1]['sure'] * a + q * b) / (a + b), 2))
        else:
            chords.append({'t': round(o['t'], 3), 'end': round(o['end'], 3), 'chord': name, 'sure': round(q, 2)})
    out = {
        'version': 2, 'seconds': round(float(d['seconds']), 2),
        'key': T.key_name(tonic, minor), 'keyAhead': round(float(keys[0] - keys[1]), 2),
        'centsOff': round(100 * float(d['tune'])), 'bpm': round(60 / float(np.median(np.diff(whole_beats))) if not p else p['bpm'], 1),
        'beats': [round(float(x), 3) for x in whole_beats],
        'chords': chords,
    }
    out['show'], out['trust'] = S.show(w, sure, right)
    if len(r['keys']) > 1:
        out['keys'] = [{'t': round(float(r['edges'][a]), 3), 'key': T.key_name(k % 12, k >= 12)} for a, _, k in r['keys']]
    whole = p and p['size'] and p['sure'] >= P['trust']
    out['bar'] = {'beats': p['size'], 'sure': p['sure']} if whole else None
    # Bars, and the parts of the song that come back.
    edge = D.bars_of(r['place']) if whole else None
    if edge:
        bars = []
        for a, b in zip(edge[:-1], edge[1:]):
            n = []
            for o in w:
                over = min(o['end'], beats[b]) - max(o['t'], beats[a])
                name = T.spell(o['chord'], names)
                if over > 0.3 and (not n or n[-1] != name) and not (n and name == 'N' and b == edge[-1]):  # what only hangs over from the bar before isn't of this one
                    n.append(name)
            bars.append(n)
        out['bars'] = [{'t': round(float(beats[a]), 3), 'chords': n} for a, n in zip(edge[:-1], bars)]
        parts = T.sections(D.filled(r['path'], r['long'], edge))
        out['sections'] = [{**s, 't': round(float(beats[edge[s['from']]]), 3), 'end': round(float(beats[edge[s['to']]]), 3)} for s in parts]
        out['kinds'] = T.shown(parts, bars)
    c = T.capo([o['chord'] for o in w])
    if c:
        out['capo'] = {'fret': c['capo'], 'easy': c['easy'], 'shapes': {T.spell(k, names): v for k, v in c['shapes'].items()}}
    return out


def write(path, value):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path + '.part', 'w') as f:
        json.dump(value, f, indent=1)
    os.replace(path + '.part', path)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('song', nargs='?', help="a song's folder")
    p.add_argument('out')
    p.add_argument('--audio')
    p.add_argument('--parts')
    p.add_argument('--list', help='many songs: {"name": {"audio": …, "parts": {"bass": …}}}; OUT is then a folder, and what is in it already is left')
    p.add_argument('--models', default=os.environ.get('EAR_MODELS'))
    p.add_argument('--with', dest='more', default='', help='"lvc": the five networks of ISMIR 2019 too (the licence of their weights is an open question)')
    p.add_argument('--without', default='', help='recognisers to leave out (kept for old calls: lvc is left out anyway)')
    p.add_argument('--keep', help='a folder for what was heard (2 MB a minute): a song found there is not heard again, only told again')
    p.add_argument('--threads', type=int, default=2)
    a = p.parse_args()
    if not a.models or not (a.song or a.audio or a.list):
        p.error('a song and --models are needed')
    without = [x for x in a.without.split(',') if x] + ['lvc'] * ('lvc' not in a.more.split(','))
    ears, reader = H.Ears(a.models, a.threads, without), Re.Reader(a.threads)
    if a.list:
        jobs = [(s['audio'], s['parts'], f'{a.out}/{n}.json') for n, s in json.load(open(a.list)).items()]
    else:
        audio, parts = find(a.song) if a.song else (a.audio, {})
        if a.parts:
            parts = {n: f for n in PARTS for f in sorted(glob.glob(f'{glob.escape(a.parts)}/{n}.*')) if f.lower().endswith(SOUND)}
        jobs = [(audio, parts, a.out)]
    for audio, parts, out in jobs:
        if a.list and os.path.exists(out):
            continue
        t0 = time.process_time()
        kept = a.keep and f'{a.keep}/{os.path.basename(out)[:-5]}.npz'
        try:
            if kept and os.path.exists(kept):
                d = {k: v for k, v in np.load(kept).items() if not any(k.startswith(x) for x in without)}
            else:
                d = hear(audio, parts, ears)
                if kept:
                    os.makedirs(a.keep, exist_ok=True)
                    np.savez_compressed(kept + '.part.npz', **d)
                    os.replace(kept + '.part.npz', kept)
            o = tell(d, reader(d))
        except Unheard as e:
            o = silent(str(e))
        except Exception as e:  # one song that goes wrong is no reason not to hear the next
            if not a.list:
                raise
            traceback.print_exc()
            o = silent(f'an error: {type(e).__name__}')
        write(out, o)
        print(f"{os.path.basename(out)}: {o['key']}, {o['bpm']} bpm, {len(o['chords'])} chords, {time.process_time() - t0:.0f} s of processor for {o['seconds']:.0f} s of music", file=sys.stderr, flush=True)
    print('done', file=sys.stderr)


if __name__ == '__main__':
    main()
