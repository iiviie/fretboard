"""
Is there a third in this chord, and which? The recognisers always name one: they learnt from songs where nearly every chord has it. A power chord
has none, though its own overtones sound a faint major third: the root's fifth harmonic, and what an amplifier turned up makes of root and
fifth together.

A small network (thirds.npz, taught by teach_thirds.py) is given the root and sees how loud each of the twelve steps above it is, low and high, against
the loudest; whether what lies on the thirds is in tune (an overtone's major third is 14 hundredths of a semitone flat); and what the bass plays.
"""
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FIRST = 18      # the note of the spectrum's first bin (F#0), three bins a semitone
LOW = 40        # E2: the steps are counted from the root's first place from here up
FPS2 = 22050 / 1024
STEPS = 24 + 3 + 12


def level(wide):
    """The loudest note of the song's louder moments: what a moment is quiet against."""
    return float(np.percentile(np.asarray(wide, np.float32).max(1), 95))


def spans_of(wide, loud, line, spans):
    """For each (from, to) in frames of 46 ms: the mean of its moments, each against its own loudest note; and the bass's share of time on the twelve notes."""
    x = np.asarray(wide, np.float32)
    x = x / (x.max(1, keepdims=True) + 0.02 * loud + 1e-9)
    c = np.concatenate([np.zeros((1, x.shape[1])), np.cumsum(x, 0, dtype=np.float64)])
    a = np.clip([s[0] for s in spans], 0, len(x) - 1)
    b = np.clip([s[1] for s in spans], a + 1, len(x))
    m = ((c[b] - c[a]) / (b - a)[:, None]).astype(np.float32)
    low = np.zeros((len(a), 12), np.float32)
    if line is not None:
        one = np.zeros((len(x) + 1, 12))
        n = line[:len(x), 0].astype(int)
        on = np.where(n > 0)[0]
        one[on + 1, n[on] % 12] = 1
        one = np.cumsum(one, 0)
        low = one[b] - one[a]
        low = (low / np.maximum(low.sum(1, keepdims=True), 1)).astype(np.float32)
    return m, low


def over(m, low, root):
    """What the network is given of stretches (spans_of) over one root: 24 loudnesses, 3 tunings, 12 shares of the bass's time. [n, 39]"""
    at = 3 * (LOW + (root - LOW) % 12 - FIRST) - 1
    x = m[:, at:at + 144].reshape(len(m), 4, 12, 3)
    s = np.sqrt(0.5 * x[..., 0] + x[..., 1] + 0.5 * x[..., 2]).reshape(len(m), 2, 2, 12).mean(2)
    s = s / (s.max(2, keepdims=True) + 1e-6)
    t = x[:, 1:, [3, 4, 7]]
    tilt = (t[..., 2].sum(1) - t[..., 0].sum(1)) / (t.sum((1, 3)) + 1e-6)
    return np.concatenate([s[:, 0], s[:, 1], tilt, np.roll(low, -root, 1)], 1).astype(np.float32)


def seen(wide, loud, line, a, b, root):
    return over(*spans_of(wide[max(0, a):max(b, a + 1)], loud, None if line is None else line[max(0, a):max(b, a + 1)], [(0, max(b, a + 1) - max(0, a))]), root)[0]


def weights():
    p = f'{HERE}/thirds.npz'
    return dict(np.load(p)) if os.path.exists(p) else None


def look(w, x):
    """[n, 3], how likely: no third, a minor one, a major one."""
    h = np.maximum((x - w['mean']) / w['spread'] @ w['a'] + w['a0'], 0)
    o = h @ w['b'] + w['b0']
    o = np.exp(o - o.max(1, keepdims=True))
    return o / o.sum(1, keepdims=True)


# What it costs to tell none, a minor third, a major one (across) where there is none, a minor, a major one (down). One of the key's over a power chord is half as
# bad as leaving one out: mostly something in the song plays it.
COST = np.array([[0, 0.5, 0.5], [1, 0, 2.5], [1, 2.5, 0]], float)
OUT = 6.0                                                      # ... and a third from outside the key where there is none
SCALE = ({0, 2, 4, 5, 7, 9, 11}, {0, 2, 3, 5, 7, 8, 10, 11})


def fits(root, key):
    """Whether a root's minor and its major third belong to the key (0 to 11 major, 12 to 23 minor)."""
    return [(root + k - key) % 12 in SCALE[key >= 12] for k in (3, 4)]


def every(w, wide, line, grid):
    """Every beat over every root: log of how likely no third, a minor, a major one. [beats, 12, 3]"""
    at = lambda t: int(round(t * FPS2))
    wide = np.asarray(wide, np.float32)
    m, low = spans_of(wide, level(wide), line, [(at(a + .03), at(b - .02)) for a, b in zip(grid[:-1], grid[1:])])
    return np.stack([np.log(look(w, over(m, low, r)) + 1e-3) for r in range(12)], 1)


def split(w, beat, S, E):
    """
    The recognisers' word on a beat's major and minor chords (`E`: [beats, 49]), with the third heard anew: what they say of the root stays, how it is shared
    out between major and minor goes by both.
    """
    same = np.einsum('ab,brk->ark', S, beat)
    lead = same - same.mean(2, keepdims=True)
    p = E - E.max(1, keepdims=True)
    p = np.log(np.exp(p) / np.exp(p).sum(1, keepdims=True) + 1e-6)
    major, minor, sus = p[:, :12], p[:, 12:24], p[:, 24:36]
    x = np.concatenate([lead, lead, lead, np.stack([major - minor, sus - np.maximum(major, minor), 0 * major + 0.5, 0 * major + 0.5], 2)], 2)
    o = x @ w['join'].T + w['join0']
    o = np.exp(o - o.max(2, keepdims=True))
    o /= o.sum(2, keepdims=True)
    whole = np.logaddexp(E[:, :12], E[:, 12:24])
    out = E.copy()
    out[:, :12] = whole + np.log(o[..., 2] + 0.5 * o[..., 0] + 1e-3)
    out[:, 12:24] = whole + np.log(o[..., 1] + 0.5 * o[..., 0] + 1e-3)
    return out


def gathered(w, wide, line, edges, grid, S, E, spans, keys):
    """
    What speaks for a third in each of `spans` ((first beat, beat after the last, class), a song's major and minor chords): what is heard there, what is heard
    where the song goes the same way (`S`: how much every beat listens to every other, decide.alike), what is heard over the same root in the
    rest of the song, what the recognisers say (`E`), and whether the minor and the major third belong to the key there (`keys`, one a span).
    [n, 13]
    """
    wide = np.asarray(wide, np.float32)
    loud = level(wide)
    at = lambda t: int(round(t * FPS2))
    log = lambda x: np.log(look(w, np.array(x)) + 1e-3)
    own = log([seen(wide, loud, line, at(edges[i] + .03), at(edges[j] - .02), c % 12) for i, j, c in spans])
    root = np.full(len(E), -1)
    for i, j, c in spans:
        root[i:j] = c % 12
    on = np.where(root >= 0)[0]
    beat = np.zeros((len(E), 3))
    beat[on] = every(w, wide, line, grid)[on, root[on]]
    same = S * (root[:, None] == root[None])
    same = same / same.sum(1, keepdims=True) @ beat
    lead = lambda v: v - v.mean()
    p = np.exp(E - E.max(1, keepdims=True))
    p = np.log(p / p.sum(1, keepdims=True) + 1e-6)
    out = []
    for n, (i, j, c) in enumerate(spans):
        r = c % 12
        rest = root == r
        rest[i:j] = False
        major, minor, sus = p[i:j, r].mean(), p[i:j, 12 + r].mean(), p[i:j, 24 + r].mean()
        out.append(np.concatenate([lead(own[n]), lead(same[i:j].mean(0)), lead(beat[rest].mean(0) if rest.any() else own[n]), [major - minor, sus - max(major, minor)], np.array(fits(r, keys[n]), float)]))
    return np.array(out)


def tell(w, x, spans, keys, long):
    """
    From `gathered`: for each span how likely it has no third, a minor, a major one; which to tell (0, 1, 2); and whether that is only a guess. `long`: how
    long each lasts.
    A song without power chords here and there has none at all: one that seems to lack its third there is told with the third that is heard over
    the same root in the rest of the song, or else the key's own, as a guess. The more of the song has no third, the sooner one is left
    without. A third from outside the key is never guessed.
    """
    o = x @ w['join'].T + w['join0']
    o = np.exp(o - o.max(1, keepdims=True))
    o /= o.sum(1, keepdims=True)
    long = np.asarray(long, float)
    first = []
    for q, (_, _, c), key in zip(o, spans, keys):
        cost = COST.copy()
        cost[0, 1:][~np.array(fits(c % 12, key))] = OUT
        first.append(int((q @ cost).argmin()))
    first = np.array(first)
    root = np.array([c % 12 for *_, c in spans])
    bare = float(long[first == 0].sum() / long.sum())
    least = float(np.clip(1.25 - 1.5 * bare, 0.5, 0.95))
    out, guess = first.copy(), np.zeros(len(first), bool)
    for n in np.where((first == 0) & (o[:, 0] < least))[0]:
        same = (root == root[n]) & (first > 0)
        heard = [long[same & (first == k)].sum() for k in (1, 2)]
        own = fits(root[n], keys[n])
        likely = o[n, 1] / (o[n, 1] + o[n, 2])  # a minor third, if there is one
        if max(heard) >= 0.5 * long[(root == root[n]) & (first == 0)].sum():
            k = 1 + int(np.argmax(heard))
            if not own[k - 1]:
                continue
        elif own[0] != own[1]:
            k = 1 + int(own[1])
        elif own[0]:
            k = 1 + int(o[n, 2] > o[n, 1])
        else:
            continue
        if (likely if k == 1 else 1 - likely) < 0.25:  # what little is heard speaks for the other
            continue
        out[n], guess[n] = k, True
    return o, out.tolist(), guess.tolist()


def higher(wide, line, edges, grid, S, spans, q):
    """
    What speaks for a 7th in each of `spans`: how loud every step above the root is there, and where the song goes the same way; and what the recognisers
    say (`q`: [beats, 168], decide.details). [n, 81]; and the bass's share of time on the twelve notes, here and there.
    """
    wide = np.asarray(wide, np.float32)
    loud = level(wide)
    at = lambda t: int(round(t * FPS2))
    cut = lambda e: [(at(a + .03), at(b - .02)) for a, b in e]
    m, low = spans_of(wide, loud, line, cut(zip(grid[:-1], grid[1:])))
    M, Low = spans_of(wide, loud, line, cut([(edges[i], edges[j]) for i, j, _ in spans]))
    root = np.full(len(S), -1)
    for i, j, c in spans:
        root[i:j] = c % 12
    out, bass = [], []
    for n, (i, j, c) in enumerate(spans):
        r = c % 12
        near = S[i:j] * (root == r)
        near = (near / near.sum(1, keepdims=True)).mean(0)
        s = np.exp(q[i:j, 14 * r:14 * r + 14].mean(0))  # min maj dim aug min6 maj6 min7 minmaj7 maj7 7 ...
        minor = c // 12 == 1
        seven, major7, plain = (s[6], s[7], s[0] + s[4]) if minor else (s[9], s[8], s[1] + s[5])
        share = np.array([seven, major7]) / (seven + major7 + plain + 1e-12)
        out.append(np.concatenate([over(M[n:n + 1], Low[n:n + 1], r)[0], near @ over(m, low, r), np.log((share + .02) / (1.02 - share)), [minor]]))
        bass.append((Low[n], near @ low))
    return np.array(out), bass


def seventh(w, x, most=0.65):
    """0 none, 1 a minor seventh (7, m7), 2 a major one (maj7): told only where it is likely."""
    o = (x - w['higher']) / w['higher_by'] @ w['seven'].T + w['seven0']
    o = np.exp(o - o.max(1, keepdims=True))
    o /= o.sum(1, keepdims=True)
    return np.where(o[:, 1:].max(1) > most, 1 + o[:, 1:].argmax(1), 0)


def lowest(bass, root, minor):
    """The chord's lowest note: another than its root where the bass part plays its third or fifth nearly all the while, here and where the song goes the same way."""
    here, there = bass
    for step in (3 if minor else 4, 7):
        n = (root + step) % 12
        if here[n] > 0.9 and there[n] > 0.7 and here[root] < 0.1:
            return n
    return root
