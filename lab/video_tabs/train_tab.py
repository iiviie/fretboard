"""Train TabNet on a CUDA machine that other jobs use too (also runs on the Mac, for smoke tests).
python train_tab.py OUT STEPS SETS... [--bs 24 --sec 8 --lr 8e-4 --every 1000 --first 300 --workers 4 --init X.pt --part all|heads|strings]
OUT is a name in data/models, or a whole path. SETS are folders under data/synth, "b/*" or "b/*=2" (twice the share). Checks on EGDB's held-out pieces through real amps, or on --dev b/000:8 (first 8 takes)."""
import io, glob, math, time, zipfile, argparse, contextlib, warnings, numpy as np, torch, torch.nn.functional as F
from video_tabs import tabnet as tn
from video_tabs.notes import DATA, OPEN, score
from train_big import Data
J = 3; HI = np.array(OPEN) + tn.FRETS


def audible(q):
    """label rows that can be heard: no dead notes, none cut off before or right after they start (real.py strums chords shorter than their roll)"""
    return q[(q[:, 4] != 4) & (q[:, 1] - q[:, 0] > .02)]


def standard(q):
    """no note below the open string it is written on: neither tuned down nor shifted there, as far as the notes can tell"""
    q = audible(q); return bool((q[:, 3] >= np.array(OPEN)[q[:, 2].astype(int)]).all())


def targets(q, a, T):
    """What the network should say for T frames from second a on: onset and note [T, 88], string [T, 6] (0 silent, fret + 1, -1 off the neck), pick [T, 6].
    Takes were shifted by up to 3 semitones and guitars tuned down: the string is true all the same, and a fret means midi - open string here as in decode()."""
    O, N, S, P = np.zeros((T, 88), "float32"), np.zeros((T, 88), "float32"), np.zeros((T, 6), "int64"), np.zeros((T, 6), "float32"); f = np.arange(T); end = {}
    q = audible(q); q = q[(q[:, 3] >= 21) & (q[:, 3] <= 108)]; q = q[np.argsort(q[:, 0], kind="stable")[::-1]]
    for t, off, s, m in q[:, :4]:  # last first: a string stops sounding what it had when it is struck again
        s, m = int(s), int(m); off = min(off, end.get(s, 1e9)); end[s] = t; t = (t - a) * tn.FPS; off = (off - a) * tn.FPS
        if off < 0 or t > T + J: continue
        c = int(round(t)); i = f[max(0, c - J):max(0, c + J + 1)]; v = np.clip(1 - np.abs(i - t) / J, 0, 1); O[i, m - 21] = np.maximum(O[i, m - 21], v); P[i, s] = np.maximum(P[i, s], v); i = slice(max(0, c), max(0, c + 1, int(round(off)))); N[i, m - 21] = 1; S[i, s] = m - OPEN[s] + 1 if OPEN[s] <= m <= HI[s] else -1
    return O, N, S, P


class Takes(Data):
    """train_big's takes and shares, cut for this network"""
    def __init__(s, pats, sec, only=0):
        super().__init__(pats, sec)
        if not s.S: raise SystemExit(f"no takes found for {pats} under {DATA / 'synth'}")
        if only: s.S, s.P = s.S[:only], s.P[:only] / s.P[:only].sum()
        s.K = int(round(sec * tn.FPS)); s.loud = {}
    def one(s, r):
        i = r.choice(len(s.S), p=s.P); A, q, k = s.S[i]; n = s.K * tn.HOP; l = s.loud.get(i) or s.loud.setdefault(i, tn.loud(np.asarray(A, "float32") / 32000, n)); a = int(r.integers(0, max(1, len(A) - n))); y = np.asarray(A[a:a + n], "float32") / 32000 / l; y = np.pad(y, (0, n - len(y))); a = a / tn.SR; T = s.K + 1
        g = k[np.minimum(((np.arange(T) / tn.FPS + a) * 2).astype(int), len(k) - 1)]; return y, *targets(q, a, T), (g >= -15).astype("float32")  # where the separator threw the guitar away there is nothing to learn
    def batch(s, r, bs): return [torch.from_numpy(np.stack(x)) for x in zip(*[s.one(r) for _ in range(bs)])]


class Loader(torch.utils.data.IterableDataset):
    """batches for ever; looks every few minutes whether new takes have arrived"""
    def __init__(s, sets, sec, bs, only=0, again=240): s.a = (sets, sec, only); s.bs, s.again = bs, again
    def names(s): return sorted(f for p in s.a[0] for f in glob.glob(str(DATA / "synth" / p.split("=")[0] / "labels.npz")))
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); w = w.id if w else 0; r = np.random.default_rng([w, int(time.time())]); d, had = None, None
        while True:
            now = s.names()
            if now != had:
                try:
                    with contextlib.nullcontext() if w == 0 else contextlib.redirect_stdout(io.StringIO()): d = Takes(*s.a); had = now
                except (OSError, EOFError, ValueError, KeyError, zipfile.BadZipFile) as e:  # a shard still being written: next time
                    print("reading takes:", repr(e)[:200], "- keeping what there was" if d else "- trying again", flush=True)
                    if d is None: time.sleep(20); continue
            t = time.time()
            while time.time() - t < s.again: yield d.batch(r, s.bs)


def rest(y, O, N, S, P, W, share=.2):
    """Some takes pause, for a second or (three in ten of them) for the whole crop: what is left there is another take 28-55 dB down, and nobody plays. The shards hardly ever pause, stems do."""
    n, T = O.shape[:2]; u = torch.rand(4, n, 1, device=y.device); l = .15 + 1.2 * u[0]; a = u[1] * (1 - l).clamp(min=0); f = torch.linspace(0, 1, T, device=y.device); m = (u[2] < share) & (f >= a) & (f <= a + l); k = ~m[..., None]
    g = F.interpolate(m[:, None].float(), y.shape[1], mode="linear", align_corners=True)[:, 0]; return y * (1 - g) + y.roll(1, 0) * g * 10 ** (-(28 + 27 * u[3]) / 20), O * k, N * k, S * k, P * k, torch.where(m, 1., W)


def loss(o, O, N, S, P, W, part="all"):
    """per frame that counts: pitches that start and ring, what each string sounds, when it is struck, and which string a sounding pitch is on"""
    w = W / W.mean().clamp(min=1e-3); mean = lambda x: (x * w).mean(); bce = lambda x, y, k: F.binary_cross_entropy_with_logits(x, y, pos_weight=torch.tensor(k, device=x.device), reduction="none"); n, T = S.shape[:2]
    on, fr = mean(bce(o["onset"], O, tn.LEAN).sum(-1)), mean(bce(o["note"], N, 1.).sum(-1)); L = o["string"].log_softmax(-1); know = S >= 0
    st = -L.gather(3, S.clamp(min=0)[..., None])[..., 0]; st = mean((st * know).sum(-1)); pk = mean(bce(o["pick"], P, tn.LEAN).sum(-1))
    row = torch.arange(88, device=S.device)[None] + 21 - torch.tensor(OPEN, device=S.device)[:, None]; has = (row >= 0) & (row <= tn.FRETS)                    # the same pitch on every string that has it
    Q = L[..., 1:].gather(3, row.clamp(0, tn.FRETS).expand(n, T, -1, -1)).masked_fill(~has, -1e4); Z = Q.logsumexp(2); play = S > 0; m = (S - 1 + torch.tensor(OPEN, device=S.device) - 21).clamp(0, 87); wh = (Z.gather(2, m) - L.gather(3, S.clamp(min=0)[..., None])[..., 0]) * play; wh = (wh * w[..., None]).sum() / play.sum().clamp(min=1)
    l = dict(onset=on, note=.4 * fr, string=.5 * st, pick=.7 * pk, which=.5 * wh)
    if part == "strings": l.pop("onset"), l.pop("note")
    return sum(l.values()), {k: v.detach() for k, v in l.items()}


def devset(what):
    """[(group, sound at 22.05 kHz, notes, span)]: "SET:n" the first n takes of a set, "egdb" the held-out pieces, each through three of the six amps"""
    if what == "none": return []
    if what != "egdb":
        p, n = what.split(":"); d = DATA / "synth" / p; z = np.load(d / "labels.npz"); A = np.load(d / "audio.npy", mmap_mode="r"); o = []
        for i in range(int(n)):
            q = z["notes"][z["take"] == i]; k = standard(q); q = audible(q); q = q[q[:, 0] < A.shape[1] / tn.SR - .05]
            if len(q): o.append(("takes" if k else "tuned-down takes", np.asarray(A[i], "float32") / 32000, [dict(t=float(x[0]), off=float(x[1]), midi=int(x[3]), string=int(x[2])) for x in q], None))
        return o
    import egdb, train_gpu; from scipy.signal import resample_poly
    if not egdb.D.exists(): raise SystemExit(f"EGDB is not at {egdb.D}: fetch it, or check on takes with --dev SET:n, or --dev none")
    return [(a, resample_poly(y, 1, 2).astype("float32"), r, sp) for a, y, r, sp in train_gpu.devset()]


def check(net, dev, ths=(.2, .3, .4, .5, .6, .7)):
    """note: right pitch within 80 ms. string: share of those on the right string. tab: right pitch on the right string. given: right strings when told the notes"""
    net.eval(); R = {t: {} for t in ths}; G = {}; f = lambda x: round(float(np.mean(x)), 3)
    for g, y, r, sp in dev:
        p = tn.posteriors(net, y, tn.SR); G.setdefault(g, []).append(np.mean(tn.strings(p, r).argmax(1) == [n["string"] for n in r]))
        for t in ths: s = score(r, tn.decode(p, t), span=sp); R[t].setdefault(g, []).append((s["note"]["f"], s["string_acc"], s["tab"]["f"]))
    if not dev: return {}
    A = {t: np.mean([np.mean(v, 0) for v in x.values()], 0) for t, x in R.items()}; b = max(A, key=lambda t: A[t][0]); print("   note F by bar", {t: f(A[t][0]) for t in ths}, flush=True)
    print("   best bar", b, "note %.3f string %.3f tab %.3f given %.3f" % (*A[b], np.mean([np.mean(v) for v in G.values()])), {g: "%.3f %.3f %.3f %.3f" % (*np.mean(v, 0), np.mean(G[g])) for g, v in R[b].items()}, flush=True); return dict(bar=b, note=f(A[b][0]), string=f(A[b][1]), tab=f(A[b][2]), given=f([np.mean(v) for v in G.values()]))


def learns(net, part):
    """all: everything. heads: what comes after the attention. strings: only what says strings (the pitch maps stay exactly as they are)"""
    keep = dict(all=[""], heads=["back", "mix", "near", "far", "hand", "pick"], strings=["hand", "pick"])[part]
    for n, q in net.named_parameters(): q.requires_grad_(any(n.startswith(k) for k in keep))
    return [q for q in net.parameters() if q.requires_grad]


class Guard:
    """stops the run when the loss is not a number five steps running, or stays at three times its best"""
    def __init__(s): s.bad = 0; s.slow = None; s.best = 1e9
    def __call__(s, i, l, g):
        if not (math.isfinite(l) and math.isfinite(g)):
            s.bad += 1; print(f"step {i}: loss {l}, gradient {g}, step skipped", flush=True)
            if s.bad >= 5: raise SystemExit(f"STOPPED (error) at step {i}: loss or gradient not finite 5 steps running. The last checkpoint is good; start again from it (--init) with a lower --lr")
            return False
        s.bad = 0; s.slow = l if s.slow is None else .98 * s.slow + .02 * l; s.best = min(s.best, s.slow) if i > 50 else s.best
        if i > 200 and s.slow > 3 * s.best: raise SystemExit(f"STOPPED (error) at step {i}: loss {s.slow:.3f} is three times its best {s.best:.3f}, training diverged. Start again from an earlier checkpoint (--init) with a lower --lr")
        return True


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("out"); p.add_argument("steps", type=int); p.add_argument("sets", nargs="+"); p.add_argument("--bs", type=int, default=24); p.add_argument("--sec", type=float, default=8.); p.add_argument("--lr", type=float, default=8e-4); p.add_argument("--every", type=int, default=1000); p.add_argument("--first", type=int, default=300)
    p.add_argument("--workers", type=int, default=4); p.add_argument("--init"); p.add_argument("--part", default="all", choices=["all", "heads", "strings"]); p.add_argument("--aug", type=float, default=1., help="0 off, 1 as designed"); p.add_argument("--tone", type=float, default=1., help="how far takes differ in tone; over 1 also bright to dark"); p.add_argument("--dev", default="egdb", help="egdb, SET:n or none"); p.add_argument("--only", type=int, default=0, help="only the first N takes (overfit test)")
    p.add_argument("--dim", type=int, default=320); p.add_argument("--layers", type=int, default=5); p.add_argument("--ch", default="32,80"); p.add_argument("--drop", type=float, default=.1); p.add_argument("--mem", type=float, default=0., help="largest share of the GPU's memory this job may take"); p.add_argument("--device"); a = p.parse_args()
    warnings.filterwarnings("ignore", message=".*lr_scheduler.step.*"); D = a.device or ("cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"); torch.manual_seed(int(time.time()) if a.init else 0); torch.set_float32_matmul_precision("high"); torch.backends.cudnn.benchmark = True
    if a.mem: (torch.cuda if D == "cuda" else torch.mps).set_per_process_memory_fraction(a.mem)
    if a.init: net = tn.load(a.init, D); net.cfg["sec"] = a.sec; print("from", a.init, net.cfg)
    else: net = tn.TabNet(dim=a.dim, layers=a.layers, ch=tuple(map(int, a.ch.split(","))), drop=a.drop, sec=a.sec).to(D)
    P = learns(net, a.part); print("%.2f M parameters, %.2f M learn," % (sum(q.numel() for q in net.parameters()) / 1e6, sum(q.numel() for q in P) / 1e6), D, flush=True)
    opt = torch.optim.AdamW([dict(params=[q for q in P if q.ndim > 1]), dict(params=[q for q in P if q.ndim < 2], weight_decay=0.)], a.lr, weight_decay=.02, betas=(.9, .98), fused=D == "cuda"); sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, a.steps, pct_start=min(.3, max(.05, 200 / a.steps)), div_factor=20); ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    dl = iter(torch.utils.data.DataLoader(Loader(a.sets, a.sec, a.bs, a.only), batch_size=None, num_workers=a.workers, pin_memory=D == "cuda", **(dict(prefetch_factor=4, persistent_workers=True) if a.workers else {}))); dev = devset(a.dev); print(len(dev), "dev clips", flush=True); out = DATA / "models" / a.out; out.parent.mkdir(parents=True, exist_ok=True); guard = Guard(); L = []; t0 = time.time(); wait = busy = 0.
    if a.init and dev: check(net, dev)
    net.train(); t0 = time.time()
    net.front.tone = a.tone
    for i in range(1, a.steps + 1):
        t = time.time(); y, *y_ = (z.to(D, non_blocking=True) for z in next(dl)); wait += time.time() - t
        if a.aug: y, *y_ = rest(y, *y_, share=.2 * a.aug)
        with torch.autocast(D, torch.bfloat16, enabled=D == "cuda"): o = net(y, a.aug)
        l, each = loss(o, *y_, part=a.part); opt.zero_grad(set_to_none=True); l.backward(); g = torch.nn.utils.clip_grad_norm_(P, 1.); fine = guard(i, float(l.detach()), float(g))
        if fine:
            opt.step(); L.append([float(l.detach()), float(g), *torch.stack(list(each.values())).tolist()])
            with torch.no_grad(): torch._foreach_lerp_(list(ema.values()), list(net.state_dict().values()), 1 - min(.999, i / (i + 20)))
        sch.step(); busy += time.time() - t
        if i in (10, 50) or i % 100 == 0 or i == a.steps:
            m = np.mean(L[-50:] or [[np.nan] * 7], 0); mem = torch.cuda.max_memory_allocated() / 2**30 if D == "cuda" else torch.mps.driver_allocated_memory() / 2**30 if D == "mps" else 0
            print(i, "loss %.4f" % m[0], " ".join("%s %.3f" % z for z in zip(each, m[2:])), "| gradient %.1f," % m[1], "%.2f s/step, %.0f%% waiting for data, %.1f GB" % (busy / i, 100 * wait / busy, mem), flush=True); L = L[-50:]
        if D == "mps" and i % 50 == 0: torch.mps.empty_cache()
        if i % a.every == 0 or i in (a.first, a.steps):
            now = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); r = check(net, dev); f = f"{out}_{i}.pt"; tn.save(net, f, step=i, score=r); print("   saved", f, flush=True); net.load_state_dict(now); net.train()
