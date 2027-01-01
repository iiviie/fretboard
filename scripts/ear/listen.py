"""
A song's chords from its recording, and nothing else: no sheet goes in.

    python scripts/ear/listen.py OUT.json --audio song.m4a --parts PARTS_FOLDER --models MODELS [--raw]

PARTS_FOLDER holds the recording's separated parts, bass.*, guitar.*, piano.* and other.* or a ready harmonic.* (all but voice and drums); without
it the recording is heard alone. MODELS is where models.py put its files. The same file gives the same answer.
--raw: as it was heard, without the tidy-up (mend.py). docs/song-pipeline.md, "Chords by ear", says what it is made of and how good it is.

OUT: {version, seconds, key, keyAhead, centsOff, bpm, beats, bar, chords: [{t, end, chord, sure}], bars, sections, kinds, capo}; src/lib/ear.ts
(earFrom) reads it. Chords are as they sound, no capo taken off; "N" is no chord.
"""
import argparse
import glob
import json
import os
import resource
import sys
import time

import numpy as np

import decide as D
import ears as H
import mend
import tidy as T
from pulse import pulse

PARTS = ('bass', 'guitar', 'piano', 'other', 'harmonic')
NEAR = (-2, -1, 1, 2)
LEAST = 10.0  # a shorter recording is no song, s


def hear(audio, parts, ears):
    """Everything the networks and the ears say of a song: what decide.listen reads. `parts`: {name: file}."""
    y = H.load(audio)
    if len(y) < LEAST * H.SR:
        raise SystemExit(f'the recording is only {len(y) / H.SR:.0f} s long')
    fit = lambda x: np.pad(x, (0, max(0, len(y) - len(x))))[:len(y)]
    d = {'seconds': len(y) / H.SR, 'rms': H.librosa.feature.rms(y=y, hop_length=512)[0], 'beat': H.beat_logits(ears.net['beats_small0'], y)}
    sounds = [('w', lambda: y)]
    if parts.get('harmonic'):
        sounds.insert(0, ('h', lambda: fit(H.load(parts['harmonic']))))
    elif parts.get('bass') and parts.get('other'):
        sounds.insert(0, ('h', lambda: sum(fit(H.load(parts[p])) for p in PARTS[:4] if parts.get(p))))
    for k, sound in sounds:  # the one without voice and drums first: the tuning comes from it
        x = sound()
        if 'tune' not in d:
            d['tune'] = H.tuning_of(x)
        spec = ears.spectrum(x, d['tune'])
        for m in ('btc', 'two'):
            d[f'{m}_{k}_n'] = ears.mini(spec, m, NEAR)
        d[f'chroma_{k}'] = H.chroma_of(ears.wide(x, d['tune']))
        if k == 'w' and not parts.get('bass'):
            d['bass_w'], _ = H.bass_of(y, d['tune'])
        del x, spec
    if parts.get('bass'):
        d['bass'], d['bassloud'] = H.bass_of(fit(H.load(parts['bass'])), d['tune'])
    if pulse(d['beat'], d['seconds']) is None:
        d['beats'] = H.librosa.beat.beat_track(y=y, sr=H.SR, hop_length=512, units='time', tightness=120)[1]
    return {k: v.astype(np.float16) if isinstance(v, np.ndarray) and v.ndim == 2 else v for k, v in d.items()}


def tell(d, P=D.PARAMS, M=mend.SET):
    """The song as it is written down: one dict, ready for JSON. `M`: the rules of the tidy-up, or None for what was heard as it was heard."""
    if 'beat' in d:
        d = {**d, 'pulse': pulse(d['beat'].astype(float), float(d['seconds']))}
    if M:
        r = D.listen(d, {**P, 'agree': 0})
        rounds = mend.rounds_of(r)
        r['path'] = mend.agree(r['path'], r['E'], rounds, M)
        heard = mend.thirds(d, r['path'], r['grid'], M)
        bare = mend.bare_roots(heard, M) if 'chroma_h' in d else set()  # (a voice beside it would hide what the guitars leave out)
        if not bare:
            r['path'] = mend.keys_third(r['path'], heard, r['key'], M)
        r['edges'] = D.refine(r['joined'], r['grid'], r['path'], P['push'])
        w = mend.same_names(D.words(d, r, P), r['E'], rounds, M)
        for o in w:
            if o['class'] < 24 and o['class'] % 12 in bare:
                o['chord'] = (o['chord'][0], '5', o['chord'][0])
    else:
        r = D.listen(d, P)
        w = D.words(d, r, P)
    tonic, minor = r['key'] % 12, r['key'] >= 12
    names = T.names_in(tonic, minor)
    said = np.sort(r['fit'])[::-1]
    p = d.get('pulse')
    beats = r['grid']
    chords = []
    for o in w:
        name = T.spell(o['chord'], names)
        if chords and chords[-1]['chord'] == name:
            a, b = chords[-1]['end'] - chords[-1]['t'], o['end'] - o['t']
            chords[-1].update(end=round(o['end'], 3), sure=round((chords[-1]['sure'] * a + D.sure(o['raw']) * b) / (a + b), 2))
        else:
            chords.append({'t': round(o['t'], 3), 'end': round(o['end'], 3), 'chord': name, 'sure': round(D.sure(o['raw']), 2)})
    out = {
        'version': 1, 'seconds': round(float(d['seconds']), 2),
        'key': T.key_name(tonic, minor), 'keyAhead': round(float(said[0] - said[1]), 2),
        'centsOff': round(100 * float(d['tune'])), 'bpm': round(60 / float(np.median(np.diff(beats))) if not p else p['bpm'], 1),
        'beats': [round(float(x), 3) for x in beats[:-1]],
        'chords': chords,
    }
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
    # The capo is chosen for the chords the song is made of; one that is heard for a moment has no say in it.
    time_of = {}
    for o in w:
        if o['chord']:
            time_of[o['chord']] = time_of.get(o['chord'], 0) + o['end'] - o['t']
    time_of = {k: t for k, t in time_of.items() if t >= 0.02 * sum(time_of.values())}
    c = mend.capo(time_of, M) if M else T.capo(list(time_of))
    if c:
        out['capo'] = {'fret': c['capo'], 'easy': c['easy'], 'shapes': {T.spell(k, names): v for k, v in c['shapes'].items()}}
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('out')
    p.add_argument('--audio', required=True)
    p.add_argument('--parts')
    p.add_argument('--models', required=True)
    p.add_argument('--threads', type=int, default=2)
    p.add_argument('--raw', action='store_true')
    a = p.parse_args()
    parts = {n: f for n in PARTS for f in sorted(glob.glob(f'{glob.escape(a.parts)}/{n}.*'))} if a.parts else {}
    t0 = time.time()
    o = tell(hear(a.audio, parts, H.Ears(a.models, a.threads)), M=None if a.raw else mend.SET)
    with open(a.out + '.part', 'w') as f:
        json.dump(o, f)
    os.replace(a.out + '.part', a.out)
    use = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps({'chords': len(o['chords']), 'seconds': round(time.time() - t0, 1), 'cpu': round(use.ru_utime + use.ru_stime, 1), 'mb': round(use.ru_maxrss / (1 << 20 if sys.platform == 'darwin' else 1 << 10))}))


if __name__ == '__main__':
    main()
