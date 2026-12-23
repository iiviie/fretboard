"""Train the board net (video_tabs/boardnet.py) on drawn guitars (video_tabs/boardsynth.py). For a CUDA machine; runs on the Mac for smoke tests.

python train_board.py OUT STEPS --photos DIR [--bs 32 --lr 1e-3 --workers N --reuse 6 --every 2000 --val 256]

Photographs for the backgrounds: `python -m video_tabs.boardsynth photos /content/bg 12000` takes 12 000 pictures of Open Images V7's validation part
from its public bucket, shrunk on arrival (about 1 GB on disk, some 4 GB over the line). Licence: pictures CC BY 2.0 by their Flickr authors (ids are
the file names, authors in Open Images' own list), labels CC BY 4.0. Pictures labelled with a string instrument are left out. Without --photos: drawn rooms.

Needs torch, numpy, opencv, numba, Pillow; matplotlib's fonts for captions: all there on Colab. No torchvision: ImageNet's weights come from pytorch.org.

The processor draws, the graphics card dirties (light, noise, blur, video damage: `dirty`). Every drawing is used up to --reuse times on average, each time turned,
mirrored and dirtied anew, so few processor cores can feed a fast card. Safe to stop: OUT_last.pt holds everything, the same command goes on from there.
OUT_<step>.pt and OUT_best.pt are the smoothed weights alone, half precision, 28 MB: what boardnet.load reads."""
import os, sys, time, math, json, queue, argparse, threading, warnings, numpy as np, torch, torch.nn.functional as F
from pathlib import Path
from video_tabs import boardnet as bn, boardsynth as bs
OUTDIR = Path(__file__).resolve().parent / "data/models"


# --- what cameras, rooms and video do to a picture --------------------------------------------------------------------

JPEG = torch.tensor([[16, 11, 10, 16, 24, 40, 51, 61], [12, 12, 14, 19, 26, 58, 60, 55], [14, 13, 16, 24, 40, 57, 69, 56], [14, 17, 22, 29, 51, 87, 80, 62], [18, 22, 37, 56, 68, 109, 103, 77], [24, 35, 55, 64, 81, 104, 113, 92], [49, 64, 78, 87, 103, 121, 120, 101], [72, 92, 95, 98, 112, 100, 103, 99]]) / 255.
DCT = torch.tensor([[math.sqrt((1 if k == 0 else 2) / 8) * math.cos(math.pi * (2 * n + 1) * k / 16) for n in range(8)] for k in range(8)])


def dirty(x, g=None, much=1.):
    """x: [n, h, w, 3 or 4] uint8 RGB (and where captions lie) -> [n, 3, h, w] float 0..1. Coloured and uneven light, dark rooms, blur, noise, blocks. g: a generator, for the fixed test set"""
    D = x.device; x = x.permute(0, 3, 1, 2).float() / 255; laid = x[:, 3:] if x.shape[1] > 3 else x[:, :1] * 0; x = x[:, :3]; clean = x; n, _, h, w = x.shape
    if not much: return x
    u = lambda a=0., b=1., s=(): a + (b - a) * torch.rand(n, *s, 1, 1, 1, generator=g, device=D) if not s else a + (b - a) * torch.rand(n, *s, generator=g, device=D); N = lambda *s: torch.randn(n, *s, generator=g, device=D); hit = lambda p: (torch.rand(n, 1, 1, 1, generator=g, device=D) < p * much).float(); up = lambda a: F.interpolate(a, (h, w), mode="bicubic", align_corners=False)
    lit = (x.amax(1, keepdim=True) > 0).float(); box = lit.amax(3, keepdim=True) * lit.amax(2, keepdim=True)                                                                # where the clip itself is, not the black round it
    grey = (x * torch.tensor([.299, .587, .114], device=D)[None, :, None, None]).sum(1, keepdim=True)
    # light: every place has its own strength, and lamps their colour (a red room leaves only the red channel; red, orange, blue and purple are what people hang up)
    x = x * torch.exp(up(N(1, 4, 4)) * u(0, .7)); hue = torch.rand(n, 2, generator=g, device=D); j = torch.rand(n, generator=g, device=D); v = hue[:, 0]; hue[:, 0] = torch.where(j < .4, v * .06 - .03, torch.where(j < .58, v * .09 + .03, torch.where(j < .85, v * .3 + .58, v))); k = (hue[..., None] * 6 + torch.tensor([0., 4., 2.], device=D)) % 6; lamp = ((k - 3).abs() - 1).clamp(0, 1)
    pale = u(.0, .45, (2,))[..., None]; lamp = lamp * (1 - pale) + pale; m = (up(N(1, 3, 3)) * 2.5 + u(-1.5, 1.5)).sigmoid(); c = lamp[:, 0, :, None, None] * m + lamp[:, 1, :, None, None] * (1 - m); one = hit(.6); c = c * (1 - one) + lamp[:, 0, :, None, None] * one; part = u(.5, 1.); on = hit(.33); x = x * (1 - on) + on * ((x * .75 + grey * .25) * c * 1.5 * part + x * (1 - part))
    x = x * (1 + .12 * N(3, 1, 1)).clamp(.6, 1.5); q = hit(.5); grey = (x * torch.tensor([.299, .587, .114], device=D)[None, :, None, None]).sum(1, keepdim=True); sat = u(.3, 1.6) * (1 - hit(.12)); x = x * (1 - q) + q * (grey + (x - grey) * sat); yy, xx = torch.meshgrid(torch.linspace(-1, 1, h, device=D), torch.linspace(-1, 1, w, device=D), indexing="ij"); x = x * (1 - hit(.4) * u(0, .8) * ((yy ** 2 + xx ** 2) / 2)[None, None])
    x = x.clamp(0, 2) * torch.exp(N(1, 1, 1) * .3); dark = hit(.33); x = x * (1 - dark + dark * u(.15, .7)); top = F.avg_pool2d(x.amax(1, keepdim=True), 8).flatten(1).kthvalue(int(.96 * (h // 8) * (w // 8)), 1).values[:, None, None, None]; x = x * (.17 / top.clamp(min=.01)).clamp(1, 12); x = x.clamp(1e-4, 1.6); x = x ** torch.exp(N(1, 1, 1) * .22); s = hit(.5) * u(0, 1); x = x.clamp(0, 1); x = x * (1 - s) + s * (x * x * (3 - 2 * x)); x = x + hit(.25) * u(0, .12) * (1 - x)       # faded blacks
    # blur: all of it, a part of it (focus), along a line (movement)
    r = torch.arange(-6, 7, device=D).float(); a, b = torch.meshgrid(r, r, indexing="ij"); sg = u(.25, 1.3) * hit(.55) + .12; ang = u(0, math.pi); L = u(.4, 5.) * hit(.18) + .1; s1 = torch.sqrt(sg ** 2 + L ** 2); t, o = a * torch.sin(ang) + b * torch.cos(ang), a * torch.cos(ang) - b * torch.sin(ang); K = torch.exp(-.5 * ((t / s1) ** 2 + (o / sg) ** 2)); K = K / K.sum((2, 3), keepdim=True); blur = lambda x, K: F.conv2d(F.pad(x, (6,) * 4, mode="replicate").reshape(1, n * 3, h + 12, w + 12), K.expand(n, 3, 13, 13).reshape(n * 3, 1, 13, 13), groups=n * 3).view(n, 3, h, w)
    y = blur(x, K); soft = hit(.2); sg2 = u(1., 3.2); K2 = torch.exp(-.5 * (a ** 2 + b ** 2) / sg2 ** 2); K2 = K2 / K2.sum((2, 3), keepdim=True); e = u(0, 2 * math.pi); where = ((torch.cos(e) * xx + torch.sin(e) * yy + u(-.6, .6)) * u(2, 8)).sigmoid() * soft; x = y * (1 - where) + blur(y, K2) * where if bool(soft.any()) else y
    x = x * (1 - laid) + clean * laid                                                                    # captions are laid on by the app: no lamp and no lens touches them
    if float(torch.rand((), generator=g, device=D)) < .35 * much:                                         # small or badly shrunk clips: for a third of the batch
        j = torch.rand(n, generator=g, device=D) < .5; f = .35 + .55 * float(torch.rand((), generator=g, device=D))
        if bool(j.any()): x[j] = F.interpolate(F.interpolate(x[j], scale_factor=f, mode="bilinear", antialias=True), (h, w), mode="bicubic", align_corners=False)
    amp = u(0, 1) ** 3 * .05 * hit(.6); x = x + amp * (N(3, h, w) * .5 + N(1, h, w) + up(N(3, h // 4, w // 4)) * u(0, .8)); x = x.clamp(0, 1)
    # blocks: what a video leaves of fine things
    T = torch.tensor([[.299, .587, .114], [-.1687, -.3313, .5], [.5, -.4187, -.0813]], device=D); y = torch.einsum("ij,njhw->nihw", T, x); dx, dy = (int(v) for v in torch.randint(0, 8, (2,), generator=g, device=D)); y = y.roll((dy, dx), (2, 3)); C = DCT.to(D); Z = torch.einsum("ij,ncajbk->ncaibk", C, y.view(n, 3, h // 8, 8, w // 8, 8)); Z = torch.einsum("ncaibk,lk->ncaibl", Z, C); q = u(0, 1) ** 2 * 1.6 * hit(.75) + .05; Q = (JPEG.to(D)[None, None, None, :, None, :] * q[..., None, None] * torch.tensor([1., 2.2, 2.2], device=D)[None, :, None, None, None, None]).clamp(min=.002); Z = torch.round(Z / Q) * Q
    y = torch.einsum("ij,ncaibk->ncajbk", C, Z); y = torch.einsum("ncajbk,kl->ncajbl", y, C).reshape(n, 3, h, w).roll((-dy, -dx), (2, 3)); x = torch.einsum("ij,njhw->nihw", torch.linalg.inv(T.cpu()).to(D), y); s = hit(.2) * u(0, 1.2); x = x + s * (x - F.avg_pool2d(x, 3, 1, 1, count_include_pad=False)); return x.clamp(0, 1) * box


def turned(x, l, g=None):
    """mirror, upside down, quarter turns: pictures and labels together (a mirrored neck keeps its low E side, so nothing else changes)"""
    a, b, c = (float(v) for v in torch.rand(3, generator=g))
    if a < .5: x, l = x.flip(2), l.flip(3)
    if b < .12: x, l = x.flip(1), l.flip(2)
    if c < .2: k = 1 if c < .1 else 3; x, l = torch.rot90(x, k, (1, 2)), torch.rot90(l, k, (2, 3))
    return x, l


# --- learning ----------------------------------------------------------------------------------------------------------

def loss(o, l):
    """o: the network's maps, l: boardsynth's labels"""
    o, l = o.float(), l.float(); m, n, v, wire, dot, nut, seen, skip = l.unbind(1); keep = 1 - skip; inn = (m > .2).float(); bce = F.binary_cross_entropy_with_logits
    area = (bce(o[:, 0], m, reduction="none") * keep * (1 + 3 * m)).mean((1, 2)) * 4; p = o[:, 0].sigmoid() * keep; dice = 1 - (2 * (p * m).sum((1, 2)) + 8) / (p.sum((1, 2)) + (m * keep).sum((1, 2)) + 8)
    w = inn * (.35 + .65 * seen) * keep; w = w / w.sum((1, 2), keepdim=True).clamp(min=25); has = (inn.sum((1, 2)) > 8).float().sum().clamp(min=1); f = o[:, 1] * 12; d = (f - n).abs(); lb = o[:, 3].clamp(-2.5, 3)
    fret = (w * (d * torch.exp(-lb) + lb) * torch.exp(.5 * lb.detach())).sum() / has                    # the last factor keeps cells that are sure from drowning the others
    plain = (w * F.smooth_l1_loss(f, n, beta=.3, reduction="none").clamp(max=6)).sum() / has; across = (w * (o[:, 2] - v).abs()).sum() / has
    q = m.shape[-1] - 6; late, soon = (lambda a, k: a.narrow(k, 6, q)), (lambda a, k: a.narrow(k, 0, q)); slope = sum((soon(w, k) * late(inn, k) * ((late(f, k) - soon(f, k)) - (late(n, k) - soon(n, k))).abs().clamp(max=4)).sum() for k in (1, 2)) / has      # how fast the frets go by
    h = (m + .04) * keep; h = h / h.sum((1, 2), keepdim=True); heat = lambda z, t, k: (h * bce(z, t, reduction="none") * (1 + k * t)).sum() / len(o)
    r = dict(mask=area.mean() + dice.mean(), fret=fret, plain=.3 * plain, across=4 * across, slope=.4 * slope, wire=1.5 * heat(o[:, 4], wire, 2), inlay=1.5 * heat(o[:, 5], dot, 6), nut=1.5 * heat(o[:, 6], nut, 6)); return sum(r.values()), {k: q.detach() for k, q in r.items()}


class Draw(torch.utils.data.IterableDataset):
    def __init__(s, photos, many): s.photos, s.many = photos, many
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); torch.set_num_threads(1); y = bs.Synth([w.id if w else 0, int(time.time())], s.photos)
        while True:
            q = [y.sample() for _ in range(s.many)]; yield torch.from_numpy(np.stack([a for a, _ in q])), torch.from_numpy(np.stack([b for _, b in q]))


class Shelf:
    """drawings on the graphics card, used again and again while new ones arrive; waits only when each has been used `reuse` times on average"""
    def __init__(s, dl, size, reuse, D):
        s.D, s.size, s.reuse = D, size, reuse; s.X = torch.zeros(size, bs.SIZE, bs.SIZE, 4, dtype=torch.uint8, device=D); s.L = torch.zeros(size, 8, bs.SIZE // bs.STEP, bs.SIZE // bs.STEP, dtype=torch.float16, device=D); s.n = s.got = s.used = 0; s.q = queue.Queue(32); s.new = []; s.err = None; threading.Thread(target=s.feed, args=(dl,), daemon=True).start()
    def feed(s, dl):
        try:
            for b in dl: s.q.put(b)
        except BaseException as e: s.err = e; s.q.put(None)
    def add(s, b):
        if b is None: raise RuntimeError("drawing stopped") from s.err
        for i in range(0, len(b[0]), s.size): x, l = b[0][i:i + s.size], b[1][i:i + s.size]; at = (torch.arange(len(x)) + s.got) % s.size; s.X[at.to(s.D)] = x.to(s.D, non_blocking=True); s.L[at.to(s.D)] = l.to(s.D, non_blocking=True); s.got += len(x); s.n = min(s.size, s.got); s.new = (s.new + at.tolist())[-s.size:]
    def take(s, k):
        t = time.time()
        while True:
            try: s.add(s.q.get_nowait()); continue
            except queue.Empty: pass
            if s.got >= min(s.size, 4 * k) and s.used < s.reuse * s.got: break
            s.add(s.q.get())
        a = s.new[:k // 2 + 1]; s.new = s.new[len(a):]; i = torch.tensor(a + np.random.randint(0, s.n, k - len(a)).tolist(), device=s.D); s.used += k; return s.X[i], s.L[i], time.time() - t


def testset(photos, n, seed=777):
    """n drawings that never change (same code, same photographs), a fifth without a neck, dirtied with a fixed die; and for each where its wires really are"""
    y = bs.Synth(seed, photos, guitars=48, uses=12); T = []; g = torch.Generator().manual_seed(seed)
    for i in range(n):
        x, l = y.sample("none" if i % 5 == 4 else "neck"); P = None; q = y.last
        if q["kind"] == "neck":
            G = q["guitar"]; k = np.arange(0, G.nf + 1); X = G.X(k); p, z = q["cam"].see(np.stack([X, 0 * X, 0 * X], 1)); x0, y0, w, h = q["box"]; ok = (z > 0) & (p[:, 0] > x0) & (p[:, 0] < x0 + w) & (p[:, 1] > y0) & (p[:, 1] < y0 + h); P = np.c_[k, p][ok]
        T.append((dirty(torch.from_numpy(x)[None], g)[0].mul(255).round().byte(), torch.from_numpy(l), P))
    return T


native16 = lambda D: D == "cuda" and torch.cuda.is_bf16_supported(including_emulation=False)            # a T4 only pretends to


def check(net, T, D, bsz=16):
    """the numbers that count, on the fixed set"""
    net.eval(); iou, err, whole, slip, found, false, area, big = [], [], [], [], [], [], [], []
    for i in range(0, len(T), bsz):
        b = T[i:i + bsz]
        with torch.inference_mode(), torch.autocast(D, torch.bfloat16 if native16(D) else torch.float16, enabled=D == "cuda"): O = net(torch.stack([q[0] for q in b]).to(D).float() / 255).float().cpu()
        for o, (_, l, P) in zip(O, b):
            r = bn.readable(o); l = l.float().numpy(); m = r["mask"] > .5; B = bn.decode(r)
            if P is None: false.append(B is not None); area.append(m.sum() > 12); continue
            t = l[0] > .5; k = l[7] < .5
            if t.sum() < 10 or len(P) < 4: continue
            iou.append((m & t & k).sum() / max(1, ((m | t) & k).sum())); s = t & (l[6] > .5); err.append(np.abs(r["fret"] - l[1])[s]); found.append(B is not None); big.append(np.median(np.hypot(*np.diff(P[:, 1:], axis=0).T)) > 7)
            if B is None: whole.append(False); continue
            e = B.fret(P[:, 1:])[:, 0] - P[:, 0]; whole.append(np.abs(e).max() < .3); slip.append(abs(np.median(e)) > .6)
    e = np.concatenate([q for q in err if len(q)] or [np.zeros(1)]); r = dict(iou=np.mean(iou), median=np.median(e), p90=np.percentile(e, 90), whole=np.mean(whole), near=np.mean(np.array(whole)[np.array(big, bool)]) if any(big) else 0., found=np.mean(found), slipped=np.mean(slip) if slip else 1., false=np.mean(false), falsearea=np.mean(area)); r = {k: round(float(v), 3) for k, v in r.items()}
    print("   mask IoU %(iou).3f | fret error on open cells: median %(median).3f p90 %(p90).3f | every fret within .3: %(whole).3f of necks (%(near).3f where wires are over 7 pixels apart), found %(found).3f, a fret or more off %(slipped).3f | false alarms %(false).3f (mask %(falsearea).3f)" % r, flush=True); net.train(); return r


def write(q, f): torch.save(q, str(f) + ".part"); os.replace(str(f) + ".part", f)


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("out"); p.add_argument("steps", type=int); p.add_argument("--photos"); p.add_argument("--bs", type=int, default=32); p.add_argument("--lr", type=float, default=1e-3); p.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2))); p.add_argument("--reuse", type=float, default=6.); p.add_argument("--shelf", type=int, default=1200, help="drawings kept on the card, 1.3 MB each")
    p.add_argument("--every", type=int, default=2000); p.add_argument("--first", type=int, default=500); p.add_argument("--val", type=int, default=256); p.add_argument("--init", help="weights to start from"); p.add_argument("--dirt", type=float, default=1.); p.add_argument("--only", type=int, default=0, help="learn N drawings by heart (does it all fit together?)"); p.add_argument("--device"); p.add_argument("--mem", type=float, default=0.); p.add_argument("--fresh", action="store_true", help="do not go on from OUT_last.pt"); p.add_argument("--stop", type=int, default=0, help="save and stop at this step of the plan; the same command goes on later"); a = p.parse_args()
    warnings.filterwarnings("ignore", message=".*lr_scheduler.step.*"); D = a.device or ("cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"); torch.manual_seed(int(time.time())); torch.set_float32_matmul_precision("high"); torch.backends.cudnn.benchmark = True; out = OUTDIR / a.out; out.parent.mkdir(parents=True, exist_ok=True); last = Path(f"{out}_last.pt")
    if a.mem: (torch.cuda if D == "cuda" else torch.mps).set_per_process_memory_fraction(a.mem)
    net = (bn.load(a.init, D) if a.init else bn.make().to(D)).train(); fmt = torch.channels_last if D == "cuda" else torch.preserve_format; net = net.to(memory_format=fmt); print("%.2f M parameters on" % (sum(q.numel() for q in net.parameters()) / 1e6), D, flush=True)
    body = [q for k, q in net.named_parameters() if k.startswith("body.")]; rest = [q for k, q in net.named_parameters() if not k.startswith("body.")]; groups = [dict(params=[q for q in P if (q.ndim > 1) == big], lr=a.lr * f, weight_decay=.02 * big) for P, f in ((body, .3), (rest, 1.)) for big in (True, False)]; opt = torch.optim.AdamW(groups, a.lr, betas=(.9, .98), fused=D == "cuda"); sch = torch.optim.lr_scheduler.OneCycleLR(opt, [q["lr"] for q in groups], a.steps, pct_start=min(.3, max(.03, 500 / a.steps)), div_factor=20, final_div_factor=50)
    ema = {k: v.detach().clone() for k, v in net.state_dict().items()}; b16 = native16(D); scaler = torch.amp.GradScaler(D, enabled=D == "cuda" and not b16); start = 0; best = -1.
    if last.exists() and not a.fresh and not a.only:
        q = torch.load(last, map_location=D, weights_only=True); net.load_state_dict(q["net"]); ema = q["ema"]; opt.load_state_dict(q["opt"]); sch.load_state_dict(q["sch"]); scaler.load_state_dict(q["scaler"]) if q["scaler"] else None; start, best = q["step"], q["best"]; print("going on from step", start, flush=True)
        if q["steps"] != a.steps: raise SystemExit(f"that run was planned for {q['steps']} steps: give the same number, or --fresh")
    t0 = time.time(); T = testset(a.photos, a.val) if not a.only else []; print(len(T), "test drawings in %.0f s" % (time.time() - t0), flush=True)
    if a.only:
        y = bs.Synth(5, a.photos); q = [y.sample("none" if i % 8 == 7 else "neck") for i in range(a.only)]; X, L_ = torch.from_numpy(np.stack([z[0] for z in q])).to(D), torch.from_numpy(np.stack([z[1] for z in q])).to(D); shelf = None; y = bs.Synth(5, a.photos)
        for i in range(a.only):
            x, l = y.sample("none" if i % 8 == 7 else "neck"); z = y.last; P = None
            if z["kind"] == "neck": G = z["guitar"]; k = np.arange(0, G.nf + 1); p_, d = z["cam"].see(np.stack([G.X(k), 0. * k, 0. * k], 1)); x0, y0, w, h = z["box"]; ok = (d > 0) & (p_[:, 0] > x0) & (p_[:, 0] < x0 + w) & (p_[:, 1] > y0) & (p_[:, 1] < y0 + h); P = np.c_[k, p_][ok]
            T.append((torch.from_numpy(x[..., :3]).permute(2, 0, 1), torch.from_numpy(l), P))
    else: shelf = Shelf(torch.utils.data.DataLoader(Draw(a.photos, 8), batch_size=None, num_workers=a.workers, prefetch_factor=2 if a.workers else None, persistent_workers=a.workers > 0, pin_memory=D == "cuda"), a.shelf, a.reuse, D)
    H = []; t0 = time.time(); wait = 0.; bad = 0
    for i in range(start + 1, a.steps + 1):
        if shelf: x, l, w = shelf.take(a.bs); wait += w
        else: j = torch.randint(0, a.only, (min(a.bs, a.only),), device=D); x, l = X[j], L_[j]
        with torch.no_grad(): x, l = turned(x, l) if shelf else (x, l); x = dirty(x, much=a.dirt); x = x.contiguous(memory_format=fmt) if D == "cuda" else x
        with torch.autocast(D if D != "mps" else "cpu", torch.bfloat16 if b16 else torch.float16, enabled=D == "cuda"): o = net(x)
        z, each = loss(o, l); opt.zero_grad(set_to_none=True); scaler.scale(z).backward(); scaler.unscale_(opt); g = float(torch.nn.utils.clip_grad_norm_(net.parameters(), 10.)); z = float(z.detach())
        if not math.isfinite(z) or (not math.isfinite(g) and not scaler.is_enabled()):
            bad += 1; print(f"step {i}: loss {z}, gradient {g}: step skipped", flush=True); scaler.update() if scaler.is_enabled() else None
            if bad > 5: raise SystemExit("STOPPED (error): the loss is no number any more. Start again (it goes on from the last checkpoint) with a lower --lr and --fresh --init OUT_<step>.pt")
            continue
        bad = 0; scaler.step(opt); scaler.update(); sch.step(); H.append([z, g, *torch.stack(list(each.values())).tolist()])
        with torch.no_grad():
            k = min(.9995, i / (i + 30)); v = net.state_dict(); fl = [n for n in ema if ema[n].is_floating_point()]; torch._foreach_lerp_([ema[n] for n in fl], [v[n] for n in fl], 1 - k)
            for n in ema:
                if not ema[n].is_floating_point(): ema[n].copy_(v[n])
        if i in (10, 50) or i % 100 == 0 or i == a.steps:
            m = np.mean(H[-100:], 0); H = H[-100:]; mem = torch.cuda.max_memory_allocated() / 2 ** 30 if D == "cuda" else torch.mps.driver_allocated_memory() / 2 ** 30 if D == "mps" else 0; print(i, "loss %.3f" % m[0], " ".join("%s %.3f" % q for q in zip(each, m[2:])), "| gradient %.1f | %.3f s/step, %.0f%% waiting" % (m[1], (time.time() - t0) / (i - start), 100 * wait / (time.time() - t0)), "| %.1f GB" % mem, "| each drawing used %.1f times" % (shelf.used / max(1, shelf.got)) if shelf else "", flush=True)
        if D == "mps" and i % 20 == 0: torch.mps.empty_cache()
        if i % a.every == 0 or i in (a.first, a.steps, a.stop):
            now = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); r = check(net, T, D)
            if not a.only or i == a.steps: bn.save(net, f"{out}_{i}.pt.part", step=i, score=r); os.replace(f"{out}_{i}.pt.part", f"{out}_{i}.pt")
            if r["whole"] - r["false"] * .5 > best and not a.only: best = r["whole"] - r["false"] * .5; bn.save(net, f"{out}_best.pt.part", step=i, score=r); os.replace(f"{out}_best.pt.part", f"{out}_best.pt"); print("   best so far", flush=True)
            net.load_state_dict(now); net.train()
            if not a.only: write(dict(net=net.state_dict(), ema=ema, opt=opt.state_dict(), sch=sch.state_dict(), scaler=scaler.state_dict(), step=i, steps=a.steps, best=best), last); print("   saved step", i, flush=True)
            if i == a.stop: break
    os._exit(0) if shelf else None                                                                       # the drawing processes never end by themselves
