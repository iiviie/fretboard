"""Train the ear on synthetic takes.   python train.py OUT STEPS SETS... [--lr 2e-3 --bs 12 --ch 24,56 --from X.pt]"""
import sys, time, argparse, numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from pathlib import Path
from video_tabs import ear
from video_tabs.notes import DATA, score
try: from evaluate import clip, DEV, group
except ImportError: pass

D = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
NB = ear.NOTES * ear.B


class Res(nn.Module):
    def __init__(s, c, k=(3, 3), d=(1, 1), wide=0):
        super().__init__(); p = (k[0] // 2 * d[0], k[1] // 2 * d[1])
        s.a = nn.Conv2d(c, c, k, padding=p, dilation=d, bias=False); s.n = nn.BatchNorm2d(c)
        s.w = nn.Conv2d(c, c, (1, wide), padding=(0, wide // 2), groups=c, bias=False) if wide else None  # octaves and fifths see each other
        s.b = nn.Conv2d(c, c, 3 if not wide else 1, padding=0 if wide else 1, bias=False); s.m = nn.BatchNorm2d(c)
    def forward(s, x):
        y = F.relu(s.n(s.a(x))); y = y + s.w(y) if s.w else y
        return F.relu(x + s.m(s.b(y)))


class Ear(nn.Module):
    def __init__(s, a=24, b=56):
        super().__init__(); s.cfg = (a, b)
        s.inp = nn.Sequential(nn.Conv2d(2 * len(ear.HARM), a, (3, 7), padding=(1, 3), bias=False), nn.BatchNorm2d(a), nn.ReLU())
        s.fine = nn.Sequential(Res(a, (3, 5)), Res(a, (3, 5), (2, 1)))
        s.down = nn.Sequential(nn.Conv2d(a, b, (3, 3), stride=(1, 3), padding=(1, 0), bias=False), nn.BatchNorm2d(b), nn.ReLU())
        s.body = nn.Sequential(*[Res(b, (3, 3), (d, 1), w) for d, w in ((1, 0), (2, 25), (4, 0), (8, 25), (1, 0), (4, 25), (2, 0))])
        s.head = nn.Conv2d(b, 5, 1); s.up = nn.Conv2d(b, a, 1); s.con = nn.Conv2d(a, 1, (3, 5), padding=(1, 2))
        s.head.bias.data[:] = -4; s.con.bias.data[:] = -4
    def forward(s, x):  # [N, 16, T, 159]
        f = s.fine(s.inp(x)); h = s.body(s.down(f)); o = s.head(h)
        c = s.con(F.relu(f + F.interpolate(s.up(h), scale_factor=(1., 3.), mode="nearest")))
        return o[:, 0], o[:, 1], o[:, 2], c[:, 0], o[:, 3], o[:, 4]  # note, onset, soft, contour, slide, bend


class Export(nn.Module):
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, x): return tuple(torch.sigmoid(o) for o in s.m(x))


class Set:
    def __init__(s, names, T):
        import glob; s.A, s.N, s.P, s.R, s.K = [], [], [], [], []; s.T = T; w = []
        for n, share in [(str(Path(f).parent.relative_to(DATA / 'synth')), float((n.split('=') + ['1'])[1]) / max(1, len(glob.glob(str(DATA / 'synth' / n.split('=')[0] / 'labels.npz'))))) for n in names for f in sorted(glob.glob(str(DATA / 'synth' / n.split('=')[0] / 'labels.npz')))]:
            A = np.load(DATA / f"synth/{n}/audio.npy", mmap_mode="r"); z = np.load(DATA / f"synth/{n}/labels.npz")
            nt, tk = z["notes"], z["take"]; P = z["pitch"]
            real = [str(m[0]) in "6789" for m in z["meta"]] if "meta" in z.files else [False] * len(A); K = z["kept"] if "kept" in z.files else None
            for i in range(len(A)):
                if K is not None and np.median(np.where(K[i] > 90, 0, K[i])) < -14: continue
                s.A.append(A[i]); s.N.append(nt[tk == i]); s.P.append(P[i]); s.R.append(real[i]); w.append(share / len(A))
        s.w = np.array(w) / np.sum(w)
    def batch(s, r, bs):
        T = s.T; n = T * ear.HOP; y = np.zeros((bs, n + 4096), "float32"); L = np.zeros((bs, 6, T, ear.NOTES), "float32"); C = np.zeros((bs, T, NB), "float32"); us = np.zeros(bs, int); real = np.zeros(bs, "float32")
        for b in range(bs):
            i = r.choice(len(s.A), p=s.w); real[b] = s.R[i]; a = s.A[i]; F0 = int(r.integers(0, len(a) // ear.HOP - T)); up = int(r.choice([0, 0, -3, -2, -1, 1, 2, 3])); x0 = F0 * ear.HOP - 2048
            seg = np.asarray(a[max(0, x0):x0 + n + 4096], "float32") / 32000; y[b, max(0, -x0):max(0, -x0) + len(seg)] = seg
            y[b] *= 10 ** (r.uniform(-4, 8) / 20)
            us[b] = up
            end = {}  # until when each pitch sounded: struck again before that, it's a repeat
            for t, off, st, m, k, bend, v in s.N[i]:
                m = int(m) + up - ear.LOW; f = t * ear.FPS - F0; e = off * ear.FPS - F0
                if k == 4 or not 0 <= m < ear.NOTES or e < 0 or f >= T: continue
                L[b, 0, max(0, int(round(f))):max(0, int(round(e))), m] = 1
                q = np.arange(int(f) - 2, int(f) + 4); q = q[(q >= 0) & (q < T)]; h = 1 if k == 0 else 2
                v_ = np.clip(1.6 - np.abs(q - f) * (.8 if h == 1 else .55), 0, 1); L[b, h, q, m] = np.maximum(L[b, h, q, m], v_)
                if k == 0 and t - end.get(m, -9) < .06: L[b, 5, q, m] = 1
                end[m] = max(end.get(m, -9), off)
                if k == 3: L[b, 3, q, m] = np.maximum(L[b, 3, q, m], v_)
                if bend > .5:  # held on this fret, sounding higher: the fret's own row says so
                    q = np.arange(max(0, int(round(f))), min(T, int(round(e)))); z = s.P[i][int(st), F0 + q].astype("float32") + up - ear.LOW - m; L[b, 4, q[z > .55], m] = 1
            p = s.P[i][:, F0:F0 + T].astype("float32")
            for st in range(6):
                on = np.flatnonzero(p[st] > 0); c = (p[st, on] + up - ear.LOW) * ear.B + 1
                for j in range(-2, 3):
                    q = np.rint(c).astype(int) + j; ok = (q >= 0) & (q < NB); C[b, on[ok], q[ok]] = np.maximum(C[b, on[ok], q[ok]], np.exp(-.5 * ((q - c)[ok] / .8) ** 2))
        return y, L, C, us, real


class Front(nn.Module):
    """The same features as ear.py, on the GPU, with the augmentations that are free there."""
    def __init__(s):
        super().__init__()
        for i, (w, n) in enumerate(ear.WINS):
            h = np.hanning(w).astype("float32"); s.register_buffer(f"w{i}", torch.tensor(h / (h.sum() / 2))); s.register_buffer(f"m{i}", torch.tensor(ear.fbank(n).T.copy()))
    def forward(s, y, T, ups=None, aug=False):  # y starts 2048 samples before frame 0
        o = []
        for i, (w, n) in enumerate(ear.WINS):
            f = y[:, 2048 - w // 2:].unfold(1, w, ear.HOP)[:, :T] * getattr(s, f"w{i}")
            o.append(torch.log10(torch.fft.rfft(f, n).abs() ** 2 @ getattr(s, f"m{i}") + 1e-9) / 2 + 2)
        S = torch.stack(o, 1)
        if ups is not None and np.any(ups):
            S = torch.stack([torch.roll(S[b], int(u) * ear.B, -1)  if u else S[b] for b, u in enumerate(ups)])
        if aug:  # a random smooth EQ, a noise floor
            e = F.interpolate(torch.randn(len(y), 1, 7, device=y.device) * .22, ear.BINS, mode="linear", align_corners=True)
            fl = torch.rand(len(y), 1, 1, 1, device=y.device) * 1.6 - 2.5; S = torch.maximum(S + e[:, :, None], fl + torch.randn_like(S) * .08)
            if len(y) > 1:  # a separator's holes: patches of time and pitch turned down
                hole = torch.rand(len(y), device=y.device); h = F.interpolate((torch.rand(len(y), 1, max(2, T // 24), 12, device=y.device) < hole[:, None, None, None] * .16).float(), (T, ear.BINS), mode="bilinear", align_corners=True); S = S - h * 1.4 * (hole > .3)[:, None, None, None]
        S = F.pad(S.clamp(min=-2.5), (0, max(0, ear.SHIFT[-1] + NB - ear.BINS)), value=-2.5)
        return torch.cat([S[..., a:a + NB] for a in ear.SHIFT], 1)


def loss(o, L, C, repeats=1., real=None):
    l = 0; g = torch.ones(len(L), device=L.device) if real is None else 1 - real; r = 1 - g
    if r.any():  # a real take says that a note starts, not how: either head may say so
        a = torch.maximum(o[1], o[2]); t = torch.maximum(L[:, 1], L[:, 2]); l = l + 2.5 * (F.binary_cross_entropy_with_logits(a, t, pos_weight=torch.tensor(3., device=C.device), reduction='none').mean((1, 2)) * r).mean() * 10
    for h, w, pw in ((0, 1, 1.5), (1, 2.5, 3), (2, 2, 3), (4, 1, 3), (5, 1, 2)):
        W = None  # a held note heard twice, or a repeat missed, costs `repeats` times as much
        if h == 1 and repeats > 1: W = 1 + (repeats - 1) * torch.maximum(((L[:, 0] > 0) & (L[:, 1] + L[:, 2] == 0)).float(), L[:, 5])
        e = F.binary_cross_entropy_with_logits(o[h], L[:, h if h < 3 else h - 1], W, pos_weight=torch.tensor(float(pw), device=C.device), reduction='none').mean((1, 2)); l = l + w * (e * (g if h else 1)).mean() * 10
    return l + 10 * (F.binary_cross_entropy_with_logits(o[3], C, reduction='none').mean((1, 2)) * g).mean()


def run(net, X):
    """posteriors for a whole clip on the training device"""
    out = [[] for _ in ear.OUT]; X = ear.stack(X.astype("float32")); T = X.shape[1]; W, H = 512, 64
    with torch.no_grad():
        for a in range(0, T, W - 2 * H):
            r = net(torch.tensor(X[None, :, a:a + W], device=D)); u = 0 if a == 0 else H; v = None if a + W >= T else W - H
            for q, z in zip(out, r): q.append(torch.sigmoid(z[0, u:v]).cpu().numpy())
            if a + W >= T: break
    return dict(zip(ear.OUT, (np.concatenate(q) for q in out)))


def devset():
    import librosa; o = []
    if not (DATA / "audio").exists():  # on Colab: EGDB's held-out pieces
        import egdb
        for n, i in enumerate(egdb.held()):
            for k in ("DI", "Marshall", "Mesa") if n % 2 else ("Ftwin", "Plexi", "JCjazz"): q = egdb.label(i); o.append((k, ear.spectra(ear.level(librosa.resample(egdb.sound(i, k), orig_sr=44100, target_sr=ear.SR))).astype("float16"), [dict(t=float(t), off=float(z), midi=int(m), string=int(st)) for t, z, st, m, v in q], (float(q[0, 0]) - .1, float(q[-1, 1]))))
        return o
    for k in DEV:
        if k.endswith("_di"): continue
        y, sr, r, sp = clip(k); o.append((group(k), (ear.spectra(ear.level(librosa.resample(y, orig_sr=sr, target_sr=ear.SR)))).astype("float16"), r, sp))
    z = np.load(DATA / "synth/val2/labels.npz"); A = np.load(DATA / "synth/val2/audio.npy", mmap_mode="r")
    for i in range(0, 48, 3):
        r = [dict(t=float(n[0]), off=float(n[1]), midi=int(n[3]), string=int(n[2])) for n in z["notes"][z["take"] == i] if n[4] != 4]
        if r: o.append(("synth", (ear.spectra(ear.level(A[i].astype("float32") / 32000))).astype("float16"), r, None))
    return o


def warm(net, old):
    new = net.state_dict()
    for k, v in old.items():
        if new[k].shape == v.shape: new[k] = v
        else: new[k][:len(v)] = v  # the head grew: keep what it knew
    net.load_state_dict(new)


def check(net, dev, ths=(.3, .5, .7)):
    net.eval(); R = {}
    for g, X, r, sp in dev:
        p = run(net, X)
        for t in ths: R.setdefault(t, {}).setdefault(g, []).append(score(r, ear.decode(p, t, t - .1), span=sp)["note"]["f"])
    net.train(); D == 'mps' and torch.mps.empty_cache(); return {t: {g: round(float(np.mean(v)), 3) for g, v in x.items()} for t, x in R.items()}


def export(net, path):
    m = Export(net).cpu().eval(); x = torch.zeros(1, 2 * len(ear.HARM), 1024, NB)
    torch.onnx.export(m, x, str(path), input_names=["x"], output_names=list(ear.OUT), opset_version=17, dynamo=False); net.to(D)


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("out"); a.add_argument("steps", type=int); a.add_argument("sets", nargs="+"); a.add_argument("--lr", type=float, default=2e-3)
    a.add_argument("--bs", type=int, default=8); a.add_argument("--T", type=int, default=320); a.add_argument("--ch", default="24,56"); a.add_argument("--init"); a.add_argument("--repeats", type=float, default=1.); a.add_argument("--every", type=int, default=400); a.add_argument("--workers", type=int, default=2)
    a = a.parse_args(); D == 'mps' and torch.mps.set_per_process_memory_fraction(.3); torch.manual_seed(0); data = Set(a.sets, a.T); net = Ear(*map(int, a.ch.split(","))).to(D); front = Front().to(D)
    if a.init: warm(net, torch.load(a.init, map_location=D)["net"])
    print("params", sum(p.numel() for p in net.parameters()), "takes", len(data.A), D, flush=True)
    opt = torch.optim.AdamW(net.parameters(), a.lr, weight_decay=.02); sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, a.steps, pct_start=.1)
    import queue, threading; q = queue.Queue(6)
    def feed(k):
        r = np.random.default_rng([k, int(time.time())])
        while True: q.put(data.batch(r, a.bs))
    for k in range(a.workers): threading.Thread(target=feed, args=(k,), daemon=True).start()
    ema = Ear(*net.cfg).to(D); ema.load_state_dict(net.state_dict())
    dev = devset(); t0 = time.time(); run_l = []
    (DATA / "models").mkdir(exist_ok=True)
    for i in range(1, a.steps + 1):
        y, L, C, u, real = q.get(); y, L, C, real = (torch.tensor(z, device=D) for z in (y, L, C, real))
        with torch.no_grad(): x = front(y, a.T, u, True)
        l = loss(net(x), L, C, a.repeats, real); opt.zero_grad(set_to_none=True); l.backward(); nn.utils.clip_grad_norm_(net.parameters(), 2.); opt.step(); sch.step()
        with torch.no_grad():
            k = min(.995, i / (i + 20))
            for e, p in zip(ema.state_dict().values(), net.state_dict().values()): e.lerp_(p, 1 - k) if e.is_floating_point() else e.copy_(p)
        if i % 20 == 0: run_l.append(l.item())
        if i % 200 == 0 and D == 'mps': torch.mps.empty_cache()
        if i % 100 == 0: print(i, "loss %.4f" % np.mean(run_l[-5:]), round(time.time() - t0), "s", flush=True)
        if i % a.every == 0 or i == a.steps:
            for t, v in check(ema, dev).items(): print("   th", t, v, flush=True)
            torch.save(dict(net=ema.state_dict(), cfg=net.cfg), DATA / f"models/{a.out}.pt")
            torch.save(dict(net=ema.state_dict(), cfg=net.cfg), DATA / f"models/{a.out}_{i}.pt")
    ema.eval(); export(ema, DATA / f"models/{a.out}.onnx")
