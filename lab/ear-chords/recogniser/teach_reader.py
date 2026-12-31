"""
Teaches the reader (reader-*.onnx).

    python teach_reader.py SONGS.json OUT all|0|1|2|3 STEPS [SEED]       # one network; goes on where it stopped (LIMIT: seconds a run may last)
    python teach_reader.py --write OUT/all-0.pt OUT/all-1.pt …           # … and as reader-0.onnx, reader-1.onnx … beside this file

SONGS.json: as for teach_sureness.py: {"name": {"set", "group", "heard": [what listen.py --keep wrote, …], "truth": [[from, to, [root, [intervals], bass] or null], …]}};
places the truth leaves open are not in it and nobody is asked there. Only songs whose played notes are known. K instead of `all`: without the pieces whose name's
crc32 is K modulo 4; only by such a network may a song of the list be told and scored.

Needs torch, onnx. A song is heard moved by up to six semitones, louder and duller, now and then without its parts, without the recognisers, with holes, so that the
network leans on nothing alone. No sheet, no recording without known notes.
"""
import json
import os
import sys
import time
import zlib

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

import reader as R

HERE = os.path.dirname(os.path.abspath(__file__))
PC, GL, FOLDS, FPS = 66, 14, 4, R.FPS


def kind(iv):
    """0 bare, 1 minor, 2 major, 3 sus4, 4 diminished, 5 sus2: reader.py's kinds."""
    s = set(iv)
    if 3 in s and 4 not in s:
        return 4 if 6 in s and 7 not in s else 1
    return 2 if 4 in s else 3 if 5 in s else 5 if 2 in s else 0


def labels(truth, n):
    """At the middle of each moment: class, seventh (0 none, 1 minor, 2 major), lowest note; −1 where nobody is asked; and where the chord changes."""
    t = np.arange(n) / FPS
    c, seven, low, turn, last, end = np.full(n, -1), np.full(n, -1), np.full(n, -1), np.zeros(n), None, None
    for a, b, x in truth:
        m = (t >= a) & (t < b)
        k = R.NONE if x is None else 12 * kind(x[1]) + x[0]
        c[m] = k
        if x is not None:
            seven[m], low[m] = 1 if 10 in x[1] else 2 if 11 in x[1] else 0, x[2]
        i = int(round(a * FPS))
        if last is not None and k != last and 0 <= i < n and abs(a - end) < 1e-3:
            turn[i] = 1
        last, end = k, b
    return c, seven, low, turn


class Pitches(nn.Module):
    """Over notes and time: what sounds, then folded to the twelve notes at half as many moments. Neighbours a semitone, an octave and a fifth away count."""
    def __init__(self, c=32, out=32, drop=0.1):
        super().__init__()
        self.a, self.b = nn.Conv2d(9, c, (5, 3), padding=(2, 1)), nn.Conv2d(c, c, (5, 3), padding=(2, 1))
        self.h, self.f = nn.Conv2d(c, c, (3, 1), padding=(12, 0), dilation=(12, 1)), nn.Conv2d(c, c, (3, 1), padding=(7, 0), dilation=(7, 1))
        self.n = nn.ModuleList(nn.GroupNorm(4, c) for _ in range(3))
        self.pos = nn.Parameter(torch.zeros(1, c, 84, 1))
        self.fold, self.d = nn.Conv2d(c, 2 * out, (7, 1)), nn.Dropout2d(drop)
        self.tm = nn.Conv2d(c, c, (1, 4), stride=(1, 2), padding=(0, 1))

    def forward(self, x):
        x = F.gelu(self.n[0](self.a(x)))
        x = x + F.gelu(self.n[1](self.b(x)))
        x = x + F.gelu(self.n[2](self.h(x) + self.f(x))) + self.pos
        x = F.gelu(self.tm(x))
        B, C, _, T = x.shape
        x = x.reshape(B, C, 7, 12, T).permute(0, 3, 1, 2, 4).reshape(B * 12, C, 7, T)
        x = self.fold(x).reshape(B, 12, -1, T).permute(0, 2, 1, 3)
        return self.d(F.gelu(torch.roll(x, 4, 2)))  # the lowest note is E: C comes first


class Block(nn.Module):
    """Each of the twelve notes hears itself over time and all the others by how far above it they lie."""
    def __init__(self, c, far, drop):
        super().__init__()
        self.t = nn.Conv2d(c, c, (1, 5), padding=(0, 2 * far), dilation=(1, far), groups=c)
        self.p, self.g = nn.Conv2d(c, c, (12, 1), groups=4), nn.Conv1d(c, c, 1)
        self.o, self.n, self.d = nn.Conv2d(c, c, 1), nn.GroupNorm(4, c), nn.Dropout(drop)

    def forward(self, x):
        y = self.t(x)
        y = self.p(torch.cat([y, y[:, :, :11]], 2)) + self.g(x.mean(2))[:, :, None]
        return x + self.d(self.o(F.gelu(self.n(y))))


class Net(nn.Module):
    def __init__(self, c=64, drop=0.15, far=(1, 2, 4, 8, 16, 1, 2, 4, 8, 24)):
        super().__init__()
        self.pitch, self.inp, self.glo, self.n = Pitches(), nn.Conv2d(PC + 64, c, 1), nn.Conv1d(GL, c, 1), nn.GroupNorm(4, c)
        self.blocks = nn.ModuleList(Block(c, d, drop) for d in far)
        self.kind, self.none, self.sev, self.low, self.ch = nn.Conv2d(c, R.KINDS, 1), nn.Conv1d(c, 1, 1), nn.Conv2d(c, 3, 1), nn.Conv2d(c, 1, 1), nn.Conv1d(c, 1, 3, padding=1)

    def forward(self, spec, notes, whole):
        x = F.gelu(self.n(self.inp(torch.cat([self.pitch(spec), notes], 1)) + self.glo(whole)[:, :, None]))
        for b in self.blocks:
            x = b(x)
        m, k = x.mean(2), self.kind(x)
        return torch.cat([k.reshape(k.shape[0], R.NONE, k.shape[3]), self.none(m)], 1), self.sev(x), self.low(x)[:, 0], self.ch(m)[:, 0]


# How often each set of songs is drawn from; sets that aren't there are left out. A set not named here would be left out too, so teach() stops at one.
SAY = {'made': 0.16, 'midi': 0.32, 'guitarset': 0.10, 'rock': 0.05, 'band': 0.17, 'solo': 0.10, 'loud': 0.10}


def heard(song):
    d = {}
    for f in song['heard']:
        d.update({k: v for k, v in np.load(f).items() if not k.startswith('lvc')})
    d.setdefault('ear_c', np.zeros((len(d['btc_w_n']), 60), np.float32))
    return d


def batch(S, sets, r, B=12, T=256):
    """B stretches of 24 s, each spoilt in its own way."""
    names = [k for k in SAY if k in sets]
    p = np.array([SAY[k] for k in names]) / sum(SAY[k] for k in names)
    sp, pc, gl, y = np.zeros((B, 9, 84, 2 * T), np.float32), np.zeros((B, PC, 12, T), np.float32), np.zeros((B, GL, T), np.float32), np.full((4, B, T), -1.0)
    for b in range(B):
        ids = sets[names[r.choice(len(names), p=p)]]
        long = np.array([S[i][1].shape[2] for i in ids], float)
        s, q, g, (c, v, l, h) = S[ids[r.choice(len(ids), p=long / long.sum())]]
        n = q.shape[2]
        a, k = int(r.integers(0, max(1, n - T + 1))), int(r.integers(-5, 7))
        m = min(T, n - a)
        x, z, w = R.moved((s[:, :, 2 * a:2 * (a + m)].astype(np.float32), q[:, :, a:a + m].astype(np.float32), g[:, a:a + m]), k)
        tilt = np.interp(np.arange(84), np.linspace(0, 83, 6), r.normal(0, 0.12, 6))[None, :, None] + 1
        sp[b, :, :, :2 * m], pc[b, :, :, :m], gl[b, :, :m] = x * tilt * r.uniform(0.8, 1.2) + r.normal(0, 0.02) * (x > 0), z, w
        u = r.random(6)
        if u[0] < 0.12:    # without the parts but voice and drums
            sp[b, 0:3] = 0
        if u[1] < 0.15:    # without the whole recording
            sp[b, 3:6] = 0
        if u[2] < 0.12:    # without a bass part
            sp[b, 6:9], pc[b, 63:66], gl[b, 11], gl[b, 13] = 0, 0, 0, 0
        if u[3] < 0.25:    # without the recognisers
            pc[b, :56], gl[b, :8] = 0, 0
        if u[4] < 0.2:     # without the second opinion
            pc[b, 56:61] = 0
        if u[5] < 0.3:     # a hole
            i = int(r.integers(0, T - 20))
            sp[b, :, :, 2 * i:2 * i + int(r.integers(4, 24))] = 0
        c, v, l, h = c[a:a + m], v[a:a + m], l[a:a + m], h[a:a + m]
        y[0, b, :m] = np.where((c >= 0) & (c < R.NONE), c // 12 * 12 + (c + k) % 12, c)
        y[1, b, :m], y[2, b, :m] = v, np.where(l >= 0, (l + k) % 12, l)
        y[3, b, :m] = np.where(c >= 0, np.maximum(h, 0.4 * np.maximum(np.r_[h[1:], 0], np.r_[0, h[:-1]])), -1)
    return [torch.from_numpy(x) for x in (sp, pc, gl)], torch.from_numpy(y.astype(np.float32))


def teach(path, out, part, steps, seed, limit):
    t0, dev = time.time(), 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
    out = f'{out}/{part}-{seed}'
    if os.path.exists(out + '.pt'):
        return True
    torch.manual_seed(seed + 17)
    r = np.random.default_rng([seed, os.path.exists(out + '.part')])
    S, sets = [], {}
    for n, s in json.load(open(path)).items():
        if part != 'all' and zlib.crc32(s['group'].encode()) % FOLDS == int(part):
            continue
        x = [v.astype(np.float16) for v in R.inputs(heard(s))]
        sets.setdefault(s['set'], []).append(len(S))
        S.append((*x, labels(s['truth'], x[1].shape[2])))
    if set(sets) - set(SAY):
        raise SystemExit(f'no say for the sets {sorted(set(sets) - set(SAY))}: they would never be drawn')
    net = Net().to(dev)
    opt, at = torch.optim.AdamW(net.parameters(), lr=3e-3, weight_decay=0.02), 0
    mean = {k: v.detach().clone() for k, v in net.state_dict().items()}  # what is kept is the mean of the last steps
    if os.path.exists(out + '.part'):
        q = torch.load(out + '.part', map_location=dev, weights_only=False)
        net.load_state_dict(q['net']), opt.load_state_dict(q['opt'])
        at, mean = q['at'], q['mean']
    while at < steps and time.time() - t0 < limit:
        for g in opt.param_groups:
            g['lr'] = float(3e-3 * min(1, (at + 1) / 200) * (0.5 + 0.5 * np.cos(np.pi * at / steps)) + 2e-5)
        x, y = batch(S, sets, r)
        y = y.to(dev)
        say, sev, low, ch = net(*(v.to(dev) for v in x))
        c = y[0].long()
        on = (c >= 0) & (c < R.NONE)
        own = sev.gather(2, torch.where(on, c % 12, 0)[:, None, None].expand(-1, 3, 1, -1))[:, :, 0]
        ask = lambda v: torch.where(on, v.long(), -1)
        m = y[3] >= 0
        loss = (F.cross_entropy(say, c, ignore_index=-1, label_smoothing=0.03) + 0.15 * F.cross_entropy(own, ask(y[1]), ignore_index=-1)
                + 0.15 * F.cross_entropy(low, ask(y[2]), ignore_index=-1) + 0.25 * F.binary_cross_entropy_with_logits(ch[m], y[3][m], pos_weight=torch.tensor(3.0, device=dev)))
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        opt.step()
        at += 1
        if at % 4 == 0:
            e = min(0.998, at / (at + 50))
            with torch.no_grad():
                for k, v in net.state_dict().items():
                    mean[k].lerp_(v, 1 - e ** 4)
        if at % 200 == 0:
            print(at, round(loss.item(), 3), round(time.time() - t0), flush=True)
    if at < steps:
        torch.save({'net': net.state_dict(), 'opt': opt.state_dict(), 'at': at, 'mean': mean}, out + '.part')
        return False
    torch.save({k: v.cpu() for k, v in mean.items()}, out + '.pt')
    return True


def write(paths, to=HERE):
    T = 128
    for i, p in enumerate(paths):
        net = Net()
        net.load_state_dict(torch.load(p))
        x = (torch.zeros(1, 9, 84, 2 * T), torch.zeros(1, PC, 12, T), torch.zeros(1, GL, T))
        axes = {'spec': {3: 't2'}, 'notes': {3: 't'}, 'whole': {2: 't'}, 'say': {2: 't'}, 'seven': {3: 't'}, 'low': {2: 't'}, 'turn': {1: 't'}}
        torch.onnx.export(net.eval(), x, f'{to}/reader-{i}.onnx', input_names=['spec', 'notes', 'whole'], output_names=['say', 'seven', 'low', 'turn'], dynamic_axes=axes, opset_version=17, dynamo=False)


if __name__ == '__main__':
    if sys.argv[1] == '--write':
        write(sys.argv[2:])
    else:
        os.makedirs(sys.argv[2], exist_ok=True)
        done = teach(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]) if len(sys.argv) > 5 else 0, float(os.environ.get('LIMIT', 1e9)))
        sys.exit(0 if done else 3)
