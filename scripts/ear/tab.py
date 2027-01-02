"""
What a song's tab is made from, beside its chords: the rhythm its guitar is struck in where that is plain to hear, and the stretches where what it plays was heard surely enough to
be written down as heard. Numbers only; src/lib/earScore.ts makes the tab of them. Fixed rules, the same file gives the same answer.

    python scripts/ear/tab.py OUT.json --song SONG.json --guitar guitar.flac [--band harmonic.flac] --models MODELS [--maps MAPS.npz --trust TRUST.json --from .9]

SONG.json: {seconds, bpm, beats, per, bars, known, sections, capo}, times in seconds, `per` beats a bar (server/pipeline/tab.ts writes it; where `known` is false nobody
could tell where a bar begins, and the bars are only beats counted in fours). --band: everything but
voice and drums, whose rhythm is taken where there is hardly a guitar.

THE LISTENER IS IN ONE PLACE, hear(): basic-pitch (Apache-2.0), which hears notes but not strings. It is good enough for a rhythm and not for a tab:
even in the four-second passages split out of a band that it is surest of, string and fret have an F1 of .2 to .3 (docs/song-pipeline.md, "The tab").
So with it nothing is shown as heard. A listener that hears strings too takes its place by returning `string` from hear(), with a TRUST.json made for it by
lab/any-tab/trust.py; --maps gives such a listener's answers from a file, as lab/any-tab/hear.py writes them.
"""
import argparse
import json
import os
import resource
import sys
import time

import numpy as np

import notes as N

NAME = 'scripts-ear-tab 3'
OFTEN, CLEAR, PLAIN = .65, .5, 1.0  # a place is struck that is struck in so many of the bars, and the others in so many fewer; less than a strike a bar is no rhythm
HALVES = .5             # eighths, where no rhythm is plain: when so many of the places between the beats are struck; else each beat
LATE = .05              # s: beats may be told this much late or early all through
PICKED = 5              # places of a bar, at least, for a chord to be picked string by string
FAST = 7.5              # strikes a second nobody keeps up through a song
DENSE = 2.5             # strikes a beat, in sixteenths: more is picking or keys, and no strum (none of 12 guitarists' takes has over 2.25)
QUIET = -20.0           # dB under the band: what is left in the guitar's part is no guitar
WINDOW, SHORTEST, BEHIND = 4.0, 2, .03


# ---------------------------------------------------------------- the listener

def hear(y, models, threads=2):
    """Sound (mono, 22050) → {onset, note: [frames at N.FPS, 88 from MIDI 21], string: [frames, 6 from the high e, 24] or None, bar: from when on a start counts}"""
    import onnxruntime as ort
    o = ort.SessionOptions()
    o.intra_op_num_threads, o.inter_op_num_threads = threads, 1
    net = ort.InferenceSession(f'{models}/notes.onnx', o, providers=['CPUExecutionProvider'])
    win, hop = 43844, 256
    lap = 30 * hop
    step = win - lap
    x = np.concatenate([np.zeros(lap // 2, 'float32'), y / (np.abs(y).max() + 1e-9)]).astype('float32')
    names, take = [n.name[-1] for n in net.get_outputs()], net.get_inputs()[0].name
    got = [dict(zip(names, net.run(None, {take: np.pad(x[i:i + win], (0, max(0, i + win - len(x))))[None, :, None]}))) for i in range(0, len(x), step)]
    per = got[0]['1'].shape[1] - 30
    at = (np.arange(len(got))[:, None] * step + (np.arange(per) + 15) * hop - lap // 2).ravel()  # a window gives 142 frames and moves on by 141.27
    idx = np.clip(np.searchsorted(at, np.arange(len(y) // hop + 1) * hop - hop / 2), 0, len(at) - 1)
    out = {k: np.concatenate([g[n][0, 15:-15] for g in got])[idx].astype(float) for k, n in (('note', '1'), ('onset', '2'))}
    # (From .6 on it counts about as many strikes as there are; at its makers' .5 it makes up a third to a half more in a band's guitar.)
    return {**out, 'string': None, 'bar': .6, 'by': 'basic-pitch'}


def maps_of(f):
    """Another listener's answers, kept in a file by lab/any-tab/hear.py"""
    with np.load(f) as z:
        return {**{k: z[f'tab_{k}'].astype(float) for k in ('onset', 'note', 'string')}, 'bar': .4, 'by': 'a listener from elsewhere'}


def loudness(y):
    """How loud it is, a hundred times a second"""
    sums = np.concatenate([[0.], np.cumsum(y.astype(float) ** 2)])
    at = (np.arange(int(len(y) / 220.5)) * 220.5).astype(int)
    lo, hi = np.maximum(at - 1102, 0), np.minimum(at + 1102, len(y))
    return np.sqrt(np.maximum(sums[hi] - sums[lo], 0) / 2205)


# ---------------------------------------------------------------- rhythm

def slots_of(times, beats, grid):
    """Each time as its nearest slot (beat index * grid + place), and how far from it that is in slots."""
    b = np.interp(times, beats, np.arange(len(beats)), left=-1, right=-1)
    x = np.asarray(b) * grid
    return np.round(x).astype(int), np.abs(x - np.round(x))


def whole_bars(bars, beats, per_bar):
    """Where in `beats` each bar begins that has all its beats and no more. A song's first bar is often short, and one in the middle may be: they are no measure of a rhythm,
    and the bars after them begin where they begin."""
    at = [int(np.argmin(np.abs(beats - b))) for b in bars]
    near = np.median(np.diff(beats)) / 2
    told = [abs(beats[i] - b) <= near for i, b in zip(at, bars)]  # (one from before the first beat has no beats to be read on)
    return np.array([i for k, i in enumerate(at) if told[k] and (at[k + 1] - i == per_bar if k + 1 < len(at) else i + per_bar < len(beats))], int)


def struck(strikes, beats, starts, per_bar, grid):
    """[share of bars struck, per place], and how far off the strikes are from the places, in beats: once the beats are moved to where most strikes have them.
    `starts`: the beats the bars begin on (whole_bars); what is struck elsewhere says nothing."""
    at = np.interp(strikes, beats, np.arange(len(beats)))
    at = at[in_bars(np.round(at * grid), starts, per_bar, grid) >= 0]
    off = at * grid - np.round(at * grid)
    most = LATE / float(np.median(np.diff(beats)))
    at = at - np.clip(np.median(off) / grid, -most, most)
    k = np.round(at * grid)
    hit = np.zeros((len(starts), per_bar * grid))
    bar = in_bars(k, starts, per_bar, grid)
    hit[bar[bar >= 0], (k[bar >= 0] - starts[bar[bar >= 0]] * grid).astype(int)] = 1
    return hit.mean(0), float(np.abs(at * grid - k).mean() / grid)


def in_bars(k, starts, per_bar, grid):
    """The bar each of these places is in, -1 for none"""
    bar = np.searchsorted(starts * grid, k, 'right') - 1
    return np.where((bar >= 0) & (k < (starts[np.maximum(bar, 0)] + per_bar) * grid), bar, -1)


def pattern(strikes, beats, bars, per_bar, grids=(2, 4, 3)):
    """
    strikes, beats, bars: seconds, a bar being where it begins. → (grid, [places struck]) or None when there is hardly a strike.
    A rhythm is written down only where it is plain: the same places struck in most bars and the others in few. Elsewhere what was heard is no nearer to the
    record than plain eighths, and harder to play (docs/song-pipeline.md, "The tab"): then eighths, or each beat where little is struck between them.
    """
    beats, s = np.asarray(beats, float), np.asarray(strikes, float)
    starts = whole_bars(bars, beats, per_bar) if len(beats) > per_bar else []
    if not len(starts) or not len(s):
        return None
    inside = in_bars(np.round(np.interp(s, beats, np.arange(len(beats))) * 2), starts, per_bar, 2) >= 0
    if inside.sum() < PLAIN * len(starts):
        return None
    # (A finer grid is nearer to anything: it has to be so by more than that.)
    share, _, g = min(((*struck(s, beats, starts, per_bar, g), g) for g in grids), key=lambda x: x[1] + {2: 0, 4: .012, 3: .03}[x[2]])
    on = share >= OFTEN
    a_beat, second = on.sum() / per_bar, 1 / float(np.median(np.diff(beats)))
    if on.sum() > 1 and not on.all() and share[on].mean() - share[~on].mean() >= CLEAR and a_beat <= DENSE and a_beat * second <= FAST:
        return g, [int(i) for i in np.flatnonzero(on)]
    eighths = 2 * second <= FAST and struck(s, beats, starts, per_bar, 2)[0][1::2].mean() >= HALVES
    return 2, list(range(0, per_bar * 2, 1 if eighths else 2))


def rhythms(notes, song, strings):
    """The rhythm of the song, one for all of it (from part to part it changed for no gain). `strings`: they were heard, so picking can be told from strumming."""
    groups = N.chords(notes)
    per = song['per'] if song.get('known', True) else 1  # a place in a bar that may begin anywhere is no place: then one beat's rhythm, on every beat
    a, b = song['bars'][0], ends_of(song)[-1]
    g = [x for x in groups if a - .05 <= x[0]['t'] < b - .05]
    bt = [t for t in song['beats'] if a - .05 <= t <= b + .05]
    starts = song['bars'] if per == song['per'] else bt[:-1]
    p = pattern([x[0]['t'] for x in g], bt, starts, per)
    if not p:
        return []
    grid, hits = p
    if per < song['per']:
        hits = [b * grid + h for b in range(song['per']) for h in hits]
    r = dict(kind=None, grid=grid, hits=hits, way='strum')
    if strings and per == song['per'] and np.median([len(x) for x in g]) < 2.5:  # the string struck at each place, counted from the lowest one in use
        k, _ = slots_of(np.array([x[0]['t'] for x in g]).clip(bt[0]), bt, grid)
        begin = whole_bars(starts, np.array(bt), per)
        place = [s - begin[b] * grid if b >= 0 else -1 for s, b in zip(k, in_bars(k, begin, per, grid))]
        at = [[min(n['string'] for n in x) for s, x in zip(place, g) if s == i] or [0] for i in hits]
        mid = [int(np.median(v)) for v in at]
        if len(hits) >= PICKED and len(set(mid)) >= 3:  # a melody or a riff is no picking: then the chord is struck where the guitar is
            r |= dict(way='pick', strings=[m - min(mid) for m in mid])
    return [r]


def ends_of(song):
    bars = song['bars']
    return bars[1:] + [min(song['seconds'], bars[-1] + song['per'] * 60 / song['bpm'])]


# ---------------------------------------------------------------- what is heard surely enough

class Passages:
    """Notes off a listener's maps, and what can be known of how well any stretch of them was heard, without knowing what was played"""
    SIGNS = ('starts are sure', 'strings are sure', 'share of unsure strings', 'share of unsure starts', 'half-heard starts a note', 'notes at once',
             'strikes, log', 'some string is clear', 'share of time none is', 'loudness, log', 'length of a note')

    def __init__(self, maps, loud, capo=0):
        self.on, self.string, self.loud = maps['onset'], maps['string'], loud
        self.notes = N.place(N.heard(self.on, maps['note'], maps['bar']), self.string, capo)
        self.peak = (self.on >= np.roll(self.on, 1, 0)) & (self.on >= np.roll(self.on, -1, 0)) & (self.on > .15) & (self.on < .5)
        self.top = np.percentile(loud, 95) + 1e-6

    def part(self, a, b):
        return [n for n in self.notes if a <= n['t'] < b]

    def signs(self, a, b):
        """None where hardly a note is heard"""
        e = self.part(a, b)
        if len(e) < 3:
            return None
        i, j = int(a * N.FPS), int(b * N.FPS)
        sure, conf = np.array([n['sure'] for n in e]), np.array([n['conf'] for n in e])
        clear, g = self.string[i:j].max(-1), N.chords(e)
        return np.array([conf.mean(), sure.mean(), (sure < .5).mean(), (conf < .6).mean(), self.peak[i:j].sum() / len(e), len(e) / len(g), np.log(len(g) * WINDOW / (b - a)),
                         clear.mean(), (clear < .7).mean(), np.log(self.loud[int(a * 100):int(b * 100)].mean() / self.top + .01), np.mean([n['off'] - n['t'] for n in e])])


def chance(k, X):
    """That a passage is good, by a logistic sum of its signs (lab/any-tab/trust.py)"""
    X = np.atleast_2d(X)
    return 1 / (1 + np.exp(-np.c_[(X - np.array(k['mean'])) / np.array(k['spread']), np.ones(len(X))] @ np.array(k['weights'])))


def heard_runs(ears, trust, song, bar):
    """Stretches of whole bars that are each good enough, judged on WINDOW seconds around them: a bar alone has too few notes"""
    bars, ends, ok = song['bars'], ends_of(song), []
    for a, b in zip(bars, ends):
        m = (a + b) / 2
        x = ears.signs(max(0, m - max(WINDOW, b - a) / 2), m + max(WINDOW, b - a) / 2) if len(ears.part(a - .05, b - .05)) >= 2 else None
        ok.append(0. if x is None else float(chance(trust, x)[0]))
    runs, k = [], 0
    while k < len(ok):
        j = k
        while j < len(ok) and ok[j] >= bar:
            j += 1
        if j - k >= SHORTEST:  # a shorter stretch between arranged bars would only flicker
            a, b = bars[k], ends[j - 1]
            runs.append(dict(t=a, end=b, sure=round(float(np.mean(ok[k:j])), 3), notes=[
                [round(max(n['t'], 0), 3), round(n['off'], 3), n['string'], n['fret'], round(n['sure'], 2)] for n in ears.part(a - .05, b - .05)]))
        k = max(j, k + 1)
    return runs


def heard_in(maps, loud, trust, song, bar):
    """(the runs shown as heard, the capo of the tab). Where notes are heard behind the chords' capo there is none on that guitar, whatever makes the chords easy."""
    capo = song['capo']
    ears = Passages(maps, loud)
    shown = [n for r in heard_runs(ears, trust, song, bar) for n in r['notes']]
    if capo and shown:
        behind = lambda v: np.mean(v) > BEHIND
        if behind([N.OPEN[n[2]] + n[3] < N.OPEN[0] + capo or n[3] < capo for n in shown]) and np.mean([m['midi'] < N.OPEN[0] + capo for m in ears.notes]) > BEHIND / 3:
            capo = 0
        else:
            ears = Passages(maps, loud, capo)  # the strings again, with none of them open behind it
    runs = heard_runs(ears, trust, song, bar)
    for r in runs:  # frets from the capo, as the page counts them; a note no string has above it is a wrong one
        r['notes'] = [[t, o, s, f - capo, q] for t, o, s, f, q in r['notes'] if f >= capo]
    return runs, capo


# ----------------------------------------------------------------

def tell(song, maps, source, loud=None, trust=None, bar=.9):
    runs, capo = heard_in(maps, loud, trust, song, bar) if maps['string'] is not None and trust and source == 'guitar' else ([], song['capo'])
    notes = N.place(N.heard(maps['onset'], maps['note'], maps['bar']), maps['string'])
    return {'v': 1, 'by': f'{NAME} ({maps["by"]})', 'capo': capo, 'from': source, 'heard': runs, 'rhythm': rhythms(notes, song, maps['string'] is not None)}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('out')
    p.add_argument('--song', required=True)
    p.add_argument('--guitar', required=True)
    p.add_argument('--band')
    p.add_argument('--models', required=True)
    p.add_argument('--threads', type=int, default=2)
    p.add_argument('--maps')
    p.add_argument('--trust')
    p.add_argument('--from', dest='bar', type=float, default=.9)
    a = p.parse_args()
    from ears import load
    t0 = time.time()
    song = json.load(open(a.song))
    y, source = load(a.guitar), 'guitar'
    if a.band:
        band = load(a.band)
        level = lambda x: 10 * np.log10(float(np.mean(x.astype(float) ** 2)) + 1e-12)
        if level(y) - level(band) < QUIET:
            y, source = band, 'band'
    maps = maps_of(a.maps) if a.maps and source == 'guitar' else hear(y, a.models, a.threads)
    o = tell(song, maps, source, loudness(y), json.load(open(a.trust)) if a.trust else None, a.bar)
    with open(a.out + '.part', 'w') as f:
        json.dump(o, f)
    os.replace(a.out + '.part', a.out)
    use = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps({'from': source, 'heard': sum(sum(r['t'] - .01 <= b < r['end'] - .01 for b in song['bars']) for r in o['heard']), 'bars': len(song['bars']),
                      'seconds': round(time.time() - t0, 1), 'cpu': round(use.ru_utime + use.ru_stime, 1), 'mb': round(use.ru_maxrss / (1 << 20 if sys.platform == 'darwin' else 1 << 10))}))


if __name__ == '__main__':
    main()
