"""
From what the reader says of every moment (reader.py) to chords: moments gathered on the song's own beats, cut fine; places of the song that go the same
way made to listen to each other; then one path through it that changes chord only where it pays. Plain arithmetic: the same input gives the same answer.
"""
import numpy as np

FPS = 22050 / 2048
BARE, MIN, MAJ, SUS, DIM, SUS2, NONE = 0, 12, 24, 36, 48, 60, 72   # the reader's classes: a kind on each of twelve roots, and no chord
ROW = 73
TONES = {BARE: (0, 7), MIN: (0, 3, 7), MAJ: (0, 4, 7), SUS: (0, 5, 7), DIM: (0, 3, 6), SUS2: (0, 2, 7)}
NAME = {BARE: '5', MIN: 'm', MAJ: '', SUS: 'sus4', DIM: 'dim', SUS2: 'sus2'}

# How often a chord of each step sounds in a song in C major / C minor (after de Clercq and Temperley's count of rock songs,
# rounded; what they don't list gets little). Rows: steps above the key's note.
MAJOR_KEY = {MAJ: [32, .3, 2, 2, 1.5, 20, .3, 16, 2, 1.5, 7, .5], MIN: [1, .3, 5, .3, 4, 2, .3, 1.5, .2, 10, .2, .7]}
MINOR_KEY = {MAJ: [2, .5, .5, 9, .3, 3, .3, 6, 13, .3, 14, .3], MIN: [32, .3, .7, .3, .3, 11, .2, 6, .3, .3, .7, .2]}

# Settings (tried on songs that are not the held-out ones, each told by networks that never met it):
# `slot` about how long the pieces a beat is cut into last, s; `cost` of a change, `bar` how much less on a bar's first beat, `turn` how much less where the reader
# hears one; `own` how much the other places that go alike weigh; `lean` how much the key counts;
# `old` how much the recognisers' own word counts beside the reader's, `root` how much more their word about the root alone; `bare` what a chord without a third has to be
# likelier by; `third`, `best`: a chord told without a third gets the key's one if the reader, in the best `best` of the stretch, hears it no more than `third` below none,
# and if less than `built` of the chords' time is told bare in the song, and less than `near` of it within AROUND seconds of the stretch (more: built on power chords).
PARAMS = {'slot': 0.12, 'cost': 4.0, 'bar': 0.35, 'turn': 0.6, 'own': 0.5, 'span': 8, 'sharp': 12.0, 'keep': 0.62, 'lean': 0.15, 'trust': 0.5, 'half': 0.6, 'old': 0.4, 'root': 0.6, 'bare': 0.0, 'third': -2.5, 'best': 0.15, 'built': 0.5, 'near': 0.5, 'seven': 0.6, 'low': 0.7}


def grid(beats, seconds, first=(), size=None):
    """
    The beats, on to both ends of the recording, as edges; and for each beat its place in the bar: 1 the first, 0.5 the middle of four, 0 another.
    """
    b = np.asarray(beats, float)
    if len(b) < 4:
        b, first = np.arange(0.25, seconds, 0.5), ()
    step = float(np.median(np.diff(b)))
    front = np.arange(b[0] - step, 0, -step)[::-1]
    back = np.arange(b[-1] + step, seconds, step)
    e = np.concatenate([front, b, back])
    place = np.full(len(e), 0.0 if len(first) else 0.5)
    for f in first:
        place[len(front) + f] = 1.0
        if size == 4 and len(front) + f + 2 < len(e):
            place[len(front) + f + 2] = max(0.5, place[len(front) + f + 2])
    keep = (e > 0.4 * step) & (e < seconds - 0.4 * step)
    return np.concatenate([[0.0], e[keep], [seconds]]), np.concatenate([[1.0], place[keep]])


BETWEEN = -0.75  # the place of what lies half-way between two beats; what lies between those is less


def cut(edges, place, slot):
    """Every beat cut into 1, 2, 4 or 8 pieces of about `slot` seconds. → edges, places, how many pieces"""
    want = np.median(np.diff(edges)) / slot
    parts = 1 if want < 1.5 else 2 if want < 3 else 4 if want < 6 else 8
    e = np.append((edges[:-1, None] + np.diff(edges)[:, None] * np.arange(parts) / parts).ravel(), edges[-1])
    p = np.tile(np.where(np.arange(parts) * 2 == parts, BETWEEN, 2 * BETWEEN), (len(place), 1))
    p[:, 0] = place
    return e, p.ravel(), parts


def per_beat(x, edges):
    """Mean of the frames of each beat (a frame counts by how much of it lies there)."""
    c = np.concatenate([np.zeros((1, x.shape[1])), np.cumsum(x, 0)])
    at = np.clip(edges * FPS + 0.5, 0, len(x))
    i = np.minimum(at.astype(int), len(x) - 1)
    whole = c[i] + (at - i)[:, None] * x[i]
    n = np.maximum(np.diff(at), 1e-6)[:, None]
    return np.diff(whole, axis=0) / n


def alike(E, chroma, span=8, sharp=12.0, keep=0.62, own=1.0):
    """
    How much each beat should listen to every other: weights (beats × beats), each row adding up to 1. Two beats go together when the
    stretch around one (`span` beats each way) goes like the stretch around the other.
    """
    p = np.exp(E - E.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    p = np.sqrt(p)
    c = chroma - chroma.mean(1, keepdims=True)
    c /= np.linalg.norm(c, axis=1, keepdims=True) + 1e-9
    S = 0.6 * (p @ p.T) + 0.4 * np.maximum(c @ c.T, 0)
    B = len(S)
    out = np.zeros_like(S)
    hat = np.concatenate([np.arange(1, span + 2), np.arange(span, 0, -1)]) / (span + 1)
    n = np.zeros_like(S)
    for k, h in zip(range(-span, span + 1), hat):
        a, b = max(0, -k), min(B, B - k)
        out[a:b, a:b] += h * S[a + k:b + k, a + k:b + k]
        n[a:b, a:b] += h
    out /= n
    w = np.where(out > keep, np.exp(sharp * (out - 1)), 0)
    np.fill_diagonal(w, 0)
    # However often a stretch comes back, the others together weigh at most as much as `own` says.
    others = w.sum(1, keepdims=True)
    w = w / np.maximum(others, 1e-9) * np.minimum(others, 1.0) * own
    w[np.arange(B), np.arange(B)] = 1.0
    return w / w.sum(1, keepdims=True), out


def key_table():
    """[24 keys, 73]: log of how common each class is there; major keys, then minor ones."""
    K = np.zeros((24, ROW))
    for minor, table in ((0, MAJOR_KEY), (1, MINOR_KEY)):
        for t in range(12):
            row = np.full(ROW, 0.15)
            for f, v in table.items():
                for s, x in enumerate(v):
                    row[f + (t + s) % 12] = x
            row[BARE:BARE + 12] = 0.75 * (row[MAJ:MAJ + 12] + row[MIN:MIN + 12])
            row[SUS:SUS + 12] = row[SUS2:SUS2 + 12] = 0.15 * row[MAJ:MAJ + 12] + 0.05
            row[DIM + (t + (2 if minor else 11)) % 12] = 1.0
            row[NONE] = 3.0
            K[12 * minor + t] = np.log(row / row.sum())
    return K


KEYS = key_table()


def path(E, enter, cost, weight):
    """
    Best way through (beats × classes); a change costs `cost` (one number a beat, or one a beat and class) less what `enter` says for the class
    gone to. `weight`: a beat's say.
    """
    cost = np.broadcast_to(np.asarray(cost).reshape(len(E), -1), E.shape)
    n, k = E.shape
    best = weight[0] * E[0] + enter
    back = np.zeros((n, k), int)
    for i in range(1, n):
        top = int(best.argmax())
        go = best[top] - cost[i] + enter
        stay = best >= go
        back[i] = np.where(stay, np.arange(k), top)
        best = np.where(stay, best, go) + weight[i] * E[i]
    out = [int(best.argmax())]
    for i in range(n - 1, 0, -1):
        out.append(int(back[i, out[-1]]))
    return np.array(out[::-1]), float(best.max())


def likely(E):
    p = np.exp(E - E.max(1, keepdims=True))
    return p / p.sum(1, keepdims=True)


def find_key(p, long, first=0.35):
    """How well each of the 24 keys goes with what was heard: every piece's likely chords against the key's usual ones; beginnings and ends count more."""
    w = long / (long.sum() + 1e-9)
    mix = (w[:, None] * p).sum(0)
    fit = (mix[:NONE] / max(1 - mix[NONE], 1e-6)) @ KEYS[:, :NONE].T
    heard = np.where(p[:, NONE] < 0.5)[0]
    if len(heard):  # the chord it starts and ends on is often the key's
        n = max(1, int(round(2.0 / np.median(long))))
        for part, much in ((heard[:n], 0.5), (heard[-n:], 1.0)):
            q = p[part].mean(0)
            fit[:12] += first * much * (q[MAJ:MAJ + 12] + 0.5 * q[BARE:BARE + 12])
            fit[12:] += first * much * (q[MIN:MIN + 12] + 0.5 * q[BARE:BARE + 12])
    return fit


def keys_through(p, long, change=30.0, least=32):
    """
    The song's keys one after the other: [(from piece, to piece, key)], mostly one. Another key has to go better with the chords by more than `change` over the
    time it holds, at least `least` beats (`long`: each piece's length in beats), and must have other notes: from a key to its relative is no change here.
    """
    L = p[:, :NONE] @ KEYS[:, :NONE].T * long[:, None]
    notes = np.array([(k + 3) % 12 if k >= 12 else k for k in range(24)])
    way, _ = path(L, np.zeros(24), np.full(len(L), change), np.ones(len(L)))
    joined = []
    for a, b, k in stretches(way):
        if joined and joined[-1][2] == notes[k]:
            joined[-1][1] = b
        else:
            joined.append([a, b, int(notes[k])])
    while len(joined) > 1:  # a short one goes to the longer of its neighbours
        size = [long[a:b].sum() for a, b, _ in joined]
        i = int(np.argmin(size))
        if size[i] >= least:
            break
        near = [j for j in (i - 1, i + 1) if 0 <= j < len(joined)]
        j = max(near, key=lambda x: size[x])
        joined[j][:2] = [min(joined[i][0], joined[j][0]), max(joined[i][1], joined[j][1])]
        del joined[i]
        for x in range(len(joined) - 1, 0, -1):
            if joined[x][2] == joined[x - 1][2]:
                joined[x - 1][1] = joined[x][1]
                del joined[x]
    out = []
    for a, b, k in joined:
        of = np.where(notes == k)[0]
        out.append((a, b, int(of[np.argmax(find_key(p[a:b], long[a:b])[of])])))
    return out


VOICES = ('btc_h_n', 'two_h_n', 'btc_w_n', 'two_w_n')
OF_170 = {MIN: (0, 4, 6, 7), MAJ: (1, 3, 5, 8, 9), DIM: (2, 10, 11), SUS2: (12,), SUS: (13,)}  # the recognisers' fourteen kinds: min maj dim aug min6 maj6 min7 minmaj7 maj7 7 dim7 hdim7 sus2 sus4


def with_the_recognisers(d, said, P):
    """
    What the reader says, with the recognisers' own word added, weighed: they learnt from thousands of real records, the reader from fewer songs and mostly made-up
    sound. They always name a third, so of a power chord they only say that it is one of the two.
    """
    say = said['say'].astype(float)
    x = np.mean([d[v].astype(float) for v in VOICES if v in d], 0)
    n = min(len(x), len(say))
    y, x = np.zeros((n, ROW)), x[:n]
    for kind, of in OF_170.items():
        y[:, kind:kind + 12] = np.logaddexp.reduce(x[:, :168].reshape(n, 12, 14)[:, :, list(of)], 2)
    y[:, BARE:BARE + 12] = np.logaddexp(y[:, MIN:MIN + 12], y[:, MAJ:MAJ + 12]) - 0.7
    y[:, NONE] = np.logaddexp.reduce(x[:, 168:], 1)
    say = say[:n] + P['old'] * np.maximum(y - y.max(1, keepdims=True), -8)
    if P['root']:
        r = np.logaddexp.reduce(y[:, :NONE].reshape(n, NONE // 12, 12), 1)
        say += P['root'] * np.concatenate([np.tile(r, NONE // 12), y[:, NONE:]], 1)
    say[:, BARE:BARE + 12] -= P['bare']
    return {**said, 'say': say - np.logaddexp.reduce(say, 1, keepdims=True)}


def once(d, said, P, beats, first, size, seconds):
    """Heard through on one set of beats."""
    whole, place = grid(beats, seconds, first, size)
    edges, places, parts = cut(whole, place, P['slot'])
    long = np.diff(edges)
    E = per_beat(said['say'].astype(float), edges)
    turn = said['turn'].astype(float)
    # The likeliest change within half a piece of its beginning, as odds.
    at, near = np.clip(np.round(edges[:-1] * FPS).astype(int), 0, len(turn) - 1), max(1, int(round(np.median(long) * FPS / 2)))
    turn = np.stack([turn[np.clip(at + j, 0, len(turn) - 1)] for j in range(-near, near + 1)]).max(0)
    turn = np.clip(np.log((turn + 1e-3) / (1 - turn + 1e-3)), -3, 7) + 3
    S = np.eye(len(whole) - 1)
    if P['own'] > 0 and len(S) > 10:
        B = per_beat(said['say'].astype(float), whole)
        S, _ = alike(np.maximum(B - B.max(1, keepdims=True), -12), per_beat(d['chroma_h' if 'chroma_h' in d else 'chroma_w'].astype(float), whole), P['span'], P['sharp'], P['keep'], P['own'])
        E = np.einsum('ab,bmn->amn', S, E.reshape(len(S), parts, ROW)).reshape(-1, ROW)
        turn = (S @ turn.reshape(len(S), parts)).ravel()
    E = E - E.max(1, keepdims=True)
    p = likely(E)
    fit = find_key(p, long)
    key = int(fit.argmax())
    cost = np.maximum(P['cost'] * (1 + P['bar'] * (0.5 - places)) - P['turn'] * turn, 0.3)
    way = path(E, P['lean'] * (KEYS[key] - KEYS[key].max()), cost, long * FPS)[0]
    return {'edges': edges, 'place': places, 'parts': parts, 'whole': whole, 'E': E, 'p': p, 'S': S, 'fit': fit, 'key': key, 'path': way, 'long': long / np.median(np.diff(whole))}


def listen(d, said, P=PARAMS):
    """`d`: what was heard (listen.hear); `said`: what the reader says of it. → a dict the other steps read."""
    raw, said = said, with_the_recognisers(d, said, P)
    seconds = float(d['seconds'])
    pulse = d.get('pulse')
    beats, first, size = (pulse['beats'], pulse['first'] if pulse['sure'] >= P['trust'] else (), pulse['size']) if pulse else (np.asarray(d['beats'], float), (), None)
    r = once(d, said, P, beats, first, size, seconds)
    side = 0
    if pulse and r['parts'] > 1:  # do most changes come half-way between the beats? Then the beats were counted off the beat
        new = np.where(r['path'][1:] != r['path'][:-1])[0] + 1
        if len(new) >= 8 and np.mean(new % r['parts'] == r['parts'] // 2) >= P['half']:
            side = 1
            step = np.diff(beats)
            r = once(d, said, P, beats + np.append(step, step[-1]) / 2, first, size, seconds)
    r['side'] = side
    keys = keys_through(r['p'], r['long'])
    if len(keys) > 1:
        r['key'] = max(keys, key=lambda k: r['long'][k[0]:k[1]].sum())[2]
    r['keys'] = keys if len(keys) > 1 else [(0, len(r['E']), r['key'])]
    if P['third'] is not None:
        r['path'] = with_thirds(raw, r, P)
    return r


AROUND = 10.0  # seconds


def bare_share(told, a, b):
    """Of the time with a chord between a and b, how much has a power chord. `told`: [(from, to, class)]"""
    held = [(min(b, v) - max(a, u), c < MIN) for u, v, c in told if c < NONE and min(b, v) > max(a, u)]
    return sum(t for t, bare in held if bare) / max(sum(t for t, _ in held), 1e-9)


NOTES = {0: {0, 2, 4, 5, 7, 9, 11}, 1: {0, 2, 3, 5, 7, 8, 10}}


def with_thirds(said, r, P):
    """
    A chord told without a third gets the one of the key's notes, where the reader, in the best moments of the stretch, comes near enough to hearing it: a third is often
    played for a part of the chord only. Not where the song or the passage is built on power chords: there a sheet writes E5 too.
    """
    say, way = said['say'].astype(float), r['path'].copy()
    told = [(r['edges'][i], r['edges'][j], c) for i, j, c in stretches(r['path'])]
    if bare_share(told, 0.0, np.inf) >= P['built']:
        return way
    for i, j, c in stretches(r['path']):
        if c >= 12 or bare_share(told, r['edges'][i] - AROUND, r['edges'][j] + AROUND) >= P['near']:
            continue
        key = next((k for a, b, k in r['keys'] if a <= i < b), r['key'])
        own = [q for q, up in ((MIN, 3), (MAJ, 4)) if (c + up - key) % 12 in NOTES[key // 12]]
        a, b = int(round(r['edges'][i] * FPS)), int(round(r['edges'][j] * FPS))
        x = say[a:max(b, a + 1)]
        if len(own) == 1 and len(x):
            near = x[:, own[0] + c] - x[:, c]
            near[np.maximum(x[:, own[0] + c], x[:, c]) < x[:, :NONE].max(1) - 1e-6] = -99  # a moment that is another chord's says nothing here
            near = np.sort(near)[::-1]
            if near[min(len(near) - 1, int(P['best'] * len(near)))] > P['third']:
                way[i:j] = own[0] + c
    return way


def bars_of(place):
    """Where each bar begins and ends, in beats, from the beats' places in the bar."""
    first = [i for i, x in enumerate(place) if x == 1.0 and i]
    if len(first) < 3:
        return None
    return ([0] if first[0] > 1 else []) + first + [len(place)]


def filled(p, long, edge):
    """For each bar {(root, family): share of the bar}, None for no chord: what tidy.sections compares."""
    out = []
    for a, b in zip(edge[:-1], edge[1:]):
        f = {}
        for c, w in zip(p[a:b], long[a:b] / long[a:b].sum()):
            k = None if c >= NONE else (int(c) % 12, int(c) // 12)
            f[k] = f.get(k, 0) + float(w)
        out.append(f)
    return out


def stretches(p):
    """[(first beat, beat after the last, class)]"""
    cut = np.concatenate([[0], np.where(p[1:] != p[:-1])[0] + 1, [len(p)]])
    return [(int(a), int(b), int(p[a])) for a, b in zip(cut[:-1], cut[1:])]


def words(d, said, r, P=PARAMS):
    """
    Each stretch with its full name: [{'t', 'end', 'from', 'to' (pieces), 'class', 'chord': (root, quality, bass) or None}]. Its 7th and its lowest note are the
    reader's word too, on all of the stretch and where the song goes the same way.
    """
    parts = r['parts']
    alike_ = lambda x: np.einsum('ab,bmn->amn', r['S'], per_beat(x, r['edges']).reshape(len(r['S']), parts, -1)).reshape(len(r['E']), -1)
    seven, low = alike_(said['seven'].astype(float).reshape(len(said['seven']), 36)), alike_(said['low'].astype(float))
    out = []
    for i, j, c in stretches(r['path']):
        one = {'t': float(r['edges'][i]), 'end': float(r['edges'][j]), 'from': i, 'to': j, 'class': c, 'chord': None}
        if c < NONE:
            root, kind = c % 12, c // 12 * 12
            w = r['long'][i:j] / r['long'][i:j].sum()
            s = np.exp(w @ seven[i:j, 3 * root:3 * root + 3])
            s /= s.sum()
            q = NAME[kind]
            if kind in (MIN, MAJ) and s[1:].max() > P['seven']:
                q = ('m7' if kind == MIN else '7') if s[1] > s[2] else '' if kind == MIN else 'maj7'
                q = q or 'm'
            elif kind == DIM and s[1] > P['seven']:
                q = 'm7b5'
            b = np.exp(w @ low[i:j])
            b /= b.sum()
            n = int(b.argmax())
            one['chord'] = (root, q, n if kind in (MIN, MAJ) and b[n] > P['low'] and (n - root) % 12 in TONES[kind] else root)
        out.append(one)
    return out
