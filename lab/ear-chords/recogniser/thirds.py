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


def seen(wide, loud, line, a, b, root):
    """What the network is given for frames a to b (46 ms each) over a root: 24 loudnesses, 3 tunings, 12 shares of the bass's time."""
    x = np.asarray(wide[a:max(b, a + 1)], np.float32)
    x = (x / (x.max(1, keepdims=True) + 0.02 * loud + 1e-9)).mean(0)
    at = 3 * (LOW + (root - LOW) % 12 - FIRST) - 1
    x = x[at:at + 144].reshape(4, 12, 3)
    s = np.sqrt(0.5 * x[..., 0] + x[..., 1] + 0.5 * x[..., 2]).reshape(2, 2, 12).mean(1)
    s /= s.max(1, keepdims=True) + 1e-6
    t = x[1:, [3, 4, 7]]
    tilt = (t[..., 2].sum(0) - t[..., 0].sum(0)) / (t.sum((0, 2)) + 1e-6)
    low = np.zeros(12, np.float32)
    if line is not None:
        n = line[a:max(b, a + 1), 0]
        n = n[n > 0].astype(int)
        if len(n):
            low = np.bincount((n - root) % 12, minlength=12).astype(np.float32) / len(n)
    return np.concatenate([s[0], s[1], tilt, low]).astype(np.float32)


def weights():
    p = f'{HERE}/thirds.npz'
    return dict(np.load(p)) if os.path.exists(p) else None


def look(w, x):
    """[n, 3], how likely: no third, a minor one, a major one."""
    h = np.maximum((x - w['mean']) / w['spread'] @ w['a'] + w['a0'], 0)
    o = h @ w['b'] + w['b0']
    o = np.exp(o - o.max(1, keepdims=True))
    return o / o.sum(1, keepdims=True)


COST = np.array([[0, 1, 1], [1, 0, 2.5], [1, 2.5, 0]], float)  # what it costs to tell none, minor, major (across) where there is none, a minor, a major one (down)
OUT = 3.0                                                      # ... and a third from outside the key where there is none
SCALE = ({0, 2, 4, 5, 7, 9, 11}, {0, 2, 3, 5, 7, 8, 10, 11})


def fits(root, key):
    """Whether a root's minor and its major third belong to the key (0 to 11 major, 12 to 23 minor)."""
    return [(root + k - key) % 12 in SCALE[key >= 12] for k in (3, 4)]


def gathered(w, wide, line, edges, grid, S, E, spans):
    """
    What speaks for a third in each of `spans` ((first beat, beat after the last, class), a song's major and minor chords): what is heard there, what is heard
    where the song goes the same way (`S`: how much every beat listens to every other, decide.alike), what is heard over the same root in the
    rest of the song, and what the recognisers say (`E`). [n, 11]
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
    beat[on] = log([seen(wide, loud, line, at(grid[i] + .03), at(grid[i + 1] - .02), root[i]) for i in on])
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
        out.append(np.concatenate([lead(own[n]), lead(same[i:j].mean(0)), lead(beat[rest].mean(0) if rest.any() else own[n]), [major - minor, sus - max(major, minor)]]))
    return np.array(out)


def tell(w, x, spans, key, long):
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
    for q, (_, _, c) in zip(o, spans):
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
        own = fits(root[n], key)
        if max(heard) >= 0.5 * long[(root == root[n]) & (first == 0)].sum():
            k = 1 + int(np.argmax(heard))
        elif own[0] != own[1]:
            k = 1 + int(own[1])
        elif own[0]:
            k = 1 + int(o[n, 2] > o[n, 1])
        else:
            continue
        out[n], guess[n] = k, True
    return o, out.tolist(), guess.tolist()
