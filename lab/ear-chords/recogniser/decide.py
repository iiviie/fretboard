"""
From what was heard (ears.py) to chords: the ears joined, the bass asked for the root, places of the song that go the same
way made to agree, then one path through it that changes chord only when it pays, on the beat. Plain arithmetic: the same
input gives the same answer.
"""
import numpy as np

import thirds

FPS = 22050 / 2048
MAJ, MIN, SUS, DIM, NONE = 0, 12, 24, 36, 48   # classes: major, minor, sus, diminished on each of twelve roots, and none
QUALS = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7', 'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4']
FAMILY = {'maj': MAJ, 'maj6': MAJ, 'maj7': MAJ, '7': MAJ, 'aug': MAJ, 'min': MIN, 'min6': MIN, 'min7': MIN, 'minmaj7': MIN, 'sus2': SUS, 'sus4': SUS, 'dim': DIM, 'dim7': DIM, 'hdim7': DIM}
TONES = {MAJ: (0, 4, 7), MIN: (0, 3, 7), SUS: (0, 5, 7), DIM: (0, 3, 6)}

# How often a chord of each step sounds in a song in C major / C minor (after de Clercq and Temperley's count of rock songs,
# rounded; what they don't list gets little). Rows: steps above the key's note.
MAJOR_KEY = {MAJ: [32, .3, 2, 2, 1.5, 20, .3, 16, 2, 1.5, 7, .5], MIN: [1, .3, 5, .3, 4, 2, .3, 1.5, .2, 10, .2, .7]}
MINOR_KEY = {MAJ: [2, .5, .5, 9, .3, 3, .3, 6, 13, .3, 14, .3], MIN: [32, .3, .7, .3, .3, 11, .2, 6, .3, .3, .7, .2]}


def lse(x, axis):
    m = x.max(axis, keepdims=True)
    return (m + np.log(np.exp(x - m).sum(axis, keepdims=True))).squeeze(axis)


def classes_of_170(p):
    out = np.full((len(p), 49), -20.0)
    x = p[:, :168].reshape(len(p), 12, 14)
    for f in (MAJ, MIN, SUS, DIM):
        out[:, f:f + 12] = lse(x[:, :, [i for i, q in enumerate(QUALS) if FAMILY[q] == f]], 2)
    out[:, NONE] = lse(p[:, 168:], 1)
    return norm(out)


def classes_of_lvc(p):
    out = np.full((len(p), 49), -20.0)
    t = p[:, 1:73].reshape(len(p), 6, 12)  # major minor sus4 sus2 dim aug
    out[:, MAJ:MAJ + 12] = lse(t[:, [0, 5]], 1)
    out[:, MIN:MIN + 12] = t[:, 1]
    out[:, SUS:SUS + 12] = lse(t[:, [2, 3]], 1)
    out[:, DIM:DIM + 12] = t[:, 4]
    out[:, NONE] = p[:, 0]
    return norm(out)


def norm(x):
    return x - lse(x, 1)[:, None]


def templates():
    T = np.zeros((49, 12))
    for f, tones in TONES.items():
        for r in range(12):
            for i, w in zip(tones, (1.5, 1.0, 1.0)):
                T[f + r, (r + i) % 12] = w
    return T / (np.linalg.norm(T, axis=1, keepdims=True) + 1e-9)


T49 = templates()


def classes_of_chroma(c, weight=12.0):
    x = c / (np.linalg.norm(c, axis=1, keepdims=True) + 1e-9)
    s = weight * (x @ T49.T)
    s[:, SUS:DIM + 12] -= 1.0
    s[:, NONE] = 0.3 * weight
    return norm(s)


def classes_of_bass(b, loud=None):
    """How well the bass's notes suit each chord: its root most, then the fifth and third."""
    p = b / (b.sum(1, keepdims=True) + 1e-6)
    out = np.zeros((len(b), 49))
    for f, (_, third, fifth) in TONES.items():
        for r in range(12):
            out[:, f + r] = np.log(0.70 * p[:, r] + 0.18 * p[:, (r + fifth) % 12] + 0.12 * p[:, (r + third) % 12] + 0.02)
    out[:, NONE] = out[:, :48].mean(1)
    if loud is not None:  # a bass that rests says nothing
        w = np.clip(loud / (0.25 * np.percentile(loud, 90) + 1e-9), 0, 1)[:, None]
        out = w * out + (1 - w) * out.mean(1, keepdims=True)
    return norm(out)


def classes_of_line(line, frames):
    """The bass's own line (ears.bassline, 46 ms) as `classes_of_bass` reads it: sharper in time than the bass part's spectrum."""
    note, plain = line[:, 0].astype(int), np.clip(line[:, 1].astype(float) / 0.4, 0, 1)
    one = np.zeros((len(note), 12))
    on = note > 0
    one[np.where(on)[0], note[on] % 12] = plain[on]
    n = min(frames, (len(one) + 1) // 2)
    one = np.pad(one, ((0, 2 * n - min(len(one), 2 * n)), (0, 0)))[:2 * n].reshape(n, 2, 12).mean(1)
    one = np.pad(one, ((0, frames - n), (0, 0)))
    said = one.sum(1)
    out = np.zeros((frames, 49))
    for f, (_, third, fifth) in TONES.items():
        for r in range(12):
            out[:, f + r] = np.log(0.70 * one[:, r] + 0.18 * one[:, (r + fifth) % 12] + 0.12 * one[:, (r + third) % 12] + 0.05)
    out[:, NONE] = out[:, :48].mean(1)
    return norm(said[:, None] * out + (1 - said[:, None]) * out.mean(1, keepdims=True))


def fitted(x, n):
    return x[:n] if len(x) >= n else np.pad(x, ((0, n - len(x)), (0, 0)), mode='edge')


def classes_of_ear(x):
    """What second.py hears: [frames, 60], major, minor, dim, aug, sus on each root."""
    out = np.full((len(x), 49), -20.0)
    x = x.reshape(len(x), 5, 12)
    out[:, MAJ:MAJ + 12] = np.logaddexp(x[:, 0], x[:, 3])
    out[:, MIN:MIN + 12] = x[:, 1]
    out[:, SUS:SUS + 12] = x[:, 4]
    out[:, DIM:DIM + 12] = x[:, 2]
    out[:, NONE] = out[:, :48].mean(1)
    return norm(out)


def join(d, w):
    """The ears' answers, frame by frame, weighed and added. `w`: {name of an ear: weight}; ears a song lacks are left out."""
    total, sum_ = None, 0.0
    frames = next(len(v) for k, v in d.items() if k.split('_')[0] in ('btc', 'two', 'lvc', 'chroma'))
    for name, x in w.items():
        if not x:
            continue
        kind = name.split('_')[0]
        key = name if name in d else name.replace('_h', '_w') if '_h' in name else None
        if kind == 'line':
            if 'line' not in d:
                continue
            e = classes_of_line(d['line'], frames)
        elif kind == 'bass':
            e = classes_of_bass(d['bass'].astype(float), d['bassloud']) if 'bass' in d else 0.5 * classes_of_bass(d['bass_w'].astype(float))
        elif key is None or key not in d:
            continue
        elif kind == 'lvc':
            e = classes_of_lvc(d[key].astype(float))
        elif kind == 'chroma':
            e = classes_of_chroma(d[key].astype(float))
        else:
            e = classes_of_170(d[key].astype(float))
        total = x * e if total is None else total + x * fitted(e, len(total))
        sum_ += x if kind not in ('bass', 'chroma', 'line') else 0
    return total / max(sum_, 1e-9)


BETWEEN = -0.75  # the place of what lies between two beats


def grid(beats, seconds, first=(), size=None, parts=1):
    """
    The beats, on to both ends of the recording, as edges; and for each beat its place in the bar: 1 the first, 0.5 the middle of four, 0 another.
    `parts` 2: every beat cut in two.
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
    if parts == 2:
        e = np.append(np.stack([e[:-1], (e[:-1] + e[1:]) / 2], 1).ravel(), e[-1])
        place = np.append(np.stack([place[:-1], np.full(len(place) - 1, BETWEEN)], 1).ravel(), place[-1])
        step /= 2
    keep = (e > 0.4 * step) & (e < seconds - 0.4 * step)
    return np.concatenate([[0.0], e[keep], [seconds]]), np.concatenate([[1.0], place[keep]])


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
    K = np.full((24, 49), 0.0)
    for minor, table in ((0, MAJOR_KEY), (1, MINOR_KEY)):
        for t in range(12):
            row = np.full(49, 0.15)
            for f, v in table.items():
                for s, x in enumerate(v):
                    row[f + (t + s) % 12] = x
            row[SUS:SUS + 12] = 0.15 * row[MAJ:MAJ + 12] + 0.05
            row[DIM:DIM + 12] = 0.15
            row[DIM + (t + (2 if minor else 11)) % 12] = 1.0
            row[NONE] = 3.0
            K[12 * minor + t] = np.log(row / row.sum())
    return K


KEYS = key_table()
ROOTS = np.logaddexp(KEYS[:, :12], KEYS[:, 12:24])  # ... of a root, whichever its third


def moves(line, edges):
    """
    (beats × 49) 0 to 1: how plainly the bass moves on to each chord's root at the beginning of a beat: it plays that note for most of the
    beat and hardly in the beat before.
    """
    out = np.zeros((len(edges) - 1, 49))
    if line is None:
        return out
    note, plain = line[:, 0].astype(int), np.clip(line[:, 1].astype(float) / 0.35, 0, 1)
    one = np.zeros((len(note), 12))
    on = note > 0
    one[np.where(on)[0], note[on] % 12] = plain[on]
    c = np.concatenate([np.zeros((1, 12)), np.cumsum(one, 0)])
    at = np.clip(np.round(edges * 2 * FPS).astype(int), 0, len(one))
    share = np.diff(c[at], axis=0) / np.maximum(np.diff(at), 1)[:, None]
    new = np.clip((share[1:] - share[:-1] - 0.2) / 0.5, 0, 1)
    for f in (MAJ, MIN, SUS, DIM):
        out[1:, f:f + 12] = new
    return out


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


def find_key(E, edges, loud, first=0.35):
    """How well each of the 24 keys goes with what was heard: every beat's likely chords against the key's usual ones; beginnings and ends count more."""
    p = np.exp(E - E.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    long = np.diff(edges) * loud
    long = long / (long.sum() + 1e-9)
    mix = (long[:, None] * p).sum(0)
    said = 1 - mix[NONE]
    fit = (mix[:48] / max(said, 1e-6)) @ KEYS[:, :48].T
    # The chord it starts and ends on is often the key's.
    heard = np.where(p[:, NONE] < 0.5)[0]
    if len(heard):
        for part, w in ((heard[:4], 0.5), (heard[-4:], 1.0)):
            q = p[part].mean(0)
            for t in range(12):
                fit[t] += first * w * q[MAJ + t]
                fit[12 + t] += first * w * q[MIN + t]
    return fit


def keys_through(r, change=30.0, least=32):
    """
    The song's keys one after the other: [(from beat, key)], mostly one. Another key has to go better with the chords by more than `change` over the time it
    holds, at least `least` beats, and must have other notes: from a key to its relative is no change here. The chords' roots alone say half of it: through an
    amplifier a power chord can sound a major third that no key of the song has.
    """
    p = np.exp(r['E'] - r['E'].max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    L = (0.5 * p[:, :24] @ KEYS[:, :24].T + 0.5 * (p[:, :12] + p[:, 12:24]) @ ROOTS.T + p[:, 24:48] @ KEYS[:, 24:48].T) * (r['long'] * (r['loud'] > 0.1 * np.median(r['loud'])))[:, None]
    notes = np.array([(k + 3) % 12 if k >= 12 else k for k in range(24)])
    way, _ = path(L, np.zeros(24), np.full(len(L), change), np.ones(len(L)))
    runs = [[int(a), int(b), int(notes[k])] for a, b, k in stretches(way)]
    joined = []
    for a, b, k in runs:
        if joined and joined[-1][2] == k:
            joined[-1][1] = b
        else:
            joined.append([a, b, k])
    # A short one goes to the longer of its neighbours.
    while len(joined) > 1:
        i = min(range(len(joined)), key=lambda x: joined[x][1] - joined[x][0])
        if (joined[i][1] - joined[i][0]) * np.median(r['long']) >= least:
            break
        near = [j for j in (i - 1, i + 1) if 0 <= j < len(joined)]
        j = max(near, key=lambda x: joined[x][1] - joined[x][0])
        joined[j][:2] = [min(joined[i][0], joined[j][0]), max(joined[i][1], joined[j][1])]
        del joined[i]
        for x in range(len(joined) - 1, 0, -1):
            if joined[x][2] == joined[x - 1][2]:
                joined[x - 1][1] = joined[x][1]
                del joined[x]
    out = []
    for a, b, k in joined:
        of = np.where(notes == k)[0]
        out.append((a, b, int(of[np.argmax(L[a:b, of].sum(0))])))
    return out


# ---------------------------------------------------------------- names: what is added to a triad, and the bass

def details(d, voices=('btc_h_n', 'btc_w_n', 'two_h_n', 'two_w_n'), lvc=('lvc_h_0', 'lvc_w_0')):
    """Frame by frame: the 168 chords of ChordMini, and the ISMIR network's 7ths, 9ths and bass, each the mean of what was heard."""
    get = lambda names: [d[k].astype(float) for k in names if k in d]
    a, b = get(voices), get(lvc)
    return np.mean(a, 0), np.mean(b, 0) if b else None


def name_one(root, family, q, x, bass, marks):
    """
    The words for one stretch: (quality, bass). `q`: its 168 log-likelihoods, `x`: its hundred of the ISMIR network or None, `bass`: its
    bass notes (adding up to 1) or None. Something is added to the plain name only when every maker's networks go for it.
    """
    s = np.exp(q - q.max()).reshape(12, 14)[root]
    of = dict(zip(QUALS, s))
    if x is not None:
        seventh = np.exp(x[86:90] - np.logaddexp.reduce(x[86:90]))  # none, major 7th, minor 7th, dim 7th
        ninth = np.exp(x[90:94] - np.logaddexp.reduce(x[90:94]))
    both = lambda a, b: np.sqrt(a * b) if x is not None else a
    quality = {MAJ: '', MIN: 'm', SUS: 'sus4', DIM: 'dim'}[family]
    if family == MAJ:
        whole = of['maj'] + of['7'] + of['maj7'] + of['maj6'] + 1e-12
        minor7, major7 = both(of['7'] / whole, x is not None and seventh[2]), both(of['maj7'] / whole, x is not None and seventh[1])
        if minor7 > marks['7'] and minor7 > major7:
            quality = '7'
        elif major7 > marks['maj7']:
            quality = 'maj7'
        elif x is not None and ninth[1] > marks['add9'] and seventh[0] > 0.6:
            quality = 'add9'
    elif family == MIN:
        whole = of['min'] + of['min7'] + of['minmaj7'] + of['min6'] + 1e-12
        if both(of['min7'] / whole, x is not None and seventh[2]) > marks['m7']:
            quality = 'm7'
    elif family == SUS:
        t = x[1:73].reshape(6, 12)[:, root] if x is not None else np.zeros(6)
        two = both(of['sus2'] / (of['sus2'] + of['sus4'] + 1e-12), np.exp(t[3] - np.logaddexp(t[2], t[3])))
        quality = 'sus2' if two > 0.5 else 'sus4'
    elif family == DIM:
        whole = of['dim'] + of['dim7'] + of['hdim7'] + 1e-12
        half, full = both(of['hdim7'] / whole, x is not None and seventh[2]), both(of['dim7'] / whole, x is not None and seventh[3])
        quality = 'm7b5' if half > marks['m7b5'] else 'dim7' if full > marks['m7b5'] else 'dim'
    low = root
    said = np.exp(x[73:86] - np.logaddexp.reduce(x[73:86]))[1:] if x is not None else bass
    if family in (MAJ, MIN) and said is not None:
        mark = marks['slash' if bass is not None else 'slash alone']  # a guitar's lowest note is not always meant as a bass
        for i in TONES[family][1:]:
            n = (root + i) % 12
            stem = bass[n] if bass is not None else said[n]
            if np.sqrt(said[n] * stem) > mark and stem > 1.5 * (bass[root] if bass is not None else said[root]):
                low = n
    return quality, low


SURE = (0.22, 0.85)
MARKS = {'7': 0.5, 'maj7': 0.5, 'm7': 0.5, 'add9': 0.7, 'm7b5': 0.6, 'slash': 0.3, 'slash alone': 0.5}
WEIGHTS = {'btc_h_n': 1.0, 'btc_w_n': 1.0, 'two_h_n': 1.0, 'two_w_n': 1.0, 'lvc_h_0': 2.0, 'lvc_w_0': 2.0, 'chroma_h': 1.0, 'bass': 1.0, 'line': 1.0}
PARAMS = {'weights': WEIGHTS, 'none': 2.0, 'cost': 1.2, 'bar': 0.4, 'trust': 0.5, 'share': 0.6, 'key': 1.5, 'lean': 0.2, 'fit': 3.0, 'span': 8, 'sharp': 12.0, 'keep': 0.62, 'own': 2.0, 'push': 0.8, 'agree': 2.0, 'follow': 0.8, 'thirds': 2, 'slow': 0.45, 'marks': MARKS}


def gains(joined, edges, p):
    """For each change of chord: (beat it falls on, how much better it goes half a beat before, half a beat after), in what a beat's hearing is worth."""
    c = np.concatenate([np.zeros((1, joined.shape[1])), np.cumsum(joined, 0)])
    at = lambda t: int(np.clip(round(t * FPS + 0.5), 0, len(joined)))
    beat = np.median(np.diff(edges)) * FPS
    out = []
    for i in np.where(p[1:] != p[:-1])[0] + 1:
        a, b = p[i - 1], p[i]
        if NONE in (a, b):
            continue
        t0, t1, t2 = at((edges[i - 1] + edges[i]) / 2), at(edges[i]), at((edges[i] + edges[i + 1]) / 2)
        out.append((int(i), float(((c[t1, b] - c[t0, b]) - (c[t1, a] - c[t0, a])) / beat), float(((c[t2, a] - c[t1, a]) - (c[t2, b] - c[t1, b])) / beat)))
    return out


def off_beat(joined, edges, p, share=0.6, least=0.15):
    """−1, 0 or 1: whether the song's chords change on the half beat before or after the beats it was given. Then the beats were counted off the beat."""
    g = gains(joined, edges, p)
    if len(g) < 8:
        return 0
    early, late = np.mean([x[1] > least for x in g]), np.mean([x[2] > least for x in g])
    return -1 if early >= share and early > late else 1 if late >= share else 0


def refine(joined, edges, p, cost):
    """
    A change that comes half a beat before or after the beat is put there, when what is heard says so by more than `cost`: players push a
    chord ahead of the bar.
    """
    old, edges, last = edges, edges.copy(), -1.0
    beat = float(np.median(np.diff(old)))
    for i, early, late in gains(joined, edges, p):
        ways = [(0.0, old[i]), (early - cost, (old[i - 1] + old[i]) / 2), (late - cost, (old[i] + old[i + 1]) / 2)]
        ways = [w for w in ways if w[1] > last + 0.8 * beat] or ways[:1]  # and no chord is left shorter than about a beat
        edges[i] = last = max(ways, key=lambda w: w[0])[1]
    return edges


def listen(d, P=PARAMS):
    """Beats × classes, joined and made to agree; the key; the path. → a dict other steps read."""
    seconds = float(d['seconds'])
    pulse = d.get('pulse')
    beats, first, size = (pulse['beats'], pulse['first'] if pulse['sure'] >= P['trust'] else (), pulse['size']) if pulse else (np.asarray(d['beats'], float), (), None)
    joined = join(d, P['weights'])
    parts = 2 if len(beats) > 8 and np.median(np.diff(beats)) > P['slow'] else 1  # where the beat is slow a chord may last half of one
    r = once(d, P, joined, beats, first, size, seconds, parts)
    side = off_beat(joined, r['edges'], r['path'], P['share']) if P['share'] <= 1 and len(beats) > 8 and parts == 1 else 0
    if side:
        step = np.diff(beats)
        beats = beats + side * np.append(step, step[-1]) / 2
        r = once(d, P, joined, beats, first, size, seconds, parts)
    r['side'], r['parts'] = side, parts
    r['grid'] = r['edges']
    if P['agree'] > 0:
        r['path'] = agree(r, size and size * parts, P['agree'])
    keys = keys_through(r)
    if len(keys) > 1:
        r['key'] = max(keys, key=lambda k: r['long'][k[0]:k[1]].sum())[2]
    r['keys'] = keys if len(keys) > 1 else [(0, len(r['E']), r['key'])]
    r['local'] = np.concatenate([np.full(b - a, k) for a, b, k in r['keys']])
    if P['push'] < 9:
        r['edges'] = refine(joined, r['edges'], r['path'], P['push'] * parts)
    return r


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
            k = None if c >= 48 else (int(c) % 12, int(c) // 12)
            f[k] = f.get(k, 0) + float(w)
        out.append(f)
    return out


def agree(r, size, most):
    """
    A part that comes three times or more goes the same way each time: where one round has another chord on a beat than most rounds do, it
    takes theirs, unless its own is heard better by more than `most`.
    """
    import tidy
    p, edge = r['path'].copy(), bars_of(r['place'])
    if edge is None:
        return p
    rounds = {}
    for s in tidy.sections(filled(p, r['long'], edge)):
        for t in range(s['times']):
            a = s['bar'] + t * s['size']
            rounds.setdefault((s['kind'], s['size']), []).append([edge[a + k] for k in range(s['size'] + 1)])
    for (_, n), of in rounds.items():
        if len(of) < 3:
            continue
        for k in range(n):
            for j in range(size):
                at = [x[k] + j for x in of if x[k] + j < x[k + 1]]
                said = p[at]
                top = int(np.bincount(said).argmax()) if len(at) else 0
                if len(at) < 3 or 2 * (said == top).sum() <= len(at):
                    continue
                for i in at:
                    if p[i] != top and r['E'][i, p[i]] - r['E'][i, top] < most:
                        p[i] = top
    return p


def once(d, P, joined, beats, first, size, seconds, parts=1):
    """Heard through on one set of beats."""
    edges, place = grid(beats, seconds, first, size, parts)
    long = np.diff(edges) / np.median(np.diff(edges)) / parts
    E = per_beat(joined, edges)
    C = per_beat(d['chroma_h' if 'chroma_h' in d else 'chroma_w'].astype(float), edges)
    hop = 512 / 22050
    r = np.asarray(d['rms'], float)
    at = np.clip((edges / hop).astype(int), 0, len(r) - 1)
    loud = np.array([r[a:max(a + 1, b)].mean() for a, b in zip(at[:-1], at[1:])])
    silent = loud < 0.03 * np.percentile(loud, 90)
    if P['own'] > 0:
        S, how = alike(E, C, P['span'] * parts, P['sharp'], P['keep'], P['own'])
        E = S @ E
    else:
        S, how = np.eye(len(E)), np.eye(len(E))
    told = E
    if P['thirds'] > 1 and 'wide' in d and thirds.weights() is not None:
        w = thirds.weights()
        E = thirds.split(w, thirds.every(w, d['wide'], d.get('line'), edges), S, E)
    E[~silent, NONE] -= P['none']  # music sounds: a chord is there, if a poor one
    E[silent] -= 6.0
    E[silent, NONE] += 6.0
    fit = find_key(E, edges, loud)
    cost = (P['cost'] * (1 + P['bar'] * (1 - 2 * place)))[:, None] * (1 - P['follow'] * moves(d.get('line'), edges))
    best = None
    for k in np.argsort(-fit)[:4]:
        enter = P['key'] * (KEYS[k] - KEYS[k].max())
        p, total = path(E, enter, cost, long)
        total += P['fit'] * len(E) ** 0.5 * fit[k]
        if best is None or total > best[0]:
            best = (total, int(k), p)
    # The key once known only leans on the chords: a borrowed chord that is plainly heard stays.
    k = best[1]
    best = (best[0], k, path(E, P['lean'] * (KEYS[k] - KEYS[k].max()), cost, long)[0])
    return {'edges': edges, 'place': place, 'E': E, 'told': told, 'S': S, 'how': how, 'loud': loud, 'key': best[1], 'fit': fit, 'path': best[2], 'long': long}


def sure(raw):
    """How likely a stretch is to be right, 0 to 1, from how clearly it was heard (tune.py `sure` fits these two numbers on open songs)."""
    x = SURE[0] + SURE[1] * np.log((raw + 1e-3) / (1 - raw + 1e-3))
    return float(1 / (1 + np.exp(-x)))


def stretches(p):
    """[(first beat, beat after the last, class)]"""
    cut = np.concatenate([[0], np.where(p[1:] != p[:-1])[0] + 1, [len(p)]])
    return [(int(a), int(b), int(p[a])) for a, b in zip(cut[:-1], cut[1:])]


def words(d, r, P=PARAMS):
    """
    Each stretch with its full name: [{'t', 'end', 'from', 'to' (beats), 'class', 'chord': (root, quality, bass) or None, 'raw' (how clearly the recognisers
    say it), 'third' (how likely none, a minor, a major one), 'guess' (whether its third is only guessed)}]. Which third a chord has, if any, its 7th
    and its bass are thirds.py's to say; without the notes' loudness (a song kept by an older listener) `name_one` goes by the recognisers. All is
    judged on everything the song plays in the same place too (r['S']), so the same bar has the same name each time it comes round.
    """
    q, x = details(d)
    e = r['grid']
    S = r['S']
    q, x = S @ per_beat(q, e), None if x is None else S @ per_beat(x, e)
    b = None
    if 'bass' in d:
        b = d['bass'].astype(float) * np.clip(d['bassloud'] / (0.25 * np.percentile(d['bassloud'], 90) + 1e-9), 0, 1)[:, None]
        b = S @ per_beat(b, e)
    prob = np.exp(r['E'] - r['E'].max(1, keepdims=True))
    prob /= prob.sum(1, keepdims=True)
    out = []
    whole = stretches(r['path'])
    said = {}
    w = thirds.weights() if P.get('thirds') and 'wide' in d else None
    plain = [z for z in whole if z[2] < SUS]
    if w is not None and plain:
        keys = [int(r['local'][i:j][(j - i) // 2]) for i, j, _ in plain]
        said = dict(zip(plain, zip(*thirds.tell(w, thirds.gathered(w, d['wide'], d.get('line'), r['edges'], e, S, r['told'], plain, keys), plain, keys, [r['edges'][j] - r['edges'][i] for i, j, _ in plain]))))
    named = {}
    if w is not None and 'seven' in w:
        real = [(i, j, c if (i, j, c) not in said else c % 12 + (MIN if said[(i, j, c)][1] == 1 else MAJ)) for i, j, c in plain]
        if real:
            h, bass = thirds.higher(d['wide'], d.get('line'), r['edges'], e, S, real, q)
            for z, k, y, (_, _, c) in zip(plain, thirds.seventh(w, h), bass, real):
                named[z] = (('m7' if k == 1 else 'm') if c >= MIN else ('', '7', 'maj7')[k], thirds.lowest(y, c % 12, c >= MIN) if 'line' in d else c % 12)
    for i, j, c in whole:
        third, power, guess = None, False, False
        told = named.get((i, j, c))
        if (i, j, c) in said:
            third, k, guess = said[(i, j, c)]
            power, c = k == 0, c % 12 + (c // 12 * 12 if k == 0 else MIN if k == 1 else MAJ)
        one = {'t': float(r['edges'][i]), 'end': float(r['edges'][j]), 'from': i, 'to': j, 'class': c, 'chord': None, 'raw': float((prob[i:j, c % 12] + prob[i:j, 12 + c % 12] if power else prob[i:j, c]).mean()), 'third': third, 'guess': guess}
        if c < 48:
            root, family = c % 12, c // 12 * 12
            low = None
            if b is not None:
                low = b[i:j].sum(0)
                low = low / (low.sum() + 1e-9) if low.sum() > 0 else None
            one['chord'] = (root, '5', root) if power else (root, *told) if told else (root, *name_one(root, family, q[i:j, :168].mean(0), None if x is None else x[i:j].mean(0), low, P['marks']))
        out.append(one)
    return out
