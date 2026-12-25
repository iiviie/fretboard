"""TabNet: hears an electric guitar and says for every 11.6 ms and each of the six strings whether it is struck and which fret sounds,
plus which pitches start and which ring. Overtones stacked on top of each other, a few convolutions that keep every semitone apart, then
attention over the whole window: what one string sounded like a second ago says where the hand is now.

22.05 kHz in, 86.13 frames a second out. Strings count from the high e (0) to the low E (5); class 0 of a string is silence, class f + 1 fret f.
"""
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from .notes import OPEN
from .ear import resample
SR, HOP, FRETS = 22050, 256, 22
FPS = SR / HOP
B, LOW, PITCHES, BINS = 3, 28, 72, 288                    # bins a semitone; E1; pitches looked at (E1-D#7); spectrum E1-10.4 kHz
HARM = (.5, 1, 2, 3, 4, 5, 7, 10)
WINS = ((8192, 8192), (3072, 8192), (1024, 4096))         # long: which pitch and how stiff the string; short: when
FLOOR = -4.                                               # -80 dB, spectra are in units of 20 dB
LEAN = 2.                                                 # the losses count a start this many times as much as its absence, see chance()
CFG = dict(dim=320, layers=5, heads=8, ch=(32, 80), drop=.1, sec=8.)


def fbank(nfft):
    """[nfft/2+1, BINS] triangles on a log-frequency axis, at least one FFT bin wide; a steady tone reads the same at every pitch"""
    f = np.arange(nfft // 2 + 1) * SR / nfft; c = 440 * 2 ** ((LOW + (np.arange(BINS) - (B - 1) / 2) / B - 69) / 12); w = np.maximum(c * (2 ** (1 / (12 * B)) - 1), SR / nfft)
    return torch.tensor(np.maximum(0, 1 - np.abs(f[:, None] - c[None]) / w[None]).astype("float32"))


def loud(y, n):
    """Loudness of a whole clip (peak 1): of its loudest stretch of n samples, the blocks' RMS there, 95th percentile. The network wants sound divided by this,
    in training and in use: one number per clip, or a pause is turned up until what the separator left in it sounds like a guitar."""
    y = torch.as_tensor(y); r = y[:len(y) // HOP * HOP].reshape(-1, HOP).square().mean(-1).sqrt(); n = min(len(r), n // HOP); return float(torch.quantile(torch.cat([r.unfold(0, n, max(1, n // 2)), r[None, -n:]]), .95, dim=1).max().clamp(min=.004))


def chance(x):
    """what a reading of the onset or pick map means: trained with LEAN they overstate, .5 is a chance of 1 in 3"""
    return x / (LEAN - (LEAN - 1) * x)


class Front(nn.Module):
    """sound -> [N, windows * harmonics, T, PITCHES * B]: channel h of row p is the spectrum at h times the pitch p"""
    def __init__(s):
        super().__init__(); s.at = [int(round(12 * B * np.log2(h))) for h in HARM]; s.tone = 1.  # over 1: takes also differ widely in brightness (train_tab.py --tone)
        for i, (w, n) in enumerate(WINS): h = torch.hann_window(w); s.register_buffer(f"w{i}", h / (h.sum() / 2), persistent=False); s.register_buffer(f"m{i}", fbank(n), persistent=False)
    def spectra(s, y):
        o = []
        for i, (w, n) in enumerate(WINS):
            X = torch.stft(y, n, HOP, w, getattr(s, f"w{i}"), center=True, pad_mode="constant", return_complex=True); o.append(torch.log10((X.real.square() + X.imag.square()).transpose(1, 2) @ getattr(s, f"m{i}") + 1e-8) / 2)
        return torch.stack(o, 1)
    def forward(s, y, aug=0.):
        """aug 0..1: gain (half of the takes up to 20 dB down, like a verse before a loud chorus), a smooth random EQ and a noise floor, the same for all windows and overtones"""
        S = s.spectra(y)
        if aug:
            n, d = len(y), y.device; u = lambda: torch.rand(n, 1, 1, 1, device=d); S = S + F.interpolate(torch.randn(n, 1, 8, device=d) * .175 * aug * s.tone, BINS, mode="linear", align_corners=True)[:, :, None] + (s.tone > 1) * .4 * aug * torch.randn(n, 1, 1, 1, device=d) * torch.linspace(-1, 1, BINS, device=d) + torch.randn(n, 1, 1, 1, device=d) * .1 * aug - aug * u() * (u() < .5)
            S = torch.maximum(S, S.amax((1, 2, 3), keepdim=True) - 4 + 1.7 * aug * u() + torch.randn_like(S) * .1)
        lo, hi = -s.at[0], max(0, s.at[-1] + PITCHES * B - BINS); S = F.pad(S.clamp(min=FLOOR), (lo, hi), value=FLOOR) - FLOOR / 2
        return torch.cat([S[..., lo + a:lo + a + PITCHES * B] for a in s.at], 1)


class Res(nn.Module):
    """two convolutions around one norm; `wide` lets octaves and fifths see each other"""
    def __init__(s, c, k=(3, 3), dt=1, wide=0):
        super().__init__(); s.n = nn.GroupNorm(8, c); s.a = nn.Conv2d(c, c, k, padding=(k[0] // 2 * dt, k[1] // 2), dilation=(dt, 1)); s.w = nn.Conv2d(c, c, (1, wide), padding=(0, wide // 2), groups=c) if wide else None
        s.b = nn.Conv2d(c, c, 3, padding=1); nn.init.normal_(s.b.weight, 0, .01); nn.init.zeros_(s.b.bias)
    def forward(s, x): y = F.gelu(s.a(s.n(x))); y = y + s.w(y) if s.w else y; return x + s.b(y)


def turn(x, c, s): a, b = x.chunk(2, -1); return torch.cat([a * c - b * s, a * s + b * c], -1)


class Layer(nn.Module):
    """attention with rotary positions, a short convolution in time, a feed-forward part"""
    def __init__(s, d, h, drop=.1, k=15):
        super().__init__(); s.h, s.p = h, drop; s.n1, s.n2, s.n3 = nn.LayerNorm(d), nn.LayerNorm(d), nn.LayerNorm(d); s.qkv, s.o = nn.Linear(d, 3 * d), nn.Linear(d, d); s.c1, s.dw, s.c2 = nn.Linear(d, 2 * d), nn.Conv1d(d, d, k, padding=k // 2, groups=d), nn.Linear(d, d); s.f1, s.f2 = nn.Linear(d, 4 * d), nn.Linear(4 * d, d)
    def forward(s, x, rot):
        drop = lambda z: F.dropout(z, s.p, s.training); n, T, d = x.shape
        q, k, v = s.qkv(s.n1(x)).view(n, T, 3, s.h, d // s.h).permute(2, 0, 3, 1, 4); z = F.scaled_dot_product_attention(turn(q, *rot), turn(k, *rot), v, dropout_p=s.p if s.training else 0.); x = x + drop(s.o(z.transpose(1, 2).reshape(n, T, d)))
        z = F.glu(s.c1(s.n2(x)), -1); x = x + drop(s.c2(F.silu(s.dw(z.transpose(1, 2)).transpose(1, 2)))); return x + drop(s.f2(drop(F.gelu(s.f1(s.n3(x))))))


class TabNet(nn.Module):
    def __init__(s, **cfg):
        super().__init__(); s.cfg = {**CFG, **cfg}; d, h = s.cfg["dim"], s.cfg["heads"]; a, b = s.cfg["ch"]; s.front = Front()
        s.inp = nn.Conv2d(len(WINS) * len(HARM), a, (3, 7), padding=(1, 3)); s.fine = nn.Sequential(Res(a, (3, 5)), Res(a, (3, 5)))
        s.down = nn.Conv2d(a, b, (3, B), stride=(1, B), padding=(1, 0)); s.body = nn.Sequential(Res(b), Res(b, wide=25), Res(b, dt=2), Res(b, wide=25)); s.norm = nn.GroupNorm(8, b)
        s.flat = nn.Conv2d(b, 16, 1); s.into = nn.Linear(16 * PITCHES, d); s.layers = nn.ModuleList(Layer(d, h, s.cfg["drop"]) for _ in range(s.cfg["layers"])); s.last = nn.LayerNorm(d)
        s.back = nn.Linear(d, 16 * PITCHES); s.mix = nn.Conv2d(b + 16, 64, (3, 1), padding=(1, 0)); s.near = nn.Conv2d(64, 8, 1); s.far = nn.Linear(d, 2 * 88); s.hand = nn.Linear(d, 6 * (FRETS + 2)); s.pick = nn.Linear(d, 6)
        s.register_buffer("row", torch.tensor([[o + f - LOW for f in range(FRETS + 1)] for o in OPEN]), persistent=False)       # where on the pitch axis each fret of each string lies
        for m, v in ((s.near, 0), (s.far, 0), (s.hand, 0), (s.pick, -4)): nn.init.normal_(m.weight, 0, .01); nn.init.constant_(m.bias, v)
        with torch.no_grad():  # start from "nothing sounds"
            for i, v in enumerate((-5, -4)): s.near.bias[i] = v; e = s.far.bias[88 * i:88 * i + 88]; e[:LOW - 21] = v; e[LOW - 21 + PITCHES:] = v
            s.hand.bias.view(6, -1)[:, 0] = 5
    def rot(s, T, dev):
        k = s.cfg["dim"] // s.cfg["heads"] // 2; t = torch.arange(T, device=dev).float()[:, None] * 10000. ** (-torch.arange(k, device=dev).float() / k); return t.cos(), t.sin()
    def forward(s, y, aug=0., S=None, depth=None):
        """y: sound divided by its clip's loud(), or S: what front() made of it. dict of logits: onset [N, T, 88] and note [N, T, 88] from MIDI 21, string [N, T, 6, 24], pick [N, T, 6].
        depth: also what the string side needs (teach.py): the state after that many attention layers [N, T, dim] and what the picture of the sound says about each string and fret [N, T, 6, FRETS + 1]"""
        d = (y if S is None else S).device; full = lambda: torch.autocast(d.type, enabled=False)                          # half precision is for the convolutions only
        with full(), torch.no_grad(): x = s.front(y.float(), aug) if S is None else S
        x = s.norm(s.body(s.down(s.fine(s.inp(x))))); z = s.flat(x); n, _, T, _ = z.shape
        with full():
            z = s.into(z.float().transpose(1, 2).flatten(2)); r = s.rot(T, d); k = z
            for i, l in enumerate(s.layers): z = l(z, r); k = z if i + 1 == depth else k
            z = s.last(z); c = s.back(z).view(n, T, 16, PITCHES).transpose(1, 2)
        q = F.gelu(s.mix(torch.cat([x, c.to(x.dtype)], 1)))
        with full():
            q = s.near(q.float()); on, fr = (F.pad(q[:, i], (LOW - 21, 88 - PITCHES - LOW + 21)) + g for i, g in enumerate(s.far(z).chunk(2, -1)))
            loc = q[:, 2:].permute(0, 2, 1, 3).gather(3, s.row.expand(n, T, -1, -1)); return dict(onset=on, note=fr, string=s.hand(z).view(n, T, 6, FRETS + 2) + F.pad(loc, (1, 0)), pick=s.pick(z), **({} if depth is None else dict(state=k, loc=loc)))


def save(net, path, state=None, **k):
    """weights in half precision with the sizes needed to rebuild the network"""
    torch.save(dict(net={n: v.detach().cpu().half() if v.is_floating_point() else v.cpu() for n, v in (state or net.state_dict()).items()}, cfg=net.cfg, **k), path)


def load(path, dev="cpu"):
    m = torch.load(path, map_location="cpu", weights_only=True); net = TabNet(**m["cfg"]); net.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in m["net"].items()}); return net.eval().to(dev)


@torch.no_grad()
def together(nets, y, sr, side=None, sec=None, batch=2):
    """posteriors() of several networks at one go: they look at the same spectra. side: the taught string side of the first (teach.py), which then says its string and pick"""
    y = np.asarray(y, "float32"); y = resample(y.mean(1) if y.ndim == 2 else y, sr, SR)
    y = y / (np.abs(y).max() + 1e-9); T = len(y) // HOP + 1; y = np.pad(y, (0, -len(y) % HOP)); K = len(y) // HOP; W = min(K, int(round((sec or nets[0].cfg["sec"]) * FPS))); d = next(nets[0].parameters()).device; O = [{} for _ in nets]
    w = np.arange(W + 1); w = np.minimum(1, np.minimum(w, w[::-1]) / FPS + .02).astype("float32"); y = y / loud(y, W * HOP); at = sorted({*range(0, K - W, max(1, W // 2)), K - W}); Z = np.zeros(K + 1, "float32")
    for b in range(0, len(at), batch):
        x = torch.from_numpy(np.stack([y[a * HOP:(a + W) * HOP] for a in at[b:b + batch]])).to(d); S = nets[0].front(x) if len(nets) > 1 else None
        for a in at[b:b + batch]: Z[a:a + W + 1] += w
        for o, net in zip(O, nets):
            with torch.autocast(d.type, torch.bfloat16, enabled=d.type == "cuda"): r = net(x) if S is None and side is None else net(x, S=S, depth=side.depth if side is not None and o is O[0] else None)
            if "state" in r: r["string"], r["pick"] = side(r.pop("state"), r.pop("loc"))
            for k, v in r.items():
                v = (v.softmax(-1) if k == "string" else v.sigmoid()).float().cpu().numpy(); q = o.setdefault(k, np.zeros((K + 1, *v.shape[2:]), "float32"))
                for i, a in enumerate(at[b:b + batch]): q[a:a + W + 1] += v[i] * w.reshape(-1, *[1] * (v.ndim - 2))
    if d.type == "mps": del x, S, r, v; torch.mps.empty_cache()
    return [{k: (v / Z.reshape(-1, *[1] * (v.ndim - 1)))[:T] for k, v in o.items()} for o in O]


def posteriors(net, y, sr, sec=None, batch=2):
    """a whole clip in overlapping windows: dict of chances, onset and note [T, 88], string [T, 6, 24], pick [T, 6]; frame i is at i / FPS seconds"""
    return together([net], y, sr, sec=sec, batch=batch)[0]


def can(m):
    """strings that have this pitch; what lies below or above them all belongs to the outer string, tuned down or bent"""
    return [s for s in range(6) if 0 <= m - OPEN[s] <= FRETS] or [5 if m < OPEN[5] else 0]


def heard(p, t, m, off=None, span=.09):
    """[6] how clearly each string takes this pitch just after t (its share of the frames), and [6] how clearly each was struck then"""
    S, P = p["string"], p["pick"]; T = len(S); c = int(round(t * FPS)); a = min(max(c + 1, 0), T - 1); b = min(T, max(a + 2, int(min(off or 1e9, t + span) * FPS) + 1)); v = np.zeros(6)
    for s in can(m):
        if 0 <= m - OPEN[s] <= FRETS: v[s] = S[a:b, s, m - OPEN[s] + 1].mean()
    i = np.arange(max(0, c - 3), min(T, c + 4)); return v, (P[i] * (1 - .1 * np.abs(i - t * FPS))[:, None]).max(0, initial=0)


def place(notes, V, conf):
    """strings for notes struck together: the likeliest way to give each its own string. A string tuned lower than we think takes what no other can. None where there is no string left"""
    from scipy.optimize import linear_sum_assignment
    C = np.full((len(notes), 6), 1e3)
    for i, m in enumerate(notes):
        for s in range(6): C[i, s] = 25 + OPEN[s] - m if 0 < OPEN[s] - m <= 5 else 1e3
        for s in can(m): C[i, s] = -np.log(.004 + V[i, s]) + .01 * abs(m - OPEN[s]) - 2 * np.log(conf[i] + .01)
    i, s = linear_sum_assignment(C); o = [None] * len(notes)
    for a, b in zip(i, s): o[a] = int(b) if C[a, b] < 1e3 else None
    return o


def peaks(X, bar, r=3):
    """frames and columns where X tops everything within r frames (the first one, if equal) and clears the bar"""
    T = len(X); Q = np.pad(X, ((r, r), (0, 0))); u = np.max([Q[r - j:T + r - j] for j in range(1, r + 1)], 0); v = np.max([Q[r + j:T + r + j] for j in range(1, r + 1)], 0); return np.nonzero((X >= bar) & (X > u) & (X >= v))


def decode(p, on=.4, fr=.3, chord=.04):
    """Notes: t, off, midi, string, fret, conf. A peak of the pitch map starts a note, notes struck together share out the strings.
    The pitch map has the last word on the pitch: fret = midi - open string, below 0 or above 22 when the guitar is not tuned as we think."""
    O, N, S, P = (np.asarray(p[k], "float32") for k in ("onset", "note", "string", "pick")); p = dict(string=S, pick=P); T = len(O); X = np.pad(O, ((1, 1), (0, 0))); c = []; out = []; i = 0
    for t, m in zip(*peaks(O, on)):  # between frames: where the two flanks of the triangle meet
        a, b, d = X[t:t + 3, m]; c.append((max(0., float(t + (d - a) / (b - min(a, d) + 1e-9) / 2) / FPS), int(m) + 21, float(b)))
    c.sort()
    while i < len(c):
        j = i
        while j < len(c) and c[j][0] - c[i][0] <= chord: j += 1
        g = c[i:j]; i = j; V = np.stack([v * (.15 + .85 * k) for v, k in (heard(p, t, m) for t, m, _ in g)])
        out += [dict(t=t, midi=m, string=s, conf=q) for (t, m, q), s in zip(g, place([m for _, m, _ in g], V, [q for *_, q in g])) if s is not None]
    # the same pitch on two strings makes one peak: a string that was struck and holds that pitch, but has no note yet, gets its own - if both together
    # were struck more than one and a half times, going by their chances: one strike that could be on either adds up to 1
    H = chance(P)
    for t, s in zip(*peaks(P, max(on, .5))):
        h = S[t + 1:t + 7, s, 1:]; x = float(t / FPS); near = [n for n in out if abs(n["t"] - x) < .05]
        if not len(h) or any(n["string"] == s for n in near): continue
        f = int(h.mean(0).argmax()); m = OPEN[s] + f; twin = max((H[max(0, t - 3):t + 4, n["string"]].max() for n in near if n["midi"] == m), default=0)
        if h[:, f].mean() >= .5 and H[t, s] + twin > 1.5: out.append(dict(t=x, midi=m, string=int(s), conf=float(min(P[t, s], O[max(0, t - 3):t + 4, m - 21].max()))))
    out.sort(key=lambda n: (n["t"], n["string"])); nxt = {}
    for n in reversed(out):  # it rings while its pitch and its string say so, at most until the string is struck again
        s, m, a = n["string"], n["midi"], int(round(n["t"] * FPS)); f = m - OPEN[s]; end = nxt.get(s, T / FPS); stop = max(a + 1, min(T, int(round(end * FPS)))); A = N[a:stop, m - 21]
        if 0 <= f <= FRETS and S[a:a + 8, s, f + 1].max(initial=0) > .3: A = (A + S[a:stop, s, f + 1]) / 2
        q = np.flatnonzero(A[3:] < fr); n.update(off=max(n["t"] + .02, min(end, (a + 3 + int(q[0]) if len(q) else stop) / FPS)), fret=f); nxt[s] = n["t"]
    return out


def share(V):
    """chances of each string for notes that must all lie on different ones: every way to place them counts by its likelihood"""
    n = len(V); A = [{0: 1.}] + [{} for _ in range(n)]; Z = [{} for _ in range(n)] + [None]
    for k in range(n):
        for u, x in A[k].items():
            for s in np.flatnonzero(V[k]):
                if not u >> s & 1: A[k + 1][u | 1 << s] = A[k + 1].get(u | 1 << s, 0) + x * V[k, s]
    Z[n] = {u: 1. for u in A[n]}; o = np.zeros_like(V)
    for k in range(n - 1, -1, -1):
        for u, x in A[k].items():
            for s in np.flatnonzero(V[k]):
                z = Z[k + 1].get(u | 1 << s, 0) * V[k, s] if not u >> s & 1 else 0; Z[k][u] = Z[k].get(u, 0) + z; o[k, s] += x * z
    return o / o.sum(1, keepdims=True) if A[n] else V


def strings(p, notes, chord=.03):
    """[n, 6] chances of each string for notes whose pitch and time are known. Struck together they exclude each other; strings without the pitch get 0"""
    o = np.zeros((len(notes), 6))
    for i, n in enumerate(notes):
        v, k = heard(p, n["t"], n["midi"], n.get("off"), .35); C = can(n["midi"]); o[i, C] = v[C] * (.3 + .7 * k[C]) + .01; o[i] /= o[i].sum()
    K = sorted(range(len(notes)), key=lambda i: notes[i]["t"]); i = 0
    while i < len(K):
        j = i
        while j < len(K) and notes[K[j]]["t"] - notes[K[i]]["t"] <= chord: j += 1
        if 1 < j - i <= 6: o[K[i:j]] = share(o[K[i:j]])
        i = j
    return o
