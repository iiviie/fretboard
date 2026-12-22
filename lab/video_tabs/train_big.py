"""Fine-tune the big ear on guitar that went through the separator.   python train_big.py OUT STEPS GLOB... [--init W.pth --lr 1e-4 --bs 4 --sec 8]"""
import sys, time, argparse, glob, queue, threading, numpy as np, torch, torch.nn.functional as F
from pathlib import Path
from scipy.signal import resample_poly
from video_tabs import big
from video_tabs.notes import DATA, score
try: from evaluate import clip, group
except ImportError: pass
D = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"; J = 5


class Data:
    def __init__(s, pats, sec):
        s.S = []; s.n = int(sec * big.SR); s.sec = sec; s.P = []
        for p in pats:
            w = 1.
            if "=" in p: p, w = p.split("="); w = float(w)
            fs = [Path(f).parent for f in sorted(glob.glob(str(DATA / "synth" / p / "labels.npz")))]; n0 = len(s.S)
            for d in fs:
                z = np.load(d / "labels.npz"); A = np.load(d / "audio.npy", mmap_mode="r"); K = z["kept"] if "kept" in z.files else None; nt, tk = z["notes"], z["take"]
                for i in range(len(A)):
                    k = K[i] if K is not None else np.full(60, 0.)
                    if np.median(np.where(k > 90, 0, k)) < -14: continue                     # the separator threw this guitar away
                    s.S.append((A[i], nt[tk == i], k)); s.P.append(w)
            s.P[n0:] = [w / max(1, len(s.S) - n0)] * (len(s.S) - n0); print(p, len(s.S) - n0, "takes, share", w, flush=True)
        s.P = np.array(s.P) / np.sum(s.P); print("takes", len(s.S), flush=True)
    def one(s, r):
        A, nt, k = s.S[r.choice(len(s.S), p=s.P)]; T0 = len(A) / 22050; a = r.uniform(0, T0 - s.sec - .05); i = int(a * 22050); a = i / 22050; y = np.asarray(A[i:i + int(s.sec * 22050) + 64], "float32") / 32000; y = resample_poly(y, 320, 441)[:s.n].astype("float32"); y = np.pad(y, (0, s.n - len(y))); y /= np.abs(y).max() + 1e-4
        y *= 10 ** (r.uniform(-6, 3) / 20) * (1 if r.random() < .5 else r.choice([-1, 1])); T = s.n // big.HOP + 1; O = np.zeros((T, 88), "float32"); N = np.zeros((T, 88), "float32"); W = np.ones(T, "float32"); f = np.arange(T) / big.FPS
        for t, off, st, m, kind, b, v in nt:
            m = int(m) - 21; t -= a; off -= a
            if kind == 4 or not 0 <= m < 88 or off < 0 or t > s.sec: continue
            c = int(round(t * big.FPS)); q = np.arange(max(0, c - J), min(T, c + J + 1)); O[q, m] = np.maximum(O[q, m], np.clip(1 - np.abs(f[q] - t) * big.FPS / J, 0, 1)); N[max(0, c):max(0, int(off * big.FPS)), m] = 1
        g = k[np.minimum(((f + a) * 2).astype(int), len(k) - 1)]; W[(g < -15)] = 0; return y, O, N, W
    def batch(s, r, bs): return [np.stack(x) for x in zip(*[s.one(r) for _ in range(bs)])]


def devset():
    o = []
    for k in ["killshot", "reflections"] + [f"gt{i:02d}_mix" for i in range(1, 7)] + ["gt02_amp", "gt05_amp"] + [f"gt{i:02d}_hg" for i in range(1, 7)]:
        y, sr, r, sp = clip(k); o.append((group(k), y, sr, r, sp))
    return o


def check(net, dev, ths=(.2, .3, .4, .5, .6)):
    net.eval(); R = {}
    for g, y, sr, r, sp in dev:
        p = big.posteriors(net, y, sr)
        for t in ths: R.setdefault(t, {}).setdefault(g, []).append(score(r, big.decode(p, t), span=sp)["note"]["f"])
    net.train(); o = {t: {g: round(float(np.mean(v)), 3) for g, v in x.items()} for t, x in R.items()}
    for t in o: print("   th", t, "mean %.3f" % np.mean(list(o[t].values())), o[t], flush=True)
    return max(np.mean(list(v.values())) for v in o.values())


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("out"); p.add_argument("steps", type=int); p.add_argument("sets", nargs="+"); p.add_argument("--init", default=str(Path.home() / "datasets/models/riley/guitar-gaps.pth")); p.add_argument("--lr", type=float, default=1e-4)
    p.add_argument("--bs", type=int, default=4); p.add_argument("--sec", type=float, default=8.); p.add_argument("--every", type=int, default=250); p.add_argument("--nocheck", action="store_true"); p.add_argument("--part", default="onset", choices=["onset", "all"]); a = p.parse_args(); torch.manual_seed(0)
    data = Data(a.sets, a.sec); net = big.load(a.init, D); net.train()
    for m in [net.velocity_model, net.reg_offset_model] + ([net.frame_model, net.frame_gru, net.frame_fc, net.bn0] if a.part == "onset" else []): m.requires_grad_(False)
    def settle():  # batch norms keep what the piano and guitar corpora taught them
        for m in net.modules():
            if isinstance(m, (torch.nn.BatchNorm2d, torch.nn.BatchNorm1d)): m.eval()
        net.velocity_model.eval(); net.reg_offset_model.eval()
    P = [q for q in net.parameters() if q.requires_grad]; opt = torch.optim.AdamW(P, a.lr, weight_decay=.01); sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, a.steps, pct_start=.08); ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    q = queue.Queue(8)
    def feed(k):
        r = np.random.default_rng([k, int(time.time())])
        while True: q.put(data.batch(r, a.bs))
    for k in range(3): threading.Thread(target=feed, args=(k,), daemon=True).start()
    dev = None if a.nocheck else devset(); t0 = time.time(); L = []; settle()
    for i in range(1, a.steps + 1):
        y, O, N, W = (torch.tensor(z, device=D) for z in q.get())
        with torch.no_grad():
            x = net.mel(y); e = F.interpolate(torch.randn(len(y), 1, 8, device=D) * 3.5, 229, mode="linear", align_corners=True); x = torch.maximum(x + e, x.amax((1, 2), keepdim=True) - torch.rand(len(y), 1, 1, device=D) * 45 - 55 + torch.randn_like(x) * 2)
        w = W[..., None]
        if a.part == "all": on, fr = net(mel=x)
        else:
            z = net.bn0(x.transpose(1, 2)[..., None])[..., 0].transpose(1, 2)[:, None]; on = net.reg_onset_model(z)
            with torch.no_grad(): v = net.velocity_model(z)
            z, _ = net.reg_onset_gru(torch.cat([on, (on + 1e-6) ** .5 * v], 2)); on = torch.sigmoid(net.reg_onset_fc(F.dropout(z, .3))); fr = None
        T = min(on.shape[1], O.shape[1])
        with torch.autocast(D, enabled=False):
            l = (F.binary_cross_entropy(on[:, :T].clamp(1e-6, 1 - 1e-6), O[:, :T], w[:, :T].expand_as(O[:, :T])) * 1.6 + (0 if fr is None else F.binary_cross_entropy(fr[:, :T].clamp(1e-6, 1 - 1e-6), N[:, :T], w[:, :T].expand_as(N[:, :T])) * .7))
        opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(P, 1.); opt.step(); sch.step(); L.append(float(l.detach()) if i % 10 == 0 else np.nan)
        with torch.no_grad():
            k = min(.998, i / (i + 20))
            for n, v in net.state_dict().items(): ema[n].lerp_(v, 1 - k) if v.is_floating_point() else ema[n].copy_(v)
        if i % 50 == 0: print(i, "loss %.4f" % np.nanmean(L[-100:]), "%.2f s/step" % ((time.time() - t0) / i), flush=True); D == "mps" and torch.mps.empty_cache()
        if i % a.every == 0 or i == a.steps:
            torch.save({k: v.cpu() for k, v in ema.items()}, DATA / f"models/{a.out}_{i}.pth")
            if dev: keep = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); check(net, dev); net.load_state_dict(keep); net.train(); settle()
