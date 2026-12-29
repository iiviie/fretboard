"""
A second opinion: the small ear of ear-chords-a (lab/ear-chords/listen/ear.py and ear.npz there, copied here as second.npz). It learnt apart from the recognisers,
from GuitarSet, Guitar-TECHS (both CC BY 4.0) and made-up songs, and hears notes in the parts without drums and voice. It has no say in the chords:
where it hears another chord than the one told, that one is less sure (sureness.py).
"""
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
NOTES, LOWS = 84, 48     # from E1 up


def notes_in(wide, first, n):
    """One number a semitone from E1 up: its middle bin and half of what is on either side. `first`: where E1's middle bin is."""
    at = first + 3 * np.arange(n)
    x = np.pad(np.asarray(wide, np.float32), ((0, 0), (1, 1)))
    return 0.5 * x[:, at] + x[:, at + 1] + 0.5 * x[:, at + 2]


def moments(x, width=3):
    """Every 93 ms: what sounds in 0.28 s around it, each moment against its loudest note."""
    top = x.max(1, keepdims=True)
    y = x / (top + 0.03 * np.percentile(top, 95) + 1e-9)
    m = (len(y) + 1) // 2
    y = np.pad(y, ((0, 2 * m - len(y)), (0, 0)), mode='edge').reshape(m, 2, -1).mean(1)
    p = np.pad(y, ((width // 2, width // 2), (0, 0)), mode='edge')
    return np.stack([p[i:i + m] for i in range(width)]).mean(0)


def windows():
    """Four heights a note can have, each fading into the next: [4, 84]."""
    at, mid, out = np.arange(NOTES) + 28, [36, 50, 64, 80], []
    for i, m in enumerate(mid):
        up = np.clip((at - mid[i - 1]) / (m - mid[i - 1]), 0, 1) if i else (at <= m) * 1.0
        down = np.clip((mid[i + 1] - at) / (mid[i + 1] - m), 0, 1) if i + 1 < len(mid) else (at > m) * 1.0
        out.append(np.where(at <= m, up, down))
    return np.array(out, np.float32)


WINDOWS = windows()


def look(w, x):
    """x [n, 4, 84] → [n, 60]: major, minor, dim, aug, sus on each root."""
    around = lambda z: np.lib.stride_tricks.sliding_window_view(np.concatenate([z, z[:, :, :11]], 2), 12, axis=2)
    z = np.einsum('ncop,wop->ncwp', x.reshape(len(x), -1, 7, 12), WINDOWS.reshape(-1, 7, 12), optimize=True).reshape(len(x), -1, 12)
    z = np.maximum(np.einsum('ncrl,hcl->nhr', around(z), w['a'], optimize=True) + w['a0'][None, :, None], 0)
    z = np.maximum(np.einsum('nhrl,khl->nkr', around(z), w['b'], optimize=True) + w['b0'][None, :, None], 0)
    o = np.einsum('nhr,qh->nqr', z, w['c'], optimize=True) + w['c0'][None, :, None]
    return np.roll(o, 4, 2)[:, :5].reshape(len(x), 60)


def hear(wide, low=None):
    """`wide`: ears.folded of the parts without voice and drums; `low`: the bass's own (from a third of a semitone under E1). → (frames of 93 ms, 60)"""
    all_ = dict(np.load(f'{HERE}/second.npz'))
    nets = [{k: v for k, v in all_.items() if not k[0].isdigit()}] + [{k[1:]: v for k, v in all_.items() if k[0] == n} for n in sorted({k[0] for k in all_ if k[0].isdigit()})]
    full = notes_in(wide, 30, NOTES)
    bass = notes_in(low, 1, LOWS) if low is not None else full[:, :LOWS]
    n = min(len(full), len(bass))
    f, l = moments(full[:n]), moments(bass[:n])
    x = np.zeros((len(f), 2, NOTES), np.float32)
    x[:, 0], x[:, 1, :LOWS] = f, l
    x = np.log1p(12 * x)
    e = np.pad(x, ((3, 3), (0, 0), (0, 0)), mode='edge')
    x = np.concatenate([x, (e[:-6] + e[6:]) / 2], 1)
    return (sum(look(w, x) for w in nets) / len(nets)).astype(np.float32)
