"""
A song's chords from its recording, and nothing else: no sheet goes in.

    python scripts/ear/listen.py OUT.json --audio song.m4a --parts PARTS_FOLDER --models MODELS [--raw]

PARTS_FOLDER holds the recording's separated parts, bass.*, guitar.*, piano.* and other.* or a ready harmonic.* (all but voice and drums); without
it the recording is heard alone. MODELS is where models.py put its files. The same file gives the same answer.
--raw: as it was heard, without the tidy-up (mend.py). docs/song-pipeline.md, "Chords by ear", says what it is made of and how good it is.

OUT: {version, seconds, key, keyAhead, centsOff, bpm, beats, bar, chords: [{t, end, chord, sure}], bars, sections, kinds, capo, noGuitar?}; src/lib/ear.ts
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
ALL = (*PARTS[:4], 'vocals', 'drums')
THERE = 0.01   # a part is heard where it has this share of everything's power
NO_GUITAR, NO_DRUMS = 0.25, 0.05  # a part heard in less of the song than this is as good as not there
FAST = 110     # without drums, a count faster than this is likely twice the song's own
SHOWN = mend.SET['shown']
ODD = 0.1      # where more of the bars than this are longer or shorter than the others, the count isn't known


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


def presence(parts):
    """{part: the share of the song in which it is heard at all}, half a second at a time; None without the six parts. `parts`: {name: file}."""
    if not all(parts.get(p) for p in ALL):
        return None
    loud = {}
    for p in ALL:
        y = H.load(parts[p])
        n = len(y) // (H.SR // 2)
        loud[p] = (y[:n * (H.SR // 2)].reshape(n, -1) ** 2).mean(1)
    n = min(map(len, loud.values()))
    total = sum(v[:n] for v in loud.values())
    on = total > 0.01 * np.percentile(total, 90)
    return {p: round(float((v[:n][on] > THERE * total[on]).mean()), 2) for p, v in loud.items()} if on.any() else None


def half_time(p):
    """The same pulse counted half as fast: every other beat, those that more bars begin on."""
    odd = np.mean([i % 2 for i in p['first']]) > 0.5 if len(p['first']) else 0
    return {**p, 'beats': p['beats'][int(odd)::2], 'bpm': p['bpm'] / 2}


def counted(edge, grid):
    """Whether the bars go on evenly: where many are of another length than the usual one, the count was lost."""
    long = np.diff([grid[e] for e in edge])[1:-1]
    return not len(long) or float((np.abs(long / np.median(long) - 1) > 0.15).mean()) <= ODD


def tell(d, P=D.PARAMS, M=mend.SET):
    """The song as it is written down: one dict, ready for JSON. `M`: the rules of the tidy-up, or None for what was heard as it was heard."""
    if 'beat' in d:
        d = {**d, 'pulse': pulse(d['beat'].astype(float), float(d['seconds']))}
    if M:
        r = D.listen(d, {**P, 'agree': 0})
        rounds = mend.rounds_of(r)
        r['path'] = mend.agree(r['path'], r['E'], rounds, M)
        heard = mend.thirds(d, r['path'], r['grid'], M)
        # (A voice beside it hides what the guitars leave out: without separated parts the song is judged as one.)
        bare = mend.bare_roots(heard, M) or mend.parallel(r['path'], r['long'], heard, M) if 'chroma_h' in d else mend.soft_all(r['path'], r['E'], heard, M)
        open_ = either = np.zeros(len(r['path']), bool)
        if bare:
            r['key'] = mend.bare_key(r['path'], r['long'])
        else:
            r['path'] = mend.keys_third(r['path'], heard, r['key'], M)
            r['path'], open_, either = mend.doubtful(d, r, r['path'], M)
        r['edges'] = D.refine(r['joined'], r['grid'], r['path'], P['push'])
        w = mend.same_names(mend.by_root(D.words(d, r, P), r['E'], either), r['E'], rounds, M)
        for o in w:
            if o['class'] < 24 and (o['class'] % 12 in bare or open_[o['from']:o['to']].mean() > 0.5):
                o['chord'] = (o['chord'][0], '5', o['chord'][0])
        w = mend.faded(mend.root_only(mend.flickers(w, r['grid'], M), r['E'], M), r, M)
    else:
        r = D.listen(d, P)
        w = D.words(d, r, P)
    tonic, minor = r['key'] % 12, r['key'] >= 12
    names = T.names_in(tonic, minor)
    said = np.sort(r['fit'])[::-1]
    p = d.get('pulse')
    beats = r['grid']
    there = d.get('there') or {}
    chords = []
    for o in w:
        name = T.spell(o['chord'], names)
        if chords and chords[-1]['chord'] == name and (chords[-1]['sure'] >= SHOWN) == (D.sure(o['raw']) >= SHOWN):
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
    whole = whole and counted(D.bars_of(r['place']) or [], r['grid'])
    if p and there.get('drums', 1) < NO_DRUMS and p['bpm'] > FAST:
        # Nobody beats the time: what was counted is as likely the half beats, and then the bars are half bars. No bars, and the slower count.
        slow, whole = half_time(p), False
        out.update(bpm=round(slow['bpm'], 1), beats=[round(float(x), 3) for x in slow['beats']])
    out['bar'] = {'beats': p['size'], 'sure': p['sure']} if whole else None
    if there.get('guitar', 1) < NO_GUITAR:
        out['noGuitar'] = True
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
    c = mend.capo(time_of, M, r['key']) if M else T.capo(list(time_of))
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
    parts = {n: f for n in (*PARTS, *ALL[4:]) for f in sorted(glob.glob(f'{glob.escape(a.parts)}/{n}.*'))} if a.parts else {}
    t0 = time.time()
    d = hear(a.audio, parts, H.Ears(a.models, a.threads))
    d['there'] = presence(parts)
    o = tell(d, M=None if a.raw else mend.SET)
    with open(a.out + '.part', 'w') as f:
        json.dump(o, f)
    os.replace(a.out + '.part', a.out)
    use = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps({'chords': len(o['chords']), 'seconds': round(time.time() - t0, 1), 'cpu': round(use.ru_utime + use.ru_stime, 1), 'mb': round(use.ru_maxrss / (1 << 20 if sys.platform == 'darwin' else 1 << 10))}))


if __name__ == '__main__':
    main()
