"""The camera teaches the ear. Where a neck is surely numbered, the hand and the heard pitch say on which string a note was played; those labels
teach TabNet's string side on real guitars, amps and phones. Two parts: `ways` turns a seen hand into chances per string (never asking the
ear's own opinion), `Side` is a copy of the top of TabNet that only says strings, learns from cached activations and leaves the notes alone."""
import copy, sys, numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from . import tabnet as tn, watch
from .finger import W
from .notes import OPEN


def ways(ns, see=None, nfret=22, w=None, heat=1.):
    """[n, 6] chances of each string: all ways a hand could play the notes, each counted by what it costs. The same costs as finger.assign,
    which returns only the cheapest way; voice is left out on purpose. A note no string can take gets zeros."""
    w = {**W, **(w or {}), "voice": 0.}; P = np.arange(1, nfret - 2); G = []; o = np.zeros((len(ns), 6))
    for i, n in enumerate(ns):
        if G and n["t"] - ns[G[-1][0]]["t"] < .05: G[-1].append(i)
        else: G.append([i])
    if not G: return o
    mv0 = np.abs(P[:, None] - P[None]); C, K, H, M = [], [], [], []
    for k, g in enumerate(G):
        opts = [[(s, ns[i]["midi"] - OPEN[s]) for s in range(6) if 0 <= ns[i]["midi"] - OPEN[s] <= nfret] for i in g]; cb = [[]]
        for q in opts: cb = [c + [x] for c in cb for x in q if x[0] not in [y[0] for y in c if y]] or [c + [None] for c in cb]
        cb = cb[:400]; c = np.zeros((len(P), len(cb))); vis = see(ns[g[0]]["t"]) if see else None
        for j, z in enumerate(cb):
            for x in z:
                if x is None: c[:, j] += 5; continue
                s, f = x; c[:, j] += w["open"] if f == 0 else w["reach"] * (np.maximum(P - f, 0) + np.maximum(f - P - 3, 0)) + w["high"] * f + .05 * (f - P == 3)
                if vis is not None: c[:, j] += vis[s, f]
            fr = [x[0] for x in z if x]
            if len(fr) > 1: c[:, j] += .3 * (max(fr) - min(fr) + 1 - len(fr))
        C.append(c / heat); K.append(cb)
        if k:
            dt = max(.02, ns[g[0]]["t"] - ns[G[k - 1][0]]["t"]); M.append((w["shift"] * mv0 * min(2., (w["time"] / dt) ** .5) + .25 * (mv0 > 0)) / heat); how = ns[g[0]].get("how", "pick"); h = np.zeros((len(K[k - 1]), len(cb)))
            for a, x in enumerate(K[k - 1]):
                for b, y in enumerate(cb):
                    u, v = [q[0] for q in x if q], [q[0] for q in y if q]
                    if u and v: d = min(abs(p - q) for p in u for q in v); h[a, b] = w["hop"] * d + (w["slur"] if how in ("slide", "hammer", "pull") and d else 0)
            H.append(h / heat)
    e = lambda x: np.exp(-(x - x.min())); f = [e(C[0])]; b = [np.ones_like(C[-1])]
    for k in range(1, len(G)): x = np.exp(-M[k - 1]).T @ (f[-1] @ np.exp(-H[k - 1])) * e(C[k]); f.append(x / x.max())
    for k in range(len(G) - 1, 0, -1): x = np.exp(-M[k - 1]) @ (b[-1] * e(C[k])) @ np.exp(-H[k - 1]).T; b.append(x / x.max())
    for g, z, x, y in zip(G, K, f, b[::-1]):
        q = (x * y).sum(0); q = q / q.sum()
        for j, c in enumerate(z):
            for i, v in zip(g, c):
                if v: o[i, v[0]] += q[j]
    return o


def reach(ns, hand, slack=1.5, fps=watch.FPS):
    """per note: how many strings hold its pitch under the hand (an open string counts too), nan where no hand was seen"""
    o = np.full(len(ns), np.nan)
    for i, n in enumerate(ns):
        j = int(round((n["t"] + .03) * fps))
        if j < len(hand) and np.isfinite(hand[j]).all(): f = n["midi"] - np.array(OPEN); o[i] = ((f == 0) | ((f >= max(1, hand[j, 0] - slack)) & (f <= hand[j, 1] + slack))).sum()
    return o


def seen(d, n):
    """[n] was the hand itself found within .2 s of each frame of this camera, rather than guessed from its neighbours"""
    h = np.array([len(x) > 0 for x in d["joints"]] + [False] * max(0, n - len(d["joints"])))[:n]; return np.convolve(h, np.ones(5), "same") > 0


# ---- the string side of TabNet, apart from the rest

def windows(y, sr, sec=8., shift=0.):
    """[N, W * HOP] overlapping windows cut and levelled exactly as tabnet.posteriors does, the frames where they start, and the frames of the whole clip.
    shift: semitones up (and faster), all strings alike, like a capo"""
    y = np.asarray(y, "float32"); y = y.mean(1) if y.ndim == 2 else y
    if shift: from scipy.signal import resample; y = resample(y, int(len(y) / 2 ** (shift / 12))).astype("float32")
    if sr != tn.SR: import librosa; y = librosa.resample(y, orig_sr=sr, target_sr=tn.SR)
    y = y / (np.abs(y).max() + 1e-9); T = len(y) // tn.HOP + 1; y = np.pad(y, (0, -len(y) % tn.HOP)); K = len(y) // tn.HOP; w = min(K, int(round(sec * tn.FPS))); y = y / tn.loud(y, w * tn.HOP)
    at = sorted({*range(0, K - w, max(1, w // 2)), K - w}); return np.stack([y[a * tn.HOP:(a + w) * tn.HOP] for a in at]), np.array(at), T


@torch.no_grad()
def below(net, x, depth, aug=0.):
    """what the string side needs from the frozen rest: the state after `depth` attention layers [N, T, dim] and what the picture of the sound says about each string and fret [N, T, 6, FRETS + 1]"""
    c = net.norm(net.body(net.down(net.fine(net.inp(net.front(x.float(), aug)))))); n, _, T, _ = c.shape; z = net.into(net.flat(c).float().transpose(1, 2).flatten(2)); r = net.rot(T, x.device); k = z
    for i, l in enumerate(net.layers):
        z = l(z, r); k = z if i + 1 == depth else k
    b = net.back(net.last(z)).view(n, T, 16, tn.PITCHES).transpose(1, 2); q = net.near(F.gelu(net.mix(torch.cat([c, b], 1)))).float(); return k, q[:, 2:].permute(0, 2, 1, 3).gather(3, net.row.expand(n, T, -1, -1))


class Side(nn.Module):
    """copies of the attention layers from `depth` on and of the two heads that say strings; starts as TabNet itself and hears exactly the same"""
    def __init__(s, net, depth=3):
        super().__init__(); s.depth = depth; s.d, s.h = net.cfg["dim"], net.cfg["heads"]; s.layers = copy.deepcopy(net.layers[depth:]); s.last, s.hand, s.pick = copy.deepcopy(net.last), copy.deepcopy(net.hand), copy.deepcopy(net.pick)
    def rot(s, T, dev): k = s.d // s.h // 2; t = torch.arange(T, device=dev).float()[:, None] * 10000. ** (-torch.arange(k, device=dev).float() / k); return t.cos(), t.sin()
    def forward(s, z, loc):
        """logits: string [N, T, 6, FRETS + 2], pick [N, T, 6]"""
        r = s.rot(z.shape[1], z.device)
        for l in s.layers: z = l(z, r)
        z = s.last(z); return s.hand(z).view(*z.shape[:2], 6, tn.FRETS + 2) + F.pad(loc, (1, 0)), s.pick(z)


def stitch(S, P, at, T):
    """one clip from its windows, as tabnet.posteriors does: dict(string, pick) of chances"""
    W = S.shape[1] - 1; w = np.arange(W + 1); w = np.minimum(1, np.minimum(w, w[::-1]) / tn.FPS + .02).astype("float32"); K = at[-1] + W; Z = np.zeros(K + 1, "float32"); a_, b_ = np.zeros((K + 1, *S.shape[2:]), "float32"), np.zeros((K + 1, 6), "float32")
    for i, a in enumerate(at): Z[a:a + W + 1] += w; a_[a:a + W + 1] += S[i] * w[:, None, None]; b_[a:a + W + 1] += P[i] * w[:, None]
    return dict(string=(a_ / Z[:, None, None])[:T], pick=(b_ / Z[:, None])[:T])


def told(S, P, f, m, k, frames=30):
    """the string chances of given notes, as tabnet.strings reads them, so that they can be learned: S [N, T, 6, .] and P [N, T, 6] logits; for note j: window k, frame f (float), pitch m, lasting n frames.
    returns [notes, 6] chances and which strings have the pitch"""
    n = len(f[0]); t, ln = f; dev = S.device; op = torch.tensor(OPEN, device=dev); fr = m[:, None] - op[None]; can = (fr >= 0) & (fr <= tn.FRETS); T = S.shape[1]; c = t.round().long()
    i = c[:, None] + 1 + torch.arange(frames, device=dev)[None]; ok = ((i < T) & (torch.arange(frames, device=dev)[None] < ln[:, None])).float(); i = i.clamp(max=T - 1); L = S.softmax(-1)
    v = L[k[:, None, None], i[:, :, None], torch.arange(6, device=dev)[None, None], (fr.clamp(0, tn.FRETS) + 1)[:, None]]; v = (v * ok[..., None]).sum(1) / ok.sum(1).clamp(min=1)[:, None]
    j = c[:, None] + torch.arange(-3, 4, device=dev)[None]; g = (1 - .1 * (j - t[:, None]).abs()).clamp(min=0) * ((j >= 0) & (j < T)); p = (P.sigmoid()[k[:, None], j.clamp(0, T - 1)] * g[..., None]).amax(1)
    o = (v * (.3 + .7 * p) + .01) * can; return o / o.sum(1, keepdim=True).clamp(min=1e-6), can


def posteriors(net, side, y, sr, batch=2):
    """dict(string, pick) for a whole clip, heard by the taught side; the rest of `net` stays as it is"""
    X, at, T = windows(y, sr, net.cfg["sec"]); d = next(net.parameters()).device; S, P = [], []
    with torch.no_grad():
        for b in range(0, len(X), batch): s, p = side(*below(net, torch.from_numpy(X[b:b + batch]).to(d), side.depth)); S.append(s.softmax(-1).cpu().numpy()); P.append(p.sigmoid().cpu().numpy()); d.type == "mps" and torch.mps.empty_cache()
    return stitch(np.concatenate(S), np.concatenate(P), at, T)


def print_of(net):
    """a fingerprint of the model a string side was taught on: on another one it gives strings nobody has judged"""
    import hashlib; h = hashlib.md5(); [h.update(v.detach().float().cpu().numpy().round(3).tobytes()) for k, v in sorted(net.state_dict().items()) if v.is_floating_point() and k.startswith("layers.0")]; return h.hexdigest()[:12]


def save(side, path, **k): torch.save(dict(side={n: v.detach().cpu().half() for n, v in side.state_dict().items()}, depth=side.depth, **k), path)


def load(path, net):
    m = torch.load(path, map_location="cpu", weights_only=True)
    if m.get("base") != print_of(net): print(f"NOTE: {path} was taught on another model than the one it now sits on: teach it again (exp_teach.py) and judge the strings", file=sys.stderr, flush=True)
    s = Side(net, m["depth"]); s.load_state_dict({k: v.float() for k, v in m["side"].items()}); return s.eval().to(next(net.parameters()).device)


# ---- the small way: how much to believe the sound, what players' habits say about a pitch, one bias per string and region

def weighed(voice, midi, table):
    """[n, 6] log chances: the ear's opinion corrected by what the camera saw on other reels. voice: hear.voices' log chances, table: data/teach/habit.npz (weights, habit, bias, region)"""
    v, m = np.asarray(voice, float).reshape(-1, 6), np.asarray(midi, int); f = m[:, None] - np.array(OPEN)[None]; can = (f >= 0) & (f <= tn.FRETS); v = np.where(can & (v > np.log(.0201)), v, np.log(.02)); a, b = table["weights"]; h = table["habit"][m]; h = np.log(h / h.sum(1, keepdims=True))
    z = np.where(can, a * v + b * h + table["bias"][table["region"][m]], -99.); z = z - z.max(1, keepdims=True); return np.maximum(z - np.log(np.exp(z).sum(1, keepdims=True)), -6.)
