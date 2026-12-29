"""
Teach the ear: a small network that looks at one half beat (and its neighbours) and says how much every chord sounds like it. The same weights
look from every note as the root, so what is learnt in one key holds in all. Taught with made-up songs (teach_songs.py) and two open
sets of real guitar (teach_guitars.py). Never with a real song's sheet.

    python teach.py DATA-FOLDER OUT.npz [--leave GROUP,GROUP] [--rounds 12] [--width 24]
Writes the weights as plain numbers; ear.py uses them without torch.
"""
import argparse
import glob
import time

import numpy as np
import torch
import torch.nn.functional as F

from ear import TYPES, shape_in
from teach_songs import KINDS, NAMES

ap = argparse.ArgumentParser()
ap.add_argument('data')
ap.add_argument('out')
ap.add_argument('--leave', default='')
ap.add_argument('--rounds', type=int, default=12)
ap.add_argument('--width', type=int, default=24)
ap.add_argument('--second', type=int, default=32)
ap.add_argument('--guitarset', type=float, default=1.0, help='how much more a half beat of GuitarSet counts')
ap.add_argument('--techs', type=float, default=0.5)
ap.add_argument('--songs', type=int, default=99999)
ap.add_argument('--seed', type=int, default=1)
a = ap.parse_args()
torch.manual_seed(a.seed)
r = np.random.default_rng(a.seed)
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'

# What the path tells apart, for every kind: chance over (major, minor, dim, aug, sus); a power chord may be major or minor.
TYPE = {'': 0, 'm': 1, '7': 0, 'maj7': 0, 'm7': 1, 'sus4': 4, 'sus2': 4, 'add9': 0, '6': 0, 'm6': 1, 'dim': 2, 'dim7': 2, 'm7b5': 2, 'aug': 3, '9': 0, 'm9': 1, '7sus4': 4, '5': -1}


def gather():
    X, Y, W, S, hold = [], [], [], [], []
    left = set(filter(None, a.leave.split(',')))
    for f in sorted(glob.glob(f'{a.data}/teach/*.npz')):
        if '.part' in f:
            continue
        d = np.load(f)
        keep = d['song'] < a.songs
        X.append(shape_in(d['x'].astype(np.float32), d['song'])[keep]); Y.append(d['y'][keep]); W.append(np.ones(keep.sum())); hold.append(d['song'][keep] % 20 == 0)
    n1 = sum(map(len, Y))
    d = np.load(f'{a.data}/guitarset.npz')
    lead = np.unique(d['piece'], return_inverse=True)[1]
    x = shape_in(d['x'].astype(np.float32), lead)
    out = np.isin(d['group'], list(left))
    X.append(x); Y.append(d['y']); W.append(np.where(out, 0, a.guitarset)); hold.append(out)
    n2 = len(d['y'])
    if a.techs:
        d = np.load(f'{a.data}/techs.npz')
        x = shape_in(d['x'].astype(np.float32), np.arange(len(d['x'])))
        X.append(x); Y.append(d['y']); W.append(np.full(len(x), a.techs)); hold.append(np.zeros(len(x), bool))
    X, Y, W, hold = map(np.concatenate, (X, Y, W, hold))
    src = np.zeros(len(Y), int); src[n1:n1 + n2] = 1; src[n1 + n2:] = 2
    return X, Y, W, hold, src


X, Y, W, hold, src = gather()
print('half beats', len(Y), 'of made-up songs', (src == 0).sum(), 'GuitarSet', (src == 1).sum(), 'Guitar-TECHS', (src == 2).sum(), 'held out', hold.sum(), 'on', dev, flush=True)
Q = len(TYPES)
target = np.zeros((len(Y), 12 * Q + 1), np.float32)
type_of = np.array([TYPE[n] for n in NAMES])
none = Y[:, 0] < 0
target[none, -1] = 1
i = np.nonzero(~none)[0]
t = type_of[Y[i, 1]]
for q in range(Q):
    k = i[t == q]
    target[k, q * 12 + Y[k, 0]] = 1
k = i[t == -1]
target[k, Y[k, 0]] = target[k, 12 + Y[k, 0]] = .5
over = np.zeros((len(Y), 12), np.float32)   # the notes above the root that are meant
for j, n in enumerate(NAMES):
    over[Y[:, 1] == j] = np.isin(np.arange(12), KINDS[n][0])
bass = np.where(none, 0, Y[:, 2])

p = lambda *s: torch.nn.Parameter(torch.randn(*s, device=dev) * .02)
CH = X.shape[1]
H, H2, L = a.width, a.second, 37
w = {'a': torch.nn.Parameter(torch.randn(H, CH, L, device=dev) * .1), 'a0': torch.nn.Parameter(torch.zeros(H, device=dev)), 'oct': torch.nn.Parameter(torch.ones(H, 7, device=dev) * .3),
     'b': torch.nn.Parameter(torch.randn(H2, H, 12, device=dev) * .1), 'b0': torch.nn.Parameter(torch.zeros(H2, device=dev)),
     'c': p(Q + 12 + 1, H2), 'c0': torch.nn.Parameter(torch.zeros(Q + 12 + 1, device=dev)), 'n': p(H2), 'n0': torch.nn.Parameter(torch.zeros(1, device=dev))}


def look(x, drop=0.0):
    """x [n, CH, 84] -> chords [n, 12 Q + 1], notes above every root [n, 12, 12], bass [n, 12]"""
    z = F.relu(F.conv1d(F.pad(x, (12, 24)), w['a'], w['a0']))                     # [n, H, 84]
    z = (z.reshape(len(x), H, 7, 12) * w['oct'][None, :, :, None]).sum(2)           # [n, H, 12]: by the note's name, from E
    z = F.dropout(z, drop)
    z = F.relu(F.conv1d(torch.cat([z, z[:, :, :11]], 2), w['b'], w['b0']))          # round the twelve notes
    z = F.dropout(z, drop)
    o = torch.einsum('nhr,qh->nqr', z, w['c']) + w['c0'][None, :, None]
    o = torch.roll(o, 4, 2)                                                         # from C
    none = z.amax(2) @ w['n'] + w['n0']
    return torch.cat([o[:, :Q].reshape(len(x), 12 * Q), none[:, None]], 1), o[:, Q:Q + 12].transpose(1, 2), o[:, Q + 12]


opt = torch.optim.AdamW(w.values(), lr=3e-3, weight_decay=1e-3)
use = np.nonzero((W > 0) & ~hold)[0]
T = lambda v: torch.tensor(v, device=dev)
Xt, Yt, Ot, Bt, Rt, Nt, Wt = T(X), T(target), T(over), T(bass.astype(np.int64)), T(np.maximum(Y[:, 0], 0).astype(np.int64)), T(none), T(W.astype(np.float32))
B = 512
steps = a.rounds * (len(use) // B)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 6e-3, total_steps=steps + 1, pct_start=.15)
t0 = time.time()


def loss_of(x, i, drop):
    chord, notes, low = look(x, drop)
    l1 = -(torch.log_softmax(chord, 1) * Yt[i]).sum(1)
    mine = notes[torch.arange(len(i), device=dev), Rt[i]]
    l2 = F.binary_cross_entropy_with_logits(mine, Ot[i], reduction='none').mean(1) * (~Nt[i])
    l3 = F.cross_entropy(low, Bt[i], reduction='none') * (~Nt[i])
    return ((l1 + 1.0 * l2 + .3 * l3) * Wt[i]).sum() / Wt[i].sum()


for round_ in range(a.rounds):
    order = r.permutation(use)
    for s in range(0, len(order) - B + 1, B):
        i = T(order[s:s + B].astype(np.int64))
        x = Xt[i]
        # A little louder or softer up and down the notes, so that no one recording's colour is learnt; and now and then moved by a semitone or more.
        tilt = torch.exp(torch.randn(len(i), 1, 1, device=dev) * .25 * torch.linspace(-1, 1, 84, device=dev)[None, None])
        opt.zero_grad()
        loss = loss_of(x * tilt, i, .1)
        loss.backward()
        opt.step(); sched.step()
    if round_ % 3 == 2 or round_ == a.rounds - 1:
        with torch.no_grad():
            line = []
            for s in (0, 1):
                k = np.nonzero(hold & (src == s) & ~none)[0]
                if not len(k):
                    continue
                pr = torch.cat([look(Xt[T(k[j:j + 4096].astype(np.int64))])[0] for j in range(0, len(k), 4096)]).softmax(1).cpu().numpy()
                best = pr[:, :-1].argmax(1)
                line.append(f"{'made-up' if s == 0 else 'GuitarSet'}: root {100 * np.mean(best % 12 == Y[k, 0]):.1f} chord {100 * np.mean(target[k, best] > 0):.1f} worth {-np.log((pr * target[k]).sum(1) + 1e-9).mean():.3f}")
            print(round_ + 1, f'loss {loss.item():.3f}', ' | '.join(line), round(time.time() - t0), 's', flush=True)
np.savez(a.out, **{k: v.detach().cpu().numpy() for k, v in w.items()})
print('kept', a.out, sum(v.numel() for v in w.values()), 'numbers')
