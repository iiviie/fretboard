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
import sys
import time

import numpy as np

import decide as D
import ears as H
import second
import sureness as S
import tidy as T
from pulse import pulse

SOUND = ('.m4a', '.flac', '.wav', '.mp3', '.ogg', '.opus', '.webm', '.mp4')
PARTS = ('vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic')
NEAR = (-2, -1, 1, 2)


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


def hear(audio, parts, ears):
    """Everything the networks and the ears say of a song: what decide.listen reads."""
    y = H.load(audio)
    fit = lambda x: np.pad(x, (0, max(0, len(y) - len(x))))[:len(y)]
    d = {'seconds': len(y) / H.SR, 'rms': H.librosa.feature.rms(y=y, hop_length=512)[0], 'beat': H.beat_logits(ears.net['beats_small0'], y)}
    sounds = {'w': lambda: y}
    if parts.get('harmonic'):
        sounds['h'] = lambda: fit(H.load(parts['harmonic']))
    elif parts.get('bass') and parts.get('other'):
        sounds['h'] = lambda: sum(fit(H.load(parts[p])) for p in ('bass', 'guitar', 'piano', 'other') if parts.get(p))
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
        del x, spec, wide
    if parts.get('bass'):
        x = fit(H.load(parts['bass']))
        d['bass'], d['bassloud'] = H.bass_of(x, tune)
        d['line'] = H.bassline(x, tune)
    d['ear_c'] = second.hear(d['wide'].astype(np.float16), H.lows(x, tune).astype(np.float16) if parts.get('bass') else None)
    if pulse(d['beat'], d['seconds']) is None:
        d['beats'] = H.librosa.beat.beat_track(y=y, sr=H.SR, hop_length=512, units='time', tightness=120)[1]
    return {k: v.astype(np.float16) if isinstance(v, np.ndarray) and v.ndim == 2 else v for k, v in d.items()}  # so that what is kept says the same as what was heard


def tell(d, P=D.PARAMS):
    """The song as it is written down: one dict, ready for JSON."""
    if 'beat' in d and 'pulse' not in d:
        d = {**d, 'pulse': pulse(d['beat'].astype(float), float(d['seconds']))}
    r = D.listen(d, P)
    w = D.words(d, r, P)
    tonic, minor = r['key'] % 12, r['key'] >= 12
    names = T.names_in(tonic, minor)
    said = np.sort(r['fit'])[::-1]
    p = d.get('pulse')
    beats, whole_beats = r['grid'], r['grid'][:-1][r['place'] != D.BETWEEN]
    chords, sure = [], S.of(d, r, w)
    for o, q in zip(w, sure):
        name = T.spell(o['chord'], names)
        if chords and chords[-1]['chord'] == name:
            a, b = chords[-1]['end'] - chords[-1]['t'], o['end'] - o['t']
            chords[-1].update(end=round(o['end'], 3), sure=round((chords[-1]['sure'] * a + q * b) / (a + b), 2))
        else:
            chords.append({'t': round(o['t'], 3), 'end': round(o['end'], 3), 'chord': name, 'sure': round(q, 2)})
    out = {
        'version': 1, 'seconds': round(float(d['seconds']), 2),
        'key': T.key_name(tonic, minor), 'keyAhead': round(float(said[0] - said[1]), 2),
        'centsOff': round(100 * float(d['tune'])), 'bpm': round(60 / float(np.median(np.diff(whole_beats))) if not p else p['bpm'], 1),
        'beats': [round(float(x), 3) for x in whole_beats],
        'chords': chords,
    }
    out['show'], out['trust'] = S.show(w, sure)
    if len(r['keys']) > 1:
        out['keys'] = [{'t': round(float(r['edges'][a]), 3), 'key': T.key_name(k % 12, k >= 12)} for a, _, k in r['keys']]
    whole = p and p['size'] and p['sure'] >= P['trust']
    out['bar'] = {'beats': p['size'], 'sure': p['sure']} if whole else None
    # Bars, and the parts of the song that come back.
    edge = D.bars_of(r['place']) if whole else None
    if edge:
        said = []
        for a, b in zip(edge[:-1], edge[1:]):
            n = []
            for o in w:
                over = (min(o['end'], beats[b]) - max(o['t'], beats[a])) / (beats[b] - beats[a]) * (b - a)
                name = T.spell(o['chord'], names)
                if over > 0.75 and (not n or n[-1] != name):  # what only hangs over from the bar before isn't of this one
                    n.append(name)
            said.append(n)
        out['bars'] = [{'t': round(float(beats[a]), 3), 'chords': n} for a, n in zip(edge[:-1], said)]
        parts = T.sections(D.filled(r['path'], r['long'], edge))
        out['sections'] = [{**s, 't': round(float(beats[edge[s['from']]]), 3), 'end': round(float(beats[edge[s['to']]]), 3)} for s in parts]
        out['kinds'] = T.shown(parts, said)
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
    ears = H.Ears(a.models, a.threads, without)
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
        if kept and os.path.exists(kept):
            d = {k: v for k, v in np.load(kept).items() if not any(k.startswith(x) for x in without)}
        else:
            d = hear(audio, parts, ears)
            if kept:
                os.makedirs(a.keep, exist_ok=True)
                np.savez_compressed(kept + '.part.npz', **d)
                os.replace(kept + '.part.npz', kept)
        o = tell(d)
        write(out, o)
        print(f"{os.path.basename(out)}: {o['key']}, {o['bpm']} bpm, {len(o['chords'])} chords, {time.process_time() - t0:.0f} s of processor for {o['seconds']:.0f} s of music", file=sys.stderr, flush=True)
    print('done', file=sys.stderr)


if __name__ == '__main__':
    main()
