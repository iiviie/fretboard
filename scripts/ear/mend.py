"""
The musical tidy-up after the hearing: fixed rules, no song's name in them, the same input gives the same answer.
They were read off the eleven songs of the catalogue that were corrected on 2027-01-01 (docs/song-pipeline.md, "The tidy-up"):

  rounds     the rounds of a part have the same chord in the same place, unless one is plainly heard otherwise
  names      and the same name for it: "F#" in one and "F#7" in the next is one of the two
  bare       where a song's chords have no third, they are power chords: none is made up for them
  key's      a third that is hardly heard in the whole song is the key's, not an amplifier's
  capo       the fret that leaves most of the song's time in open shapes, if that is plainly more than without one

Tried and left out, because nothing came of it or it did harm: taking away a chord of one beat between two of the same,
moving every change onto the beat, a bar line that is harder to move.

Everything works on beats: decide.listen's `grid`, `E` (how well each of 49 classes was heard on each beat) and `path`.
"""
import numpy as np

import decide as D
import tidy as T

SET = {
    'rounds': 2,        # a part that comes this often is made to agree
    'own': 2.0,         # a round keeps its own chord where it is heard better than the others' by this much (a log)
    'more': 1.6,        # what a name with a note more weighs against the plain one: what one round hears the others may have missed
    'bare': 0.33,       # a root whose third is softer than this beside root and fifth is played bare
    'faint': 0.22,      # one softer than this, in a song that isn't of power chords, is the key's own
    'power': 0.75,      # the share of the time on such roots that makes a song of power chords
    'several': 3,       # and how many such roots at least
    'worth': 0.2,       # of the time more in open shapes, for a capo
    'high': 0.02,       # and what each fret costs
}


def rounds_of(r):
    """{(kind, bars a round): [[first beat of each bar, and the end], …]}: the parts of the song and where each round of them lies."""
    edge = D.bars_of(r['place'])
    out = {}
    if edge is None:
        return out
    for s in T.sections(D.filled(r['path'], r['long'], edge)):
        for t in range(s['times']):
            a = s['bar'] + t * s['size']
            out.setdefault((s['kind'], s['size']), []).append([edge[a + k] for k in range(s['size'] + 1)])
    return out


def places(rounds, least):
    """Every place of every part that comes `least` times or more: the beats that fall on it, one a round."""
    for of in rounds.values():
        if len(of) < least:
            continue
        for k in range(len(of[0]) - 1):
            for j in range(max(x[k + 1] - x[k] for x in of)):
                at = [x[k] + j for x in of if x[k] + j < x[k + 1]]
                if len(at) >= least:
                    yield at


def agree(path, E, rounds, P):
    """The class of each beat, after its other rounds: together they say what is best there, and a round that plainly differs stays."""
    p = path.copy()
    for at in places(rounds, P['rounds']):
        said = path[at]
        if (said == said[0]).all():
            continue
        # Only what some round has is asked; what all rounds together hear best wins.
        ways = np.unique(said)
        best = ways[int(E[np.ix_(at, ways)].sum(0).argmax())]
        for i in at:
            if p[i] != best and E[i, p[i]] - E[i, best] < P['own']:
                p[i] = best
    return p


def thirds(d, path, edges, P):
    """{root: (how loud its third is beside root and fifth, all through the song; seconds)}"""
    c = np.asarray(d['chroma_h' if 'chroma_h' in d else 'chroma_w'], float)
    x = D.per_beat(c, edges)
    long = np.diff(edges)
    out = {}
    for root in range(12):
        on = (path < 24) & (path % 12 == root)
        if on.any():
            v = np.roll((x[on] * long[on][:, None]).sum(0), -root)
            out[root] = (float(max(v[3], v[4]) / ((v[0] + v[7]) / 2 + 1e-9)), float(long[on].sum()))
    return out


def bare_roots(heard, P):
    """The roots that are played without a third all through the song, where that is most of the song and there are some of them; else none."""
    soft = {r for r, (x, _) in heard.items() if x < P['bare']}
    total = sum(t for _, t in heard.values())
    enough = sum(heard[r][1] >= 0.05 * total for r in soft) >= P['several']
    return soft if enough and sum(heard[r][1] for r in soft) >= P['power'] * total else set()


def keys_third(path, heard, key, P):
    """Where a root's third is hardly heard in the whole song, it is the key's, not one that an amplifier's overtones make."""
    p = path.copy()
    scale = {(key + i) % 12 for i in ((0, 2, 3, 5, 7, 8, 10) if key >= 12 else (0, 2, 4, 5, 7, 9, 11))}
    for root, (x, _) in heard.items():
        minor, major = (root + 3) % 12 in scale, (root + 4) % 12 in scale
        if x < P['faint'] and root in scale and minor != major:
            p[(path < 24) & (path % 12 == root)] = root + (D.MIN if minor else D.MAJ)
    return p


def capo(time_of, P):
    """{chord: seconds} → as tidy.capo, but every chord weighs as long as it sounds. Fret 0 where a capo isn't worth it."""
    total = sum(time_of.values())
    if not total:
        return None
    ways = []
    for at in range(8):
        shapes = {c: T.shape_at(c, at) for c in time_of}
        easy = sum(t for c, t in time_of.items() if T.easy(shapes[c])) / total
        ways.append((easy - P['high'] * at, at, easy, shapes))
    best = max(ways, key=lambda w: (round(w[0], 6), -w[1]))
    if best[2] - ways[0][2] < P['worth']:
        best = ways[0]
    return {'capo': best[1], 'easy': round(best[2], 3), 'shapes': best[3]}


PLAIN = ('', 'm', 'dim')


def same_names(w, E, rounds, P):
    """
    One name for a chord in all rounds of a place: "F#" here and "F#7" there is one of the two, whichever sounds longer in that place
    (a beat counts for as much as it was heard clearly). `w`: decide.words' stretches, changed in place.
    """
    of = np.full(len(E), -1)
    for n, o in enumerate(w):
        of[o['from']:o['to']] = n
    votes = [{} for _ in w]
    for at in places(rounds, P['rounds']):
        said = {}
        for i in at:
            o = w[of[i]]
            if o['chord']:
                said.setdefault(o['class'], {}).setdefault(o['chord'], 0.0)
                said[o['class']][o['chord']] += (0.2 + o['raw']) * (P['more'] if o['chord'][1] not in PLAIN else 1)
        for i in at:
            o = w[of[i]]
            if o['chord']:
                for name, x in said[o['class']].items():
                    votes[of[i]][name] = votes[of[i]].get(name, 0.0) + x
    for o, v in zip(w, votes):
        if v:
            top = max(v.values())
            if v.get(o['chord'], 0) < top - 1e-9:
                o['chord'] = min((n for n, x in v.items() if x >= top - 1e-9), key=str)
    return w
