"""Train the big ear on a CUDA machine (Colab): all of it, big batches, data made by worker processes.
python train_gpu.py OUT STEPS SETS... [--bs 24 --lr 3e-4 --init X.pth --delta delta.pt]   checks on EGDB's held-out pieces through real amps"""
import sys, time, argparse, numpy as np, torch, torch.nn.functional as F
from pathlib import Path
from video_tabs import big
from video_tabs.notes import DATA, score
from train_big import Data
import egdb


class Loader(torch.utils.data.IterableDataset):
    def __init__(s, sets, sec, bs): s.a = (sets, sec); s.bs = bs
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); r = np.random.default_rng([w.id if w else 0, int(time.time())])
        while True:  # look again now and then: new takes keep arriving
            d = Data(*s.a)
            for _ in range(150): yield [torch.from_numpy(z) for z in d.batch(r, s.bs)]


def devset():
    o = []
    for n, i in enumerate(egdb.held()):
        for a in ("DI", "Marshall", "Mesa") if n % 2 else ("Ftwin", "Plexi", "JCjazz"): q = egdb.label(i); o.append((a, egdb.sound(i, a), [dict(t=float(t), off=float(z), midi=int(m), string=int(s)) for t, z, s, m, v in q], (float(q[0, 0]) - .1, float(q[-1, 1]))))
    return o


def check(net, dev, ths=(.2, .3, .4, .5, .6)):
    net.eval(); R = {}
    with torch.autocast("cuda", torch.bfloat16):
        for a, y, r, sp in dev:
            p = big.posteriors(net, y, 44100)
            for t in ths: R.setdefault(t, {}).setdefault(a, []).append(score(r, big.decode(p, t), span=sp)["note"]["f"])
    for t in ths: print("   th", t, "mean %.3f" % np.mean([np.mean(v) for v in R[t].values()]), {a: round(float(np.mean(v)), 3) for a, v in R[t].items()}, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("out"); p.add_argument("steps", type=int); p.add_argument("sets", nargs="+"); p.add_argument("--init", default=str(Path.home() / "datasets/models/riley/guitar-gaps.pth")); p.add_argument("--delta"); p.add_argument("--lr", type=float, default=1.5e-4)
    p.add_argument("--bs", type=int, default=24); p.add_argument("--sec", type=float, default=8.); p.add_argument("--every", type=int, default=500); p.add_argument("--workers", type=int, default=10); p.add_argument("--holes", type=float, default=0.); p.add_argument("--first", type=int, default=200); a = p.parse_args(); D = "cuda"; torch.manual_seed(0); torch.backends.cudnn.benchmark = True; torch.set_float32_matmul_precision("high")
    net = big.load(a.init, D)
    if a.delta: s = net.state_dict(); s.update({k: v.float().to(D) if v.is_floating_point() else v.to(D) for k, v in torch.load(a.delta, map_location="cpu", weights_only=True).items()}); net.load_state_dict(s)
    for m in (net.velocity_model, net.reg_offset_model): m.requires_grad_(False)
    def settle():
        net.train(); net.velocity_model.eval(); net.reg_offset_model.eval()
        for m in net.modules():  # left free they drifted by up to 400 % and the network forgot
            if isinstance(m, (torch.nn.BatchNorm2d, torch.nn.BatchNorm1d)): m.eval()
    P = [q for q in net.parameters() if q.requires_grad]; opt = torch.optim.AdamW(P, a.lr, weight_decay=.02, fused=True); sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, a.steps, pct_start=.05, div_factor=10); ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    dl = iter(torch.utils.data.DataLoader(Loader(a.sets, a.sec, a.bs), batch_size=None, num_workers=a.workers, prefetch_factor=4, pin_memory=True, persistent_workers=True)); dev = devset(); print(len(dev), "dev clips", flush=True); check(net, dev); settle(); t0 = time.time(); L = []
    for i in range(1, a.steps + 1):
        y, O, N, W = (z.to(D, non_blocking=True) for z in next(dl)); b = len(y)
        with torch.no_grad():
            x = net.mel(y); e = F.interpolate(torch.randn(b, 1, 8, device=D) * 3.5, 229, mode="linear", align_corners=True); x = torch.maximum(x + e, x.amax((1, 2), keepdim=True) - torch.rand(b, 1, 1, device=D) * 45 - 55 + torch.randn_like(x) * 2)
            if a.holes: hole = F.interpolate((torch.rand(b, 1, 34, 20, device=D) < .1 * torch.rand(b, 1, 1, 1, device=D)).float(), x.shape[1:], mode="bilinear", align_corners=True)[:, 0]; x = x - 24 * hole * (torch.rand(b, 1, 1, device=D) < a.holes)  # what a separator leaves out
        with torch.autocast("cuda", torch.bfloat16): on, fr = net(mel=x)
        T = min(on.shape[1], O.shape[1]); w = W[:, :T, None].expand(-1, -1, 88); l = F.binary_cross_entropy(on[:, :T].float().clamp(1e-6, 1 - 1e-6), O[:, :T], w) * 1.6 + F.binary_cross_entropy(fr[:, :T].float().clamp(1e-6, 1 - 1e-6), N[:, :T], w) * .5
        opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(P, 1.); opt.step(); sch.step()
        with torch.no_grad():
            k = min(.999, i / (i + 20)); v = net.state_dict(); f = [n for n in ema if ema[n].is_floating_point()]; torch._foreach_lerp_([ema[n] for n in f], [v[n] for n in f], 1 - k)
            for n in ema:
                if not ema[n].is_floating_point(): ema[n].copy_(v[n])
        if i % 10 == 0: L.append(float(l))
        if i in (10, 50) or i % 100 == 0: print(i, "loss %.4f" % np.mean(L[-10:]), "%.2f s/step" % ((time.time() - t0) / i), flush=True)
        if i % a.every == 0 or i in (a.first, a.steps):
            keep = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); check(net, dev); torch.save({k: v.cpu() for k, v in ema.items()}, DATA / f"models/{a.out}_{i}.pth"); net.load_state_dict(keep); settle()
