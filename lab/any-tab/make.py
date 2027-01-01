"""
A song's tab as the container would keep it (EarTab, arrange.ts), from what was heard in its split-out guitar and its chords by ear.

    python make.py HEARD.npz EAR.json TRUST.json OUT.json [BAR]
EAR.json: scripts/ear/listen.py's. TRUST.json: trust.py's. BAR: from which chance on a stretch is shown as heard.
"""
import json
import sys

import numpy as np

import notes as N
import rhythm
from score import WINDOW, read
from trust import Ears, chance

SHORTEST = 2  # bars: a shorter stretch between arranged bars would only flicker
PICKED = 5  # places of a bar, at least, for a chord to be picked string by string
BEHIND = .03  # with more of the notes than this behind it there is no capo on that guitar, whatever makes the chords easy


def heard_runs(ears, model, bars, ends, bar):
    """Stretches of whole bars that are each good enough, judged on WINDOW seconds around them: a bar alone has too few notes"""
    ok = []
    for a, b in zip(bars, ends):
        m = (a + b) / 2
        x = ears.signs(max(0, m - max(WINDOW, b - a) / 2), m + max(WINDOW, b - a) / 2) if len(ears.part(a - .05, b - .05)) >= 2 else None
        ok.append(0. if x is None else float(chance(model, x)[0]))
    runs, k = [], 0
    while k < len(ok):
        j = k
        while j < len(ok) and ok[j] >= bar:
            j += 1
        if j - k >= SHORTEST:
            a, b = bars[k], ends[j - 1]
            runs.append(dict(t=a, end=b, sure=round(float(np.mean(ok[k:j])), 3), notes=[
                [round(max(n['t'], 0), 3), round(n['off'], 3), n['string'], n['fret'], round(n['sure'], 2)] for n in ears.part(a - .05, b - .05)]))
        k = max(j, k + 1)
    return runs


def rhythms(ears, e, bars, ends, per):
    groups, out = N.chords(ears.notes), []
    for kind in sorted({s['kind'] for s in e['sections']}) + [None]:
        best = None
        for a, b in [(s['t'], s['end']) for s in e['sections'] if s['kind'] == kind] if kind else [(bars[0], ends[-1])]:
            g = [x for x in groups if a - .05 <= x[0]['t'] < b - .05]
            bt = [t for t in e['beats'] if a - .05 <= t <= b + .05]
            p = rhythm.pattern([x[0]['t'] for x in g], bt, 0, per) if len(bt) > per else None
            if p and (best is None or p[2] > best[0][2]):  # the round that is played most alike
                best = p, g, bt
        if not best:
            continue
        (grid, share, _), g, bt = best
        hits = [int(i) for i in np.flatnonzero(share >= rhythm.OFTEN)]
        if len(hits) < 2:
            continue
        r = dict(kind=kind, grid=grid, hits=hits, way='strum')
        if np.median([len(x) for x in g]) < 2.5:  # the string struck at each place, counted from the lowest one in use
            k, _ = rhythm.slots_of(np.array([x[0]['t'] for x in g]).clip(bt[0]), bt, grid)
            at = [[min(n['string'] for n in x) for s, x in zip(k, g) if s % (per * grid) == i] or [0] for i in hits]
            mid = [int(np.median(v)) for v in at]
            if len(hits) >= PICKED and len(set(mid)) >= 3:  # a melody or a riff is no picking: then the chord is struck where the guitar is
                r |= dict(way='pick', strings=[m - min(mid) for m in mid])
        out.append(r)
    return out


def main(heard, ear, model, out, bar=.8):
    e = json.load(open(ear))
    capo = (e.get('capo') or {}).get('fret', 0)
    z = read(heard)
    ears = Ears(z)
    if not e.get('bar') or len(e['bars']) < 2:
        return print('its bars are not known: no tab')
    bars, per = [b['t'] for b in e['bars']], e['bar']['beats']
    ends = bars[1:] + [min(ears.seconds, bars[-1] + per * 60 / e['bpm'])]
    model = json.load(open(model))
    shown = [n for run in heard_runs(ears, model, bars, ends, bar) for n in run['notes']]
    if capo and shown:
        if np.mean([N.OPEN[n[2]] + n[3] < N.OPEN[0] + capo or n[3] < capo for n in shown]) > BEHIND and np.mean([m['midi'] < N.OPEN[0] + capo for m in ears.notes]) > BEHIND / 3:
            capo = 0
        else:
            ears = Ears(z, capo)  # the strings again, with none of them open behind it
    runs, r = heard_runs(ears, model, bars, ends, bar), rhythms(ears, e, bars, ends, per)
    for run in runs:  # frets from the capo, as the page counts them; a note no string has above it is a wrong one
        run['notes'] = [[t, o, s, f - capo, q] for t, o, s, f, q in run['notes'] if f >= capo]
    json.dump(dict(v=1, capo=capo, heard=runs, rhythm=r), open(out, 'w'))
    print(f'{len(bars)} bars, {sum(sum(x["t"] - .01 <= b < x["end"] - .01 for b in bars) for x in runs)} heard · capo {capo} ·',
          ' | '.join(f'{x["kind"]}: {x["way"]} {x["hits"]}/{x["grid"]}' for x in r))


if __name__ == '__main__':
    main(*sys.argv[1:5], *map(float, sys.argv[5:6]))
