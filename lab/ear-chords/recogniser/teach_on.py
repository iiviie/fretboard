"""
Teaches a finished reader net on, above all on real songs' notes (teach_reader.py teaches one from nothing).

    python teach_on.py SONGS.json BASE.pt OUT.pt FOLD|all STEPS SEED [real=.8 lr=.001 rec=.25 drop=.15 smooth=.03 mask=0]

SONGS.json: as for teach_reader.py, "set" being "real" (written-out songs) or "made". FOLD: without the pieces whose name's crc32 is FOLD modulo 4. `real`: the share of
stretches from real songs' notes; `rec`: how often the recognisers are taken away; `drop`: the nets' own dropout; `smooth`: how far no answer is to be certain; `mask`: how
often some of the twelve notes go faint in everything for a while, as under a voice. Needs a graphics card (CUDA), 1.3 GB of it; 2400 steps take ten minutes on a T4.
"""
import json
import sys
import zlib

import numpy as np
import torch
import torch.nn.functional as F

import reader as R
import teach_reader as TR

B, T = 12, 256


def moved(s, k):
    s = torch.roll(s, k, 1)
    if k > 0:
        s[:, :k] = 0
    if k < 0:
        s[:, k:] = 0
    return s


def batch(songs, sets, r, A, dev):
    """B stretches of 24 s, each moved by some semitones and spoilt in its own way; put together on the card."""
    sp, pc, gl = torch.zeros(B, 9, 84, 2 * T, device=dev), torch.zeros(B, TR.PC, 12, T, device=dev), torch.zeros(B, TR.GL, T, device=dev)
    y = torch.full((4, B, T), -1.0, device=dev)
    for b in range(B):
        ids = sets['real' if r.random() < A['real'] else 'made']
        long = np.array([songs[i][1].shape[2] for i in ids], float)
        spec, notes, whole, lab = songs[ids[r.choice(len(ids), p=long / long.sum())]]
        n = notes.shape[2]
        a, k = int(r.integers(0, max(1, n - T + 1))), int(r.integers(-5, 7))
        m = min(T, n - a)
        s = moved(spec[:, :, 2 * a:2 * (a + m)].to(dev).float(), k)
        tilt = (np.interp(np.arange(84), np.linspace(0, 83, 6), r.normal(0, 0.12, 6)) + 1).astype(np.float32)
        sp[b, :, :, :2 * m] = s * torch.from_numpy(tilt).to(dev)[None, :, None] * r.uniform(0.8, 1.2) + r.normal(0, 0.02) * (s > 0)
        pc[b, :, :, :m], gl[b, :, :m] = torch.roll(notes[:, :, a:a + m].to(dev).float(), k, 1), whole[:, a:a + m].to(dev).float()
        u = r.random(6)
        if u[0] < 0.12:
            sp[b, 0:3] = 0
        if u[1] < 0.15:
            sp[b, 3:6] = 0
        if u[2] < 0.12:
            sp[b, 6:9], pc[b, 63:66], gl[b, 11], gl[b, 13] = 0, 0, 0, 0
        if u[3] < A['rec']:
            pc[b, :56], gl[b, :8] = 0, 0
        if u[4] < 0.2:
            pc[b, 56:61] = 0
        if u[5] < 0.3:
            i = int(r.integers(0, T - 20))
            sp[b, :, :, 2 * i:2 * i + int(r.integers(4, 24))] = 0
        if A['mask'] and r.random() < A['mask']:
            for _ in range(int(r.integers(1, 4))):
                q, i, w = int(r.integers(0, 12)), int(r.integers(0, T - 40)), int(r.integers(8, 40))
                pc[b, :, q, i:i + w] *= r.uniform(0, 0.6)
                sp[b, :, (q - 4) % 12::12, 2 * i:2 * (i + w)] *= r.uniform(0, 0.6)
        c, seven, low, turn = lab[:, a:a + m].to(dev)
        y[0, b, :m] = torch.where((c >= 0) & (c < R.NONE), c // 12 * 12 + (c + k) % 12, c).float()
        y[1, b, :m], y[2, b, :m] = seven.float(), torch.where(low >= 0, (low + k) % 12, low).float()
        turn = turn.float()
        y[3, b, :m] = torch.where(c >= 0, torch.maximum(turn, 0.4 * torch.maximum(F.pad(turn[1:], (0, 1)), F.pad(turn[:-1], (1, 0)))), torch.tensor(-1.0, device=dev))
    return sp, pc, gl, y


def main():
    path, base, out, fold, steps, seed = sys.argv[1:7]
    steps, seed, dev = int(steps), int(seed), 'cuda'
    A = {'real': 0.8, 'lr': 1e-3, 'rec': 0.25, 'drop': 0.15, 'smooth': 0.03, 'mask': 0.0, **{k: float(v) for k, v in (x.split('=') for x in sys.argv[7:])}}
    torch.manual_seed(seed)
    r = np.random.default_rng(seed + 100)
    songs, sets = [], {'real': [], 'made': []}
    for s in json.load(open(path)).values():
        if fold != 'all' and zlib.crc32(s['group'].encode()) % TR.FOLDS == int(fold):
            continue
        x = R.inputs(TR.heard(s))
        sets[s['set']].append(len(songs))
        songs.append([torch.from_numpy(v.astype(np.float16)) for v in x] + [torch.from_numpy(np.stack(TR.labels(s['truth'], x[1].shape[2])).astype(np.int64))])
    net = TR.Net().to(dev)
    net.load_state_dict(torch.load(base, map_location=dev))
    for m in net.modules():
        if isinstance(m, torch.nn.Dropout) or isinstance(m, torch.nn.Dropout2d) and A['drop'] != 0.15:
            m.p = A['drop']
    opt, scale = torch.optim.AdamW(net.parameters(), lr=A['lr'], weight_decay=0.02), torch.amp.GradScaler('cuda')
    mean = {k: v.detach().clone() for k, v in net.state_dict().items()}
    for at in range(steps):
        for g in opt.param_groups:
            g['lr'] = float(A['lr'] * min(1, (at + 1) / 100) * (0.5 + 0.5 * np.cos(np.pi * at / steps)) + 1e-5)
        sp, pc, gl, y = batch(songs, sets, r, A, dev)
        with torch.autocast('cuda', torch.float16):
            say, sev, low, ch = (v.float() for v in net(sp, pc, gl))
        c = y[0].long()
        on = (c >= 0) & (c < R.NONE)
        own = sev.gather(2, torch.where(on, c % 12, 0)[:, None, None].expand(-1, 3, 1, -1))[:, :, 0]
        ask = lambda v: torch.where(on, v.long(), -1)
        m = y[3] >= 0
        loss = (F.cross_entropy(say, c, ignore_index=-1, label_smoothing=A['smooth']) + 0.15 * F.cross_entropy(own, ask(y[1]), ignore_index=-1)
                + 0.15 * F.cross_entropy(low, ask(y[2]), ignore_index=-1) + 0.25 * F.binary_cross_entropy_with_logits(ch[m], y[3][m], pos_weight=torch.tensor(3.0, device=dev)))
        opt.zero_grad()
        scale.scale(loss).backward()
        scale.unscale_(opt)
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        scale.step(opt)
        scale.update()
        if at % 4 == 3:
            with torch.no_grad():
                for k, v in net.state_dict().items():
                    mean[k].lerp_(v, 1 - min(0.998, at / (at + 50)) ** 4)
        if at % 200 == 199:
            print(at + 1, round(loss.item(), 3), flush=True)
    torch.save({k: v.cpu() for k, v in mean.items()}, out)


if __name__ == '__main__':
    main()
