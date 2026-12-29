"""
Teach the ear: a small network that looks at one half beat (and its neighbours) and says how much every chord sounds like it. The same weights
look from every note as the root, so what is learnt in one key holds in all. It is taught by whole stretches of song, the way it is used: what counts is that
the right row of chords comes out best of all rows, so a half beat that could be two chords learns to say so.
Taught with made-up songs (teach_songs.py) and two open sets of real guitar (teach_guitars.py). Never with a real song's sheet.

    python teach.py DATA-FOLDER OUT.npz [--leave GROUP,GROUP] [--rounds 20] ...
Writes the weights as plain numbers; ear.py uses them without torch.
"""
import argparse
import glob
import os
import time

import numpy as np
import torch
import torch.nn.functional as F

from ear import TYPES, shape_in, windows
from teach_songs import KINDS, NAMES

ap = argparse.ArgumentParser()
ap.add_argument('data')
ap.add_argument('out')
ap.add_argument('--leave', default='', help='GuitarSet pieces kept out')
ap.add_argument('--rounds', type=float, default=20)
ap.add_argument('--steps', type=int, default=0)
ap.add_argument('--width', type=int, default=24)
ap.add_argument('--second', type=int, default=32)
ap.add_argument('--guitarset', type=float, default=1.0, help='how often its pieces come, against a made-up song')
ap.add_argument('--techs', type=float, default=0.5)
ap.add_argument('--songs', type=int, default=99999)
ap.add_argument('--since', type=int, default=0)
ap.add_argument('--drop', type=float, default=.15)
ap.add_argument('--tilt', type=float, default=.35)
ap.add_argument('--slot', type=float, default=.15, help='how much single half beats count beside whole stretches')
ap.add_argument('--decay', type=float, default=1e-2)
ap.add_argument('--blend', type=float, default=.3, help='how much of another song may sound into this one')
ap.add_argument('--fold', type=int, default=1, help='1: the notes go in by name and height, not one by one')
ap.add_argument('--seed', type=int, default=1)
a = ap.parse_args()
torch.manual_seed(a.seed)
r = np.random.default_rng(a.seed)
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
LONG = 48        # half beats a stretch

# What the path tells apart, for every kind; a power chord may be major or minor.
TYPE = {'': 0, 'm': 1, '7': 0, 'maj7': 0, 'm7': 1, 'sus4': 4, 'sus2': 4, 'add9': 0, '6': 0, 'm6': 1, 'dim': 2, 'dim7': 2, 'm7b5': 2, 'aug': 3, '9': 0, 'm9': 1, '7sus4': 4, '5': -1}
Q = len(TYPES)

rows, labels, often, held, source = [], [], [], [], []


def add(x, y, weight, hold, src):
    rows.append(x); labels.append(y); often.append(weight); held.append(hold); source.append(src)


for f in sorted(glob.glob(f'{a.data}/teach/*.npz')):
    if '.part' in f:
        continue
    d = np.load(f)
    X, Y, S = shape_in(d['x'].astype(np.float32), d['song']), d['y'], d['song']
    for s in np.unique(S):
        if a.since <= s < a.songs:
            add(X[S == s], Y[S == s], 1, s % 20 == 0, 0)
left = set(filter(None, a.leave.split(',')))
for name in ('guitarset', 'pickup'):
    if not os.path.exists(f'{a.data}/{name}.npz'):
        continue
    d = np.load(f'{a.data}/{name}.npz')
    lead = np.unique(d['piece'], return_inverse=True)[1]
    X = shape_in(d['x'].astype(np.float32), lead)
    for s in np.unique(lead):
        k = lead == s
        out = d['group'][k][0] in left
        if not (out and name == 'pickup'):
            add(X[k], d['y'][k], a.guitarset, out, 1)
if a.techs:
    d = np.load(f'{a.data}/techs.npz')
    X = shape_in(d['x'].astype(np.float32), np.arange(len(d['x'])))
    for s in range(0, len(X) - LONG + 1, LONG):
        add(X[s:s + LONG], d['y'][s:s + LONG], a.techs, False, 2)

n = len(rows)
size = np.array([len(x) for x in rows])
most = max(size.max(), LONG)
X = np.zeros((n, most, rows[0].shape[1], 84), np.float32)
Y = np.full((n, most, 3), -1, np.int64)
for i, (x, y) in enumerate(zip(rows, labels)):
    X[i, :len(x)] = x; Y[i, :len(y)] = y
del rows
often, held, source = np.array(often, float), np.array(held), np.array(source)
print(n, 'stretches,', size.sum(), 'half beats; made-up', (source == 0).sum(), 'GuitarSet', (source == 1).sum(), 'Guitar-TECHS', (source == 2).sum(), 'held out', held.sum(), 'on', dev, flush=True)

type_of = np.array([TYPE[k] for k in NAMES] + [0])
KN = np.array([np.isin(np.arange(12), KINDS[k][0]) for k in NAMES] + [np.zeros(12, bool)], np.float32)
none = Y[..., 0] < 0
may = np.zeros((n, most, 12 * Q), np.float32)      # which of the path's chords are right
t = type_of[Y[..., 1]]
i, j = np.nonzero(~none)
q, root = t[i, j], np.maximum(Y[i, j, 0], 0)
may[i, j, np.where(q < 0, 0, q) * 12 + root] = 1
two = q < 0
may[i[two], j[two], 12 + root[two]] = 1
may[none] = 1

T_ = lambda v: torch.tensor(v, device=dev)
p = lambda *s, k=.1: torch.nn.Parameter(torch.randn(*s, device=dev) * k)
z0 = lambda k, v=0.: torch.nn.Parameter(torch.full((k,), v, device=dev))
CH, H, H2, L = X.shape[2], a.width, a.second, 37
WINDOWS = T_(windows())
w = {'a': p(H, CH * len(WINDOWS), 12), 'a0': z0(H)} if a.fold else {'a': p(H, CH, L), 'a0': z0(H), 'oct': torch.nn.Parameter(torch.ones(H, 7, device=dev) * .3)}
w |= {'b': p(H2, H, 12), 'b0': z0(H2), 'c': p(Q + 13, H2, k=.02), 'c0': z0(Q + 13)}
change = z0(1, 3.0)


def look(x, drop=0.0):
    """x [n, CH, 84] -> chords [n, 12 Q], notes above every root [n, 12, 12], bass [n, 12]"""
    if a.fold:
        z = torch.einsum('ncop,wop->ncwp', x.reshape(len(x), CH, 7, 12), WINDOWS.reshape(-1, 7, 12)).reshape(len(x), -1, 12)
        z = F.relu(F.conv1d(torch.cat([z, z[:, :, :11]], 2), w['a'], w['a0']))
    else:
        z = F.relu(F.conv1d(F.pad(x, (12, 24)), w['a'], w['a0']))
        z = (z.reshape(len(x), H, 7, 12) * w['oct'][None, :, :, None]).sum(2)
    z = F.dropout(z, drop, drop > 0)
    z = F.relu(F.conv1d(torch.cat([z, z[:, :, :11]], 2), w['b'], w['b0']))
    z = F.dropout(z, drop, drop > 0)
    o = torch.roll(torch.einsum('nhr,qh->nqr', z, w['c']) + w['c0'][None, :, None], 4, 2)
    return o[:, :Q].reshape(len(x), 12 * Q), o[:, Q:Q + 12].transpose(1, 2), o[:, Q + 12]


def worth(e, cost):
    """e [songs, half beats, chords] -> log of the sum over every row of chords, a change costing `cost`."""
    f = e[:, 0]
    for t in range(1, e.shape[1]):
        f = torch.logaddexp(f, torch.logsumexp(f, 1, keepdim=True) - cost) + e[:, t]
    return torch.logsumexp(f, 1)


T = lambda v: torch.tensor(v, device=dev)
Kn = T(KN)
groups = [*w.values()]
opt = torch.optim.AdamW([{'params': groups}, {'params': [change], 'weight_decay': 0}], lr=3e-3, weight_decay=a.decay)
use = np.nonzero(~held & (often > 0))[0]
chance = often[use] * size[use]; chance /= chance.sum()
B = 32
steps = a.steps or int(a.rounds * size[use].sum() / (B * LONG))
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 6e-3, total_steps=steps + 1, pct_start=.15)
t0 = time.time()


def batch(ids, starts):
    k = np.array(starts)[:, None] + np.arange(LONG)
    ids = np.asarray(ids)[:, None]
    return T(X[ids, k]), T(may[ids, k]), T(Y[ids, k]), T(none[ids, k])


def loss_of(x, m, y, no, drop):
    b, l = x.shape[:2]
    chord, notes, low = look(x.reshape(b * l, CH, 84), drop)
    e = torch.log_softmax(chord, 1).reshape(b, l, -1)
    e = torch.where(no[..., None], torch.zeros_like(e), e)
    cost = F.softplus(change)
    rows = (worth(e, cost) - worth(e + torch.where(m > 0, 0., -1e4), cost)).mean() / l
    y, no = y.reshape(-1, 3), no.reshape(-1)
    ok = (~no).float()
    slot = (-torch.logsumexp(e.reshape(b * l, -1) + torch.where(m.reshape(b * l, -1) > 0, 0., -1e4), 1) * ok).sum() / ok.sum()
    mine = notes[torch.arange(b * l, device=dev), y[:, 0].clamp(min=0)]
    l2 = (F.binary_cross_entropy_with_logits(mine, Kn[y[:, 1]], reduction='none').mean(1) * ok).sum() / ok.sum()
    l3 = (F.cross_entropy(low, y[:, 2].clamp(min=0), reduction='none') * ok).sum() / ok.sum()
    return rows, slot, l2, l3


for step in range(1, steps + 1):
    ids = r.choice(use, B, p=chance)
    x, m, y, no = batch(ids, [int(r.integers(0, max(1, size[i] - LONG + 1))) for i in ids])
    # Louder or softer up and down the notes, so that no one recording's colour is learnt.
    line = torch.linspace(-1, 1, 84, device=dev)
    c = torch.randn(B, 3, device=dev) * a.tilt
    colour = c[:, :1] * line + c[:, 1:2] * torch.sin(3 * line) + c[:, 2:] * torch.cos(5 * line)
    x = x * torch.exp(colour)[:, None, None]
    if a.blend:   # something else sounds as well, that isn't of the chord
        other = torch.expm1(x[torch.randperm(B, device=dev)]).roll(int(r.integers(LONG)), 1)
        x = torch.log1p(torch.expm1(x) + other * torch.rand(B, 1, 1, 1, device=dev) ** 2 * a.blend)
    opt.zero_grad()
    l = loss_of(x, m, y, no, a.drop)
    (3 * l[0] + a.slot * l[1] + .5 * l[2] + .15 * l[3]).backward()
    torch.nn.utils.clip_grad_norm_(groups, 1.0)
    opt.step(); sched.step()
    if step % max(1, steps // 4) == 0 or step == steps:
        with torch.no_grad():
            line = []
            for s in (0, 1):
                ids = np.nonzero(held & (source == s))[0]
                if not len(ids):
                    continue
                got = []
                for i in range(0, len(ids), 32):
                    k = ids[i:i + 32]
                    l = loss_of(*batch(k, [0] * len(k)), 0.)
                    got.append([float(v) * len(k) for v in l])
                line.append(('made-up' if s == 0 else 'GuitarSet') + ' rows %.3f slots %.3f notes %.3f bass %.3f' % tuple(np.sum(got, 0) / len(ids)))
            print(f'{step}/{steps}', ' | '.join(line), f'change {float(F.softplus(change)):.2f}', round(time.time() - t0), 's', flush=True)
np.savez(a.out, **{k: v.detach().cpu().numpy() for k, v in w.items()}, change=float(F.softplus(change)))
print('kept', a.out, sum(v.numel() for v in w.values()), 'numbers')
