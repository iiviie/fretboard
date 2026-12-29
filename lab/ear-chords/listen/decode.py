"""
From how well every chord fits every half beat to the chords of the song: one best path through chord, place in the bar and key at once.
A chord changes when it pays, most easily on a bar's first beat; chords that belong to the key come easier than others.
"""
import numpy as np

TYPES = ['', 'm', 'dim', 'aug', 'sus']      # what the path tells apart; colours come afterwards
Q = len(TYPES)
C = 12 * Q + 1                              # and "no chord"
NONE = 12 * Q

# How often a chord stands on each step of a key, of all the time chords take up: rounded from what is commonly told of rock and pop songs
# (I and IV and V two thirds of it; bVII, vi next). (steps above the key's note, type): share.
MAJOR = {(0, 0): .31, (5, 0): .20, (7, 0): .15, (9, 1): .10, (2, 1): .055, (10, 0): .035, (4, 1): .035, (2, 0): .015, (4, 0): .015, (5, 1): .012, (8, 0): .010, (3, 0): .010, (9, 0): .010,
         (7, 1): .006, (0, 1): .006, (11, 2): .004, (0, 4): .006, (7, 4): .010, (5, 4): .004, (2, 4): .004, (11, 0): .002, (11, 1): .002, (1, 2): .001, (6, 2): .001}
MINOR = {(0, 1): .32, (8, 0): .14, (10, 0): .14, (3, 0): .10, (5, 1): .10, (7, 1): .05, (7, 0): .05, (5, 0): .025, (2, 2): .008, (0, 0): .012, (2, 1): .006, (1, 0): .005, (9, 2): .002,
         (7, 4): .010, (0, 4): .005, (10, 4): .003, (5, 4): .003, (2, 0): .003, (10, 1): .003, (11, 2): .003, (3, 3): .001}


def shares(floor=0.0009):
    """[24 keys, chords]: log of the share, major keys first."""
    P = np.full((24, C), floor)
    for m, table in enumerate((MAJOR, MINOR)):
        for t in range(12):
            for (s, q), p in table.items():
                P[12 * m + t, q * 12 + (t + s) % 12] += p
    P[:, NONE] = 0.02
    return np.log(P / P.sum(1, keepdims=True))


SHARE = shares()


def costs(beats, parts, change, off=(0.0, 1.0, 1.6, 2.6, 3.6)):
    """What a change costs at every slot of a bar: on one, on the bar's middle, on another beat, half-way between beats, elsewhere. parts: slots a beat, 2 or 4."""
    out = np.full(parts * beats, change + off[4])
    out[::parts // 2] = change + off[3]
    out[::parts] = change + off[2]
    if beats == 4:
        out[2 * parts] = change + off[1]
    out[0] = change + off[0]
    return out


def path(E, beats=4, parts=2, first=0, change=3.0, key_weight=1.0, key_change=14.0, slip=9.0, dwell=0.0):
    """
    E: [slots, chords] log fits. parts: slots a beat; first: which slot is the first that begins on a beat.
    -> (chord, place, key) for every slot, and the path's worth.
    """
    S = parts * beats
    N = len(E)
    cost = costs(beats, parts, change)
    prior = key_weight * SHARE
    # A chord strange to the key has to be heard a little more plainly all the while it lasts.
    lean = dwell * (SHARE - SHARE.max(1, keepdims=True))
    lean[:, NONE] = 0
    # best[key, place, chord]
    on = np.array([(p + first) % parts == 0 for p in range(S)])
    best = np.where(on[None, :, None], 0.0, -1e9) + (prior + lean)[:, None, :] + E[0][None, None, :]
    came = np.zeros((N, 24, S, C), np.int32)
    idx = np.arange(24 * S * C).reshape(24, S, C)
    for t in range(1, N):
        # The place moves on by one; or, seldom, a bar begins early or late (only from a beat to a beat).
        prev = np.roll(best, 1, axis=1)
        from_ = np.roll(idx, 1, axis=1)
        if (t - first) % parts == 0:
            odd = list(range(parts - 1, S - 1, parts))
            src = best[:, odd, :]
            b = src.argmax(1)
            v = np.take_along_axis(src, b[:, None, :], 1)[:, 0] - slip
            better = v > prev[:, 0]
            prev[:, 0] = np.where(better, v, prev[:, 0])
            from_[:, 0] = np.where(better, np.take_along_axis(idx[:, odd, :], b[:, None, :], 1)[:, 0], from_[:, 0])
        # Another key, seldom, on a bar's first beat.
        top = prev[:, 0].argmax(0)
        v = prev[top, 0, np.arange(C)] - key_change
        better = v > prev[:, 0]
        from_[:, 0] = np.where(better, from_[top, 0, np.arange(C)], from_[:, 0])
        prev[:, 0] = np.where(better, v, prev[:, 0])
        # Another chord: from the best of all.
        b = prev.argmax(2)
        v = np.take_along_axis(prev, b[..., None], 2) - cost[None, :, None] + prior[:, None, :]
        better = v > prev
        came[t] = np.where(better, np.take_along_axis(from_, b[..., None], 2), from_)
        best = np.where(better, v, prev) + E[t] + lean[:, None, :]
    k = int(best.argmax())
    worth = float(best.max())
    out = []
    for t in range(N - 1, -1, -1):
        out.append(k)
        k = int(came[t].flat[k]) if t else k
    key, place, chord = np.unravel_index(np.array(out[::-1]), (24, S, C))
    return chord, place, key, worth


def sureness(E, chord, place, key, beats=4, parts=2, change=3.0, key_weight=1.0, dwell=0.0):
    """
    How likely every chord is at every slot given the whole song, [slots, chords], with the key and the bars as the path found them:
    all the ways through, not the best one alone.
    """
    N = len(E)
    prior = key_weight * SHARE[key]                      # [N, C]
    cost = costs(beats, parts, change)[place]              # [N]
    lean = dwell * (SHARE - SHARE.max(1, keepdims=True))[key]
    lean[:, NONE] = 0
    e = E + lean
    e = e - e.max(1, keepdims=True)
    # p(another chord) = share x what the change costs; staying is free: the path's own prices, made to add up.
    enter = np.exp(prior - cost[:, None])
    e = np.exp(e)
    f = np.zeros((N, C)); b = np.ones((N, C))
    f[0] = np.exp(prior[0]) * e[0]; f[0] /= f[0].sum()
    for t in range(1, N):
        f[t] = (f[t - 1] + enter[t] * f[t - 1].sum()) * e[t]
        f[t] /= f[t].sum()
    for t in range(N - 2, -1, -1):
        v = b[t + 1] * e[t + 1]
        b[t] = v + (enter[t + 1] * v).sum()
        b[t] /= b[t].max()
    p = f * b
    return p / p.sum(1, keepdims=True)
