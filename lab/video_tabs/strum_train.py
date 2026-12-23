"""Fine-tune the listeners on strums, starting from today's weights: the big ears (g3_5000, f1_5000) and TabNet (t2, t1, t3). Runs on CUDA, smoke tests on the Mac.
python strum_train.py big OUT STEPS 'SET=share'... --init guitar-gaps.pth --delta g3_5000.delta.pt [--hold 'SET'...]
python strum_train.py tab OUT STEPS 'SET=share'... --init t2_10000.pt [--tone 3]          colab/strum.sh runs it all in order, unattended

WHY. The listeners know chords by habit. Notes of voicings common in the old lessons are heard .94, of rare ones .82, the low E .78 against .29 (EGDB's held-out pieces).
The same recorded low E is heard .97 inside a barre chord and .38 when other open strings drone against frets high up. The old lessons hold 974 voicings in all.
The strummer (video_tabs/strummer.py) plays any voicing a hand can hold, about 7,400 different ones in 20,000 chords.

BEFORE ANY TRAINING, 2026-12-23: what will count. Measured on the Mac with all five listeners and today's decision step, new weights in place of the old:
    python strum_dev.py hear NEW --big gs.pth,fs.pth --tab t2s.pt        python strum_dev.py score now NEW --by
today:  egdb strums F .925 amp, .899 split, low E in strums of 5-6 .66 / .67 | egdb lines .874 / .843 | gen (new voicings, other guitars and amp) .944 clean .836 crunch .764 gain
        old: gt amp .875, mix .877, hg .795, killshot .855, reflections .869, zeher .902, avivi .799 | real barre chords .92-1.00
SUCCESS, all of it:  low E in egdb strums at least .76, amp and split    and   egdb strums F up by .008 on the mean of the two    and   gen up by .04 on the mean of its three
        and no harm:  egdb lines not down more than .004, the mean of `old` not more than .004, no single gt group more than .010, real not more than .005
FAILURE:  gen goes up but the low E in egdb strums gains less than .04: they learned the strummer, not the guitar. Then nothing is adopted, whatever gen says.
Between the two: only those of the five networks are adopted whose exchange alone passes "no harm". The exam is read once, only after success, with one final choice.
While training, each network alone: STOPS by itself when EGDB's held-out pieces fall by more than .006, or those without strums by more than .008 (first look at step 200).

OUTCOME, 2026-12-24: FAILURE by the limits above, nothing adopted. Both big ears retrained (gs_1500, fs_1500; each alone gained on new voicings, .80 -> .85 and to .83), judged with today's TabNet:
        low E in egdb strums .66 -> .69 amp, .67 -> .70 split (at least .76 was asked, under .04 gained is failure); egdb strums F .925 -> .928 and .900 -> .902 (+.008 asked).
        They learned the strummer more than the guitar. The three TabNets were not retrained: the machine was lost, and what they could add does not close that gap.

WHAT IS KEPT FROM EARLIER ROUNDS (colab/README.md): batch norms frozen, no half precision in the recurrent layers, low learning rate, an early check. Old material is
60 % of every batch. The loss on held lessons is printed by set: strums must fall, the old ones must not rise.
Rows of kind 9 and 8 (strum_audit.py is not sure of the label there) are left out of the loss, by pitch and string."""
import os, sys, glob, json, time, math, argparse, warnings, numpy as np, torch, torch.nn.functional as F
from pathlib import Path
from video_tabs import big, tabnet as tn
from video_tabs.notes import DATA, OPEN
from train_big import Data, J
import train_tab as tt
UNSURE, AGAIN = 9, 8


def quick(ref, est, tol=.08):
    """notes.match for whole pitches, without comparing every pair"""
    by = {}; P = []; a, b, o = set(), set(), []
    for j, e in enumerate(est): by.setdefault(e["midi"], []).append(j)
    for i, r in enumerate(ref): P += [(abs(r["t"] - est[j]["t"]), i, j) for j in by.get(r["midi"], ()) if abs(r["t"] - est[j]["t"]) <= tol]
    for d, i, j in sorted(P):
        if i not in a and j not in b: a.add(i); b.add(j); o.append((i, j))
    return o


class Lessons(Data):
    """train_big's takes, plus: rows of kind 9 and 8 are not notes but places where the label is not trusted; and every take knows which set it is from"""
    def __init__(s, pats, sec):
        super().__init__(pats, sec); s.names = [p.split("=")[0] for p in pats]; n = []
        for k, p in enumerate(pats): n += [k] * sum(1 for _ in s._kept(p.split("=")[0]))
        s.src = np.array(n); empty = [p for k, p in enumerate(pats) if k not in n]
        if len(empty) == len(pats): raise SystemExit(f"no lessons under {DATA / 'synth'} for {empty}")
        if empty: print("NOTHING THERE YET for", empty, flush=True)
        assert len(s.src) == len(s.S), (len(s.src), len(s.S))
    def _kept(s, p):
        for f in sorted(glob.glob(str(DATA / "synth" / p / "labels.npz"))):
            z = np.load(f); n = len(np.load(Path(f).parent / "audio.npy", mmap_mode="r")); K = z["kept"] if "kept" in z.files else None
            for i in range(n):
                k = K[i] if K is not None else np.zeros(60)
                if not np.median(np.where(k > 90, 0, k)) < -14: yield i
    def pick(s, r): return int(r.choice(len(s.S), p=s.P))
    def one(s, r):
        """for the big ears: sound, onset, note, and what counts of each [T, 88]"""
        i = s.pick(r); A, nt, k = s.S[i]; T0 = len(A) / 22050; a = r.uniform(0, T0 - s.sec - .05); c0 = int(a * 22050); a = c0 / 22050; y = np.asarray(A[c0:c0 + int(s.sec * 22050) + 64], "float32") / 32000
        from scipy.signal import resample_poly
        y = resample_poly(y, 320, 441)[:s.n].astype("float32"); y = np.pad(y, (0, s.n - len(y))); y /= np.abs(y).max() + 1e-4; y *= 10 ** (r.uniform(-6, 3) / 20) * (1 if r.random() < .5 else r.choice([-1, 1]))
        T = s.n // big.HOP + 1; O, N = np.zeros((T, 88), "float32"), np.zeros((T, 88), "float32"); f = np.arange(T) / big.FPS; g = k[np.minimum(((f + a) * 2).astype(int), len(k) - 1)]; WO = np.repeat((g >= -15).astype("float32")[:, None], 88, 1); WN = WO.copy(); X, Y = WO.copy(), WN.copy()
        for t, off, st, m, kind, b, v in nt:
            m = int(m) - 21; t -= a; off -= a
            if kind == 4 or not 0 <= m < 88 or off < 0 or t > s.sec: continue
            c = int(round(t * big.FPS))
            if kind in (UNSURE, AGAIN):
                X[max(0, c - 6):max(0, c + 9), m] = 0
                if kind == UNSURE: Y[max(0, c - 3):max(0, int(off * big.FPS) + 5), m] = 0
                continue
            q = np.arange(max(0, c - J), min(T, c + J + 1)); O[q, m] = np.maximum(O[q, m], np.clip(1 - np.abs(f[q] - t) * big.FPS / J, 0, 1)); N[max(0, c):max(0, int(off * big.FPS)), m] = 1
        return y, O, N, np.where(O > 0, WO, X), np.where(N > 0, WN, Y), np.int64(s.src[i])
    def batch(s, r, bs): return [np.stack(x) for x in zip(*[s.one(r) for _ in range(bs)])]


class TabLessons(Lessons):
    """the same for TabNet: sound, onset, note, string, pick, and what counts of onset, note [T, 88] and pick [T, 6] (a string that is not known is -1)"""
    def __init__(s, pats, sec): super().__init__(pats, sec); s.K = int(round(sec * tn.FPS)); s.loud = {}
    def one(s, r):
        i = s.pick(r); A, q, k = s.S[i]; n = s.K * tn.HOP; l = s.loud.get(i) or s.loud.setdefault(i, tn.loud(np.asarray(A, "float32") / 32000, n)); a = int(r.integers(0, max(1, len(A) - n))); y = np.asarray(A[a:a + n], "float32") / 32000 / l; y = np.pad(y, (0, n - len(y))); a = a / tn.SR; T = s.K + 1
        u = np.isin(q[:, 4], (UNSURE, AGAIN)); O, N, S, P = tt.targets(q[~u], a, T); g = k[np.minimum(((np.arange(T) / tn.FPS + a) * 2).astype(int), len(k) - 1)]; w = (g >= -15).astype("float32"); X, Y, Z = np.ones((T, 88), "float32"), np.ones((T, 88), "float32"), np.ones((T, 6), "float32")
        for t, off, st, m, kind, b, v in q[u]:
            t, off, m, st = (t - a) * tn.FPS, (off - a) * tn.FPS, int(m) - 21, int(st)
            if off < 0 or t > T + 5 or not 0 <= m < 88: continue
            c = int(round(t)); h = slice(max(0, c - 5), max(0, c + 8)); X[h, m] = 0
            if st >= 0: Z[h, st] = 0
            if kind == UNSURE:
                h = slice(max(0, c - 3), max(0, int(off) + 5)); Y[h, m] = 0
                if st >= 0: S[h, st] = np.where(S[h, st] == 0, -1, S[h, st])
        return y, O, N, S, P, w, np.where(O > 0, 1, X), np.where(N > 0, 1, Y), np.where(P > 0, 1, Z), np.int64(s.src[i])


class Loader(torch.utils.data.IterableDataset):
    def __init__(s, kind, sets, sec, bs): s.a = (kind, sets, sec, bs)
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); r = np.random.default_rng([w.id if w else 0, int(time.time())]); kind, sets, sec, bs = s.a; import io, contextlib
        while True:  # look again now and then: lessons may still be arriving
            with contextlib.nullcontext() if not w or w.id == 0 else contextlib.redirect_stdout(io.StringIO()): d = (Lessons if kind == "big" else TabLessons)(sets, sec)
            for _ in range(200): yield [torch.from_numpy(np.asarray(z)) for z in d.batch(r, bs)]


# ---------------------------------------------------------------- losses, each per take so that they can be told apart by set

def big_loss(net, y, O, N, WO, WN):
    with torch.no_grad(): b = len(y); d = y.device; x = net.mel(y); e = F.interpolate(torch.randn(b, 1, 8, device=d) * 3.5, 229, mode="linear", align_corners=True); x = torch.maximum(x + e, x.amax((1, 2), keepdim=True) - torch.rand(b, 1, 1, device=d) * 45 - 55 + torch.randn_like(x) * 2)
    with torch.autocast(d.type, torch.bfloat16, enabled=d.type == "cuda"): on, fr = net(mel=x)
    T = min(on.shape[1], O.shape[1]); f = lambda p, t, w: F.binary_cross_entropy(p[:, :T].float().clamp(1e-6, 1 - 1e-6), t[:, :T], reduction="none").mul(w[:, :T]).mean((1, 2)); return f(on, O, WO) * 1.6 + f(fr, N, WN) * .5


def tab_loss(net, y, O, N, S, P, W, X, Y, Z, aug=1.):
    """train_tab.loss with masks per pitch and string"""
    d = y.device; quiet = torch.rand(len(y), device=d) < .1
    with torch.autocast(d.type, torch.bfloat16, enabled=d.type == "cuda"): o = net(y, aug)
    w = W / W.mean().clamp(min=1e-3); mean = lambda x: (x * w).mean(1); bce = lambda x, y, k: F.binary_cross_entropy_with_logits(x, y, pos_weight=torch.tensor(k, device=d), reduction="none"); n, T = S.shape[:2]
    on, fr = mean((bce(o["onset"], O, tn.LEAN) * X).sum(-1)), mean((bce(o["note"], N, 1.) * Y).sum(-1)); L = o["string"].log_softmax(-1); know = S >= 0; st = -L.gather(3, S.clamp(min=0)[..., None])[..., 0]; st = mean((st * know).sum(-1)); pk = mean((bce(o["pick"], P, tn.LEAN) * Z).sum(-1)); op = torch.tensor(OPEN, device=d)
    row = torch.arange(88, device=d)[None] + 21 - op[:, None]; has = (row >= 0) & (row <= tn.FRETS); Q = L[..., 1:].gather(3, row.clamp(0, tn.FRETS).expand(n, T, -1, -1)).masked_fill(~has, -1e4); G = Q.logsumexp(2); play = S > 0; m = (S - 1 + op - 21).clamp(0, 87); wh = (G.gather(2, m) - L.gather(3, S.clamp(min=0)[..., None])[..., 0]) * play; wh = (wh * w[..., None]).sum((1, 2)) / play.sum((1, 2)).clamp(min=1)
    return on + .4 * fr + .5 * st + .7 * pk + .5 * wh


def fixed(kind, sets, sec, n=16):
    """the same lessons every time, none of them trained on: {set: batch}"""
    return {p: [torch.from_numpy(np.asarray(z)) for z in (Lessons if kind == "big" else TabLessons)([p], sec).batch(np.random.default_rng(1), n)][:-1] for p in sets}


@torch.no_grad()
def exam_loss(net, kind, B, D, bs=8):
    """mean loss on fixed(): no dropout, the same noise every time"""
    net.eval(); o = {}; keep = torch.get_rng_state()
    for p, z in B.items():
        v = []; torch.manual_seed(3)
        for i in range(0, len(z[0]), bs): q = [x[i:i + bs].to(D) for x in z]; v += (big_loss(net, *q) if kind == "big" else tab_loss(net, *q, aug=0.)).float().cpu().tolist()
        o[p] = float(np.mean(v))
    torch.set_rng_state(keep); return o


# ---------------------------------------------------------------- checks

def devset(quicker=False):
    """[(group, name, sound, sr, notes, span)]: EGDB's held-out pieces through three amps each (the yardstick of all rounds so far), and the strum test set as far as it is there"""
    import egdb, train_gpu, strum_dev; o = []
    if egdb.D.exists() and (egdb.D / "audio_Mesa").exists() and not quicker: o += [("egdb", a, y, 44100, r, sp) for a, y, r, sp in train_gpu.devset()]
    for f in sorted(strum_dev.O.glob("*.flac")):
        if f.stem.split("_")[0] in ("real", "gen") and not f.stem.endswith("split"): y, sr, r, sp = strum_dev.clip(f.stem); o.append((f.stem.split("_")[0], f.stem, y, sr, r, sp))
    return o[::6] if quicker else o


def check(net, kind, dev, bars=None):
    """F by group over a few bars; at the bar that is best for egdb: recall of the strings in strums of five and six, high e .. low E, and precision there"""
    net.eval(); bars = bars or ((.2, .3, .4, .5) if kind == "big" else (.3, .4, .5, .6)); R = {b: {} for b in bars}; Z = {b: {} for b in bars}; lone = {b: [] for b in bars}
    for g, k, y, sr, r, sp in dev:
        with torch.no_grad(): p = big.posteriors(net, y, sr) if kind == "big" else tn.posteriors(net, y if sr == tn.SR else __import__("librosa").resample(np.asarray(y, "float32"), orig_sr=sr, target_sr=tn.SR), tn.SR)
        rf = [n for n in r if sp[0] <= n["t"] <= sp[1]]; t = np.array([n["t"] for n in rf]); s = np.array([(np.abs(t - x) < .05).sum() for x in t])
        for b in bars:
            e = [n for n in (big.decode(p, b) if kind == "big" else tn.decode(p, b)) if sp[0] <= n["t"] <= sp[1]]; m = quick(rf, e); hit = {i for i, _ in m}; R[b].setdefault(g, []).append(2 * len(m) / max(1, len(rf) + len(e))); z = Z[b].setdefault(g, np.zeros((7, 2)))
            if g == "egdb" and (s <= 2).mean() > .9: lone[b].append(R[b][g][-1])
            for i, n in enumerate(rf):
                if s[i] >= 5: z[n["string"]] += (1, i in hit)
            te = np.array([n["t"] for n in e]); ok = {j for _, j in m}; z[6] += (sum((np.abs(te - x) < .05).sum() >= 5 for x in te), sum((np.abs(te - n["t"]) < .05).sum() >= 5 and j in ok for j, n in enumerate(e)))
    f = lambda b, g: float(np.mean(R[b].get(g, [np.nan]))); yard = "egdb" if "egdb" in R[bars[0]] else next(iter(R[bars[0]]), None)
    if yard is None: return {}
    b = max(bars, key=lambda b: f(b, yard)); out = dict(bar=b, lone=float(np.mean(lone[b])) if lone[b] else float("nan"), **{g: f(b, g) for g in R[b]}, low={g: float(z[5, 1] / max(1, z[5, 0])) for g, z in Z[b].items()}, all={g: float(z[:6, 1].sum() / max(1, z[:6, 0].sum())) for g, z in Z[b].items()})
    print("   bar", b, " ".join("%s %.3f" % (g, f(b, g)) for g in R[b]), "| egdb without strums %.3f" % out["lone"], flush=True)
    for g, z in Z[b].items(): print("      %-5s strums of 5-6: recall by string, high e .. low E " % g, " ".join("%.2f" % (y / x) if x else " - " for x, y in z[:6]), "| precision %.2f" % (z[6, 1] / max(1, z[6, 0])), flush=True)
    return out


def bad(now, then):
    """what may not happen: the old yardstick falls by more than .006, or its pieces without strums by more than .008"""
    return [w for w, k, d in (("egdb", "egdb", .006), ("egdb without strums", "lone", .008)) if k in now and now[k] == now[k] and now[k] < then[k] - d]


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("kind", choices=["big", "tab"]); p.add_argument("out"); p.add_argument("steps", type=int); p.add_argument("sets", nargs="+"); p.add_argument("--init", required=True); p.add_argument("--delta"); p.add_argument("--lr", type=float); p.add_argument("--bs", type=int, default=24); p.add_argument("--sec", type=float, default=8.); p.add_argument("--first", type=int, default=200); p.add_argument("--every", type=int, default=500)
    p.add_argument("--workers", type=int, default=8); p.add_argument("--hold", nargs="*", default=[], help="sets nothing is learned from: their loss is shown at every check"); p.add_argument("--device"); p.add_argument("--dev", default="full", choices=["full", "few", "none"]); p.add_argument("--tone", type=float, default=1.); p.add_argument("--ema", type=float, default=.998); p.add_argument("--minutes", type=float, default=0., help="stop after so long, with the last check done and saved"); p.add_argument("--go-on", action="store_true", help="do not stop when the old yardstick falls"); a = p.parse_args(); warnings.filterwarnings("ignore")
    D = a.device or ("cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"); a.lr = a.lr or dict(big=5e-5, tab=2e-4)[a.kind]; torch.manual_seed(int(time.time())); torch.set_float32_matmul_precision("high"); torch.backends.cudnn.benchmark = True; mem = lambda: torch.cuda.max_memory_allocated() / 2**30 if D == "cuda" else torch.mps.driver_allocated_memory() / 2**30 if D == "mps" else 0
    if a.kind == "big":
        net = big.load(a.init, D)
        if a.delta: s = net.state_dict(); s.update({k: v.float().to(D) if v.is_floating_point() else v.to(D) for k, v in torch.load(a.delta, map_location="cpu", weights_only=True).items()}); net.load_state_dict(s)
        for m in (net.velocity_model, net.reg_offset_model): m.requires_grad_(False)
    else: net = tn.load(a.init, D); net.cfg["sec"] = a.sec; net.front.tone = a.tone
    def settle():
        net.train()
        if a.kind == "big":
            net.velocity_model.eval(); net.reg_offset_model.eval()
            for m in net.modules():  # left free they drifted by up to 400 % and the network forgot (colab/README.md)
                if isinstance(m, (torch.nn.BatchNorm2d, torch.nn.BatchNorm1d)): m.eval()
    P = [q for q in net.parameters() if q.requires_grad]; opt = torch.optim.AdamW([dict(params=[q for q in P if q.ndim > 1]), dict(params=[q for q in P if q.ndim < 2], weight_decay=0.)], a.lr, weight_decay=.02, betas=(.9, .98) if a.kind == "tab" else (.9, .999), fused=D == "cuda"); sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, a.steps, pct_start=max(.05, min(.3, 100 / a.steps)), div_factor=10); ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    names = [s.split("=")[0] for s in a.sets]; dl = iter(torch.utils.data.DataLoader(Loader(a.kind, a.sets, a.sec, a.bs), batch_size=None, num_workers=a.workers, pin_memory=D == "cuda", **(dict(prefetch_factor=4, persistent_workers=True) if a.workers else {}))); dev = [] if a.dev == "none" else devset(a.dev == "few"); print("%s from %s, %.1f M parameters learn, lr %g, %d x %g s, %d test clips, %s" % (a.out, a.init, sum(q.numel() for q in P) / 1e6, a.lr, a.bs, a.sec, len(dev), D), flush=True)
    H = fixed(a.kind, a.hold, a.sec); h0 = exam_loss(net, a.kind, H, D); start = check(net, a.kind, dev) if dev else {}; start["held lessons"] = h0; log = DATA / f"models/{a.out}.json"; hist = {"0": start}; settle(); guard = tt.Guard(); part = {n: [] for n in names}; seen = {n: [] for n in names}; t0 = time.time(); wait = 0.
    for i in range(1, a.steps + 1):
        t = time.time(); *z, src = next(dl); wait += time.time() - t
        while True:
            try: q = [x[:a.bs].to(D, non_blocking=True) for x in z]; each = big_loss(net, *q) if a.kind == "big" else tab_loss(net, *q); l = each.mean(); opt.zero_grad(set_to_none=True); l.backward(); break
            except torch.OutOfMemoryError:  # nobody is watching: go on with fewer takes a step
                if a.bs <= 4: raise
                each = l = q = None; opt.zero_grad(set_to_none=True); D == "cuda" and torch.cuda.empty_cache(); a.bs = max(4, a.bs * 3 // 4); print("not enough memory: from now on", a.bs, "takes a step", flush=True)
        g = torch.nn.utils.clip_grad_norm_(P, 1.)
        if guard(i, float(l.detach()), float(g)): opt.step()
        sch.step(); each = each.detach().float().cpu()
        for x, k in zip(each.tolist(), src[:len(each)].tolist()): part[names[k]].append(x)
        with torch.no_grad():
            k = min(a.ema, i / (i + 20)); v = net.state_dict()
            for n in ema: ema[n].lerp_(v[n], 1 - k) if ema[n].is_floating_point() else ema[n].copy_(v[n])
        over = a.minutes and time.time() - t0 > a.minutes * 60
        if i in (10, 50) or i % 100 == 0 or i == a.steps or over:
            for n in names: seen[n].append(float(np.mean(part[n])) if part[n] else float("nan")); part[n] = []
            print(i, "loss by set:", " ".join("%s %.4f (%.4f at first)" % (n, seen[n][-1], seen[n][0]) for n in names), "| %.2f s/step, %.0f %% waiting, %.1f GB" % ((time.time() - t0) / i, 100 * wait / (time.time() - t0), mem()), flush=True)
        if i in (a.first, a.steps) or i % a.every == 0 or over:
            keep = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); now = check(net, a.kind, dev) if dev else {}; now["held lessons"] = h = exam_loss(net, a.kind, H, D); H and print("   loss on held lessons:", " ".join("%s %.4f (%.4f before)" % (n, h[n], h0[n]) for n in h), flush=True); hist[str(i)] = now; log.write_text(json.dumps(hist)); f = DATA / f"models/{a.out}_{i}.{'pth' if a.kind == 'big' else 'pt'}"
            torch.save({k: v.cpu() for k, v in ema.items()}, f) if a.kind == "big" else tn.save(net, f, step=i, score=now); print("   saved", f, flush=True); w = bad(now, start) if dev else []
            if w and not a.go_on: print("STOPPED at", i, ": worse than at the start on", w, flush=True); sys.exit(3)
            net.load_state_dict(keep); settle()
        if over: break
    print("DONE", a.out, flush=True)
