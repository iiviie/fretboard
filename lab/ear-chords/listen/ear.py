"""What the ear is given, a half beat at a time, and how it says which chord that sounds like: a small network taught by teach.py, in plain numpy."""
import numpy as np

NOTES, LOWS = 84, 48
TYPES = ['', 'm', 'dim', 'aug', 'sus']


def by_slot(full, low, edge):
    """
    [slots, 2, 84]: how loud each note is in the harmony, and in the bass alone (its 48 lowest; the harmony's own where there is no bass part), the mean
    over the slot. Every moment counts by its shape, not its loudness: divided by its loudest note, but for moments that are nearly silent.
    edge: slots + 1 borders in frames.
    """
    n = full.shape[1]
    e = np.clip(np.round(edge).astype(int), 0, n)
    a, b = e[:-1], np.maximum(e[1:], np.minimum(e[:-1] + 1, n))
    a = np.minimum(a, b - 1)
    out = np.zeros((len(a), 2, NOTES), np.float32)
    for k, X in enumerate((full, low if low is not None else full[:LOWS])):
        X = X.astype(np.float32)
        top = X.max(0)
        Y = X / (top + .03 * np.percentile(top, 95) + 1e-9)
        c = np.concatenate([np.zeros((len(Y), 1)), np.cumsum(Y, 1, dtype=np.float64)], 1)
        out[:, k, :len(Y)] = ((c[:, b] - c[:, a]) / (b - a)).T
    return out


def shape_in(x, song=None):
    """[slots, 4, 84]: this half beat (harmony, bass), and the mean of the two next to it. song: a number a slot; neighbours are of the same one."""
    x = np.log1p(12 * x)
    before, after = np.concatenate([x[:1], x[:-1]]), np.concatenate([x[1:], x[-1:]])
    if song is not None:
        same = np.concatenate([[False], song[1:] == song[:-1]])
        before = np.where(same[:, None, None], before, x)
        after = np.where(np.concatenate([same[1:], [False]])[:, None, None], after, x)
    return np.concatenate([x, (before + after) / 2], 1).astype(np.float32)


def windows():
    """Four heights a note can have, each fading into the next: [4, 84]."""
    at = np.arange(NOTES) + 28
    mid = [36, 50, 64, 80]
    out = []
    for i, m in enumerate(mid):
        lo = mid[i - 1] if i else None
        hi = mid[i + 1] if i + 1 < len(mid) else None
        up = np.clip((at - lo) / (m - lo), 0, 1) if lo else (at <= m) * 1.
        down = np.clip((hi - at) / (hi - m), 0, 1) if hi else (at > m) * 1.
        out.append(np.where(at <= m, up, down))
    return np.array(out, np.float32)


WINDOWS = windows()


def look(w, x):
    """x [n, 4, 84] -> logits: chords [n, 12 types], notes above every root [n, 12, 12], bass [n, 12]. More than one network ("2a", ...): their mean."""
    more = sorted({k[0] for k in w if k[0].isdigit()})
    if more:
        own = [{k: v for k, v in w.items() if not k[0].isdigit()}] + [{k[1:]: v for k, v in w.items() if k[0] == m} for m in more]
        return tuple(sum(o) / len(own) for o in zip(*(look(o, x) for o in own)))
    n, H, L = len(x), len(w['a']), w['a'].shape[2]
    if 'oct' not in w:
        z = np.einsum('ncop,wop->ncwp', x.reshape(n, -1, 7, 12), WINDOWS.reshape(-1, 7, 12), optimize=True).reshape(n, -1, 12)
        win = np.lib.stride_tricks.sliding_window_view(np.concatenate([z, z[:, :, :11]], 2), 12, axis=2)
        z = np.maximum(np.einsum('ncrl,hcl->nhr', win, w['a'], optimize=True) + w['a0'][None, :, None], 0)
        return rest(w, z)
    p = np.pad(x, ((0, 0), (0, 0), (12, 24)))
    win = np.lib.stride_tricks.sliding_window_view(p, L, axis=2)                    # [n, 4, 84, L]
    z = np.maximum(np.einsum('ncpl,hcl->nhp', win, w['a'], optimize=True) + w['a0'][None, :, None], 0)
    return rest(w, (z.reshape(n, H, 7, 12) * w['oct'][None, :, :, None]).sum(2))


def rest(w, z):
    n = len(z)
    z2 = np.concatenate([z, z[:, :, :11]], 2)
    win = np.lib.stride_tricks.sliding_window_view(z2, 12, axis=2)                  # [n, H, 12, 12]
    z = np.maximum(np.einsum('nhrl,khl->nkr', win, w['b'], optimize=True) + w['b0'][None, :, None], 0)
    o = np.einsum('nhr,qh->nqr', z, w['c'], optimize=True) + w['c0'][None, :, None]
    o = np.roll(o, 4, 2)
    Q = len(TYPES)
    return o[:, :Q].reshape(n, 12 * Q), o[:, Q:Q + 12].transpose(0, 2, 1), o[:, Q + 12]


def over_it(x, over, root):
    """What was heard all the while a chord lasted, from its root up: the notes high and low, each against the loudest, and what the ear says of each. [36]"""
    v = np.log1p(12 * x).mean(0)
    up = np.zeros((2, 12))
    for i in range(NOTES):
        up[0, (28 + i - root) % 12] += v[0, i] * (i >= 14)
        up[1, (28 + i - root) % 12] += v[1, i]
    return np.concatenate([up[0] / (up[0].max() + 1e-6), up[1] / (up[1].max() + 1e-6), np.clip(over.mean(0), -6, 6) / 3]).astype(np.float32)
