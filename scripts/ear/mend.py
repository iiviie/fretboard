"""
The musical tidy-up after the hearing: fixed rules, no song's name in them, the same input gives the same answer.
They were read off the eleven songs of the catalogue that were corrected on 2027-01-01 (docs/song-pipeline.md, "The tidy-up"):

  rounds     the rounds of a part have the same chord in the same place, unless one is plainly heard otherwise
  names      and the same name for it: "F#" in one and "F#7" in the next is one of the two
  bare       where a song's chords have no third, they are power chords: none is made up for them
  key's      a third that is hardly heard in the whole song is the key's, not an amplifier's
  flickers   a chord of a beat that was hardly heard, between two that are the same, is none (read off Zeher on 2027-01-02)
  root       a chord too unsure to be shown, on a root that isn't, is that root and its fifth (read off One More Time's empty bars, 2027-01-02)
  faded      beats in a row with hardly anything of their chord are as unsure as they are (Housewife's breaks, where only the voice is left)
  parallel   thirds that are soft and fit no key, over roots and fifths that fit one, are an amplifier's (Smells Like Teen Spirit)
  capo       the fret that leaves most of the song's time in open shapes, if that is plainly more than without one

Tried and left out, because nothing came of it or it did harm: taking away every chord of one beat between two of the same,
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
    'roots': 4,         # a song on this many roots
    'softly': 0.4,      # whose thirds are softer than this all in all
    'off': 0.05,        # whose roots and fifths are of one scale but for this share of the time
    'against': 0.2,     # and whose thirds aren't for this share of it, is played in power chords
    'any': 0.5,         # on every root whose third is softer than this
    'faint': 0.22,      # one softer than this, in a song that isn't of power chords, is the key's own
    'lead': 3.0,        # a chord heard less than this better than the other one on its root (a log) is in doubt
    'plain': 3.5,       # and one heard better by this is plainly itself
    'soft': {D.MAJ: 0.4, D.MIN: 0.2},  # a third softer than this, beside root and fifth, may be nobody's
    'power': 0.75,      # the share of the time on such roots that makes a song of power chords
    'several': 3,       # and how many such roots at least
    'alone': 0.36,      # heard without its parts, a song whose thirds are softer than this all in all is played in power chords
    'told': 5.5,        # unless its major and minor chords are told apart better than this (a log, in the mean)
    'brief': 1.6,       # beats: a chord no longer than this between two that are the same
    'dim': 0.6,         # and less sure than this was not heard, and the one around it goes on
    'shown': 0.5,       # a chord less sure than this is a gap on the page (src/lib/ear.ts, EAR_SURE)
    'root': 0.7,        # unless its root is as sure as this: then that is told, and that its third isn't known
    'heard': 0.5,       # a beat in which a chord's root is less likely than this has little of it
    'long': 3,          # and that many in a row are no longer that chord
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


def soft_all(path, E, heard, P):
    """
    The same, told from the recording alone: a voice and keys beside the guitars have thirds of their own, so no root of it is ever quite bare, and the song is
    judged as one. Where major is told from minor plainly all the same, by the networks, the thirds are there (Nothing Else Matters, picked). Read off the 242 songs to work with (docs/song-pipeline.md, "In the browser"); right more often than not, and not always.
    """
    total = sum(t for _, t in heard.values())
    i = np.nonzero(path < 24)[0]
    c = path[i]
    if not len(i) or (E[i, c] - E[i, np.where(c < 12, c + 12, c - 12)]).mean() >= P['told']:
        return set()
    return {r for r, (x, _) in heard.items() if x < P['any']} if total and sum(x * t for x, t in heard.values()) < P['alone'] * total else set()


def parallel(path, long, heard, P):
    """
    The roots of a song whose thirds fit no key though its roots and fifths do: F, Bb, Ab and Db, all major, are in no scale together; as power
    chords they are (Smells Like Teen Spirit). The thirds are an amplifier's then, where they are soft as well. A minor key's own major fifth chord
    is not counted against it. Else none.
    """
    time_of = np.zeros(24)
    np.add.at(time_of, path[path < 24], long[path < 24])
    total = time_of.sum() + 1e-9
    if sum(t >= 0.05 * total for t in (time_of[:12] + time_of[12:])) < P['roots'] or sum(x * t for x, t in heard.values()) >= P['softly'] * sum(t for _, t in heard.values()):
        return set()
    ways = []
    for k in range(12):
        scale = {(k + i) % 12 for i in (0, 2, 4, 5, 7, 9, 11)}
        off = sum(time_of[c] for c in range(24) if not {c % 12, (c % 12 + 7) % 12} <= scale)
        against = sum(time_of[c] for c in range(24) if (c % 12 + (4 if c < 12 else 3)) % 12 not in scale and c != (k + 4) % 12)
        ways.append((off / total, against / total))
    off, against = min(ways)
    return {root for root, (x, _) in heard.items() if x < P['any']} if off < P['off'] and against >= P['against'] else set()


def bare_key(path, long):
    """
    The key of a song of power chords (0 to 11 major, 12 to 23 minor): the thirds that were heard say nothing of it, so it is the scale most of its roots and
    fifths are of, and of that scale's major and minor the one whose own root sounds longer.
    """
    time_of = np.zeros(12)
    np.add.at(time_of, path[path < 48] % 12, long[path < 48])
    best = None
    for k in range(12):
        scale = [(k + i) % 12 for i in (0, 2, 4, 5, 7, 9, 11)]
        own = max(time_of[k], time_of[(k + 9) % 12])
        fit = sum(time_of[x] for x in scale) + 0.5 * sum(time_of[(x + 5) % 12] for x in scale) + 0.25 * own
        if best is None or fit > best[0] + 1e-9:
            best = fit, k if time_of[k] > time_of[(k + 9) % 12] else 12 + (k + 9) % 12
    return best[1]


def keys_third(path, heard, key, P):
    """Where a root's third is hardly heard in the whole song, it is the key's, not one that an amplifier's overtones make."""
    p = path.copy()
    of = in_key(key)
    for root, (x, _) in heard.items():
        if x < P['faint'] and root in of:
            p[(path < 24) & (path % 12 == root)] = root + of[root]
    return p


def in_key(key):
    """{root: the kind of chord, D.MAJ or D.MIN, whose third is the key's}: the roots of its scale where one third is and the other isn't."""
    scale = {(key + i) % 12 for i in ((0, 2, 3, 5, 7, 8, 10) if key >= 12 else (0, 2, 4, 5, 7, 9, 11))}
    out = {}
    for root in scale:
        minor, major = (root + 3) % 12 in scale, (root + 4) % 12 in scale
        if minor != major:
            out[root] = D.MIN if minor else D.MAJ
    return out


def doubtful(d, r, path, P):
    """
    Chord by chord, a third that goes against the key and was hardly heard: major and minor came out nearly alike there, and the third
    is soft (an amplifier's overtones and a string's own make a soft major third where nobody plays one; they make no minor one).
    Where the song has the same root with the key's third, plainly heard, it is that chord here too. Otherwise nobody can
    tell, and it is a major chord that isn't claimed. → (path, beats whose chord is to be named without its third, beats where
    either third will do: how sure the chord is there is how sure its root is)
    """
    p, bare, either = path.copy(), np.zeros(len(path), bool), np.zeros(len(path), bool)
    of = in_key(r['key'])
    x = r['S'] @ D.per_beat(np.asarray(d['chroma_h' if 'chroma_h' in d else 'chroma_w'], float), r['grid'])
    parts = [(a, b, c % 12, c // 12 * 12, float((r['E'][a:b, c] - r['E'][a:b, c % 12 + D.MIN - c // 12 * 12]).mean())) for a, b, c in D.stretches(path) if c < 24]
    clear = {root for root in of if sum(r['long'][a:b].sum() for a, b, o, kind, lead in parts if o == root and kind == of[root] and lead >= P['plain']) >= 2}
    for a, b, root, kind, lead in parts:
        if of.get(root, kind) == kind or lead >= P['lead']:
            continue
        v = np.roll(x[a:b].mean(0), -root)
        soft = v[3 if kind == D.MIN else 4] / ((v[0] + v[7]) / 2 + 1e-9)
        if soft >= P['soft'][kind]:
            continue
        if root in clear:
            p[a:b] = root + of[root]
            either[a:b] = True
        elif kind == D.MAJ:
            bare[a:b] = either[a:b] = True
    return p, bare, either


def by_root(w, E, either):
    """How clearly the chords of these beats were heard, major and minor together. `w`: decide.words' stretches, changed in place."""
    p = np.exp(E - E.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    for o in w:
        a, b, root = o['from'], o['to'], o['class'] % 12
        if o['class'] < 24 and either[a:b].mean() > 0.5:
            o['raw'] = float((p[a:b, root + D.MAJ] + p[a:b, root + D.MIN]).mean())
    return w


def root_only(w, E, P):
    """
    A chord that wasn't heard well enough to be shown, on a root that was: what it is made of was heard now one way, now another (A, A7 and
    Asus4 by turns over one A in the bass). Its root and fifth are told, as sure as they are, and no third. `w`: decide.words' stretches, changed in place.
    """
    p = np.exp(E - E.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    for o in w:
        if o['class'] >= 48 or D.sure(o['raw']) >= P['shown']:
            continue
        root = o['class'] % 12
        raw = float(p[o['from']:o['to'], root:48:12].sum(1).mean())
        if D.sure(raw) >= P['root']:
            o['chord'], o['raw'] = (o['chord'][0], '5', o['chord'][0]), raw
    return w


def faded(w, r, P):
    """
    Beats in a row in which hardly anything of the chord was heard, not even its root, are cut out of it: in a break, or where the players do
    something else, it only went on because nothing better came. What is cut is told as unsure as it is: mostly a gap on the page. `w`: decide.words' stretches.
    """
    p = np.exp(r['E'] - r['E'].max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    out = []
    for o in w:
        if o['class'] >= 48 or D.sure(o['raw']) < P['shown']:
            out.append(o)
            continue
        a, b = o['from'], o['to']
        there = p[a:b, o['class'] % 12:48:12].sum(1)
        own = there if o['chord'][1] == '5' else p[a:b, o['class']]
        low = there < P['heard']
        for i, j, c in D.stretches(low.astype(int)):
            if c and j - i < P['long']:
                low[i:j] = False
        for i, j, c in D.stretches(low.astype(int)):
            raw = float(there[i:j].mean()) if c else max(o['raw'], float(own[i:j].mean())) if low.any() else o['raw']
            one = {**o, 'from': a + i, 'to': a + j, 'raw': raw}
            one['t'] = o['t'] if i == 0 else float(r['grid'][a + i])
            one['end'] = o['end'] if a + j == b else float(r['grid'][a + j])
            out.append(one)
    return out


def capo(time_of, P, key=None):
    """{chord: seconds} → as tidy.capo, but every chord weighs as long as it sounds. Fret 0 where a capo isn't worth it."""
    total = sum(time_of.values())
    if not total:
        return None
    ways = []
    for at in range(8):
        shapes = {c: T.shape_at(c, at) for c in time_of}
        easy = sum(t for c, t in time_of.items() if c[1] == '5' or T.easy(shapes[c])) / total  # (a power chord is as easy on any fret)
        ways.append((easy - P['high'] * at, at, easy, shapes))
    best = max(ways, key=lambda w: (round(w[0], 6), -w[1]))
    # Worth its while: a good deal more of the song in open shapes, and no more than half of the barre chords left.
    if best[2] - ways[0][2] < P['worth'] or 1 - best[2] > 0.5 * (1 - ways[0][2]):
        best = ways[0]
    if key is not None:  # (spelt as in the key of the shapes: G#, not Ab, beside E and A)
        names = T.names_in((key % 12 - best[1]) % 12, key >= 12)
        best = (*best[:3], {c: T.spell(((c[0] - best[1]) % 12, c[1], (c[2] - best[1]) % 12), names) for c in time_of})
    return {'capo': best[1], 'easy': round(best[2], 3), 'shapes': best[3]}


PLAIN = ('', 'm', 'dim')


def flickers(w, grid, P):
    """A chord of a beat that was hardly heard, between two that are the same, is none: the one around it goes on. `w`: decide.words' stretches."""
    beat, out = float(np.median(np.diff(grid))), []
    for o in w:
        if len(out) > 1 and o['chord'] and out[-2]['chord'] == o['chord'] and out[-1]['end'] - out[-1]['t'] <= P['brief'] * beat and D.sure(out[-1]['raw']) < P['dim']:
            out.pop()
            a = out.pop()
            x, y = a['end'] - a['t'], o['end'] - o['t']
            o = {**a, 'end': o['end'], 'to': o['to'], 'raw': (a['raw'] * x + o['raw'] * y) / (x + y)}
        out.append(o)
    return out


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
