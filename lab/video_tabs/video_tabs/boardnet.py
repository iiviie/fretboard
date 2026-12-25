"""One picture in, the fretboard out: which pixels are board, and which place of the board each of them is.

    net = boardnet.load("data/models/board.pt")
    b = boardnet.look(net, frame)                     # BGR picture of any size -> Board, or None when no neck is there
    b.at([0, 5, 12], .5)                              # pixels of the nut, the 5th and the 12th wire, half way across
    b.fret(xy)                                        # pixels -> [fret, across]; across 0 is the low E edge, also in mirrored clips
    b.H, b.score, b.sure                              # board millimetres -> pixels; 0..1; how far the next best numbering is behind

The network (ResNet-18 from ImageNet, three layers of attention at 1/32 so that a nut on the left can number a fret on the right, a light
way back up to 1/4) says for every cell: board or not, fret (as s = 1 - 2^(-fret/12)), place across, how unsure, and heat for wires, inlays
and the nut. The decoder is plain arithmetic: a board is flat, so one homography must explain all cells; RANSAC finds it, a robust fit
polishes it, the wires pull it to where they are, inlays and nut have a say in the numbering. Trained by train_board.py on boardsynth.py."""
import math, os, cv2, numpy as np

SIZE, STEP = int(os.environ.get("BOARD_SIZE", 512)), 4     # as in boardsynth.py
SCALE = 648.0                                            # mm, a common guitar; others only stretch the homography
MARKS = (3, 5, 7, 9, 12, 15, 17, 19, 21, 24)
MAPS = ("mask", "fret", "across", "unsure", "wire", "inlay", "nut")
place = lambda n: SCALE * (1 - 2. ** (-np.asarray(n, float) / 12))                                        # fret -> mm from the nut
number = lambda X: -12 * np.log2(np.clip(1 - np.asarray(X, float) / SCALE, .02, 4.))                     # and back
width = lambda X: 43 + 13 * np.clip(np.asarray(X, float), -100, 600) / 485                               # mm across at X


# --- the network ------------------------------------------------------------------------------------------------------

def make(pretrained=True):
    """the untrained network on ImageNet's ResNet-18 (45 MB from download.pytorch.org, kept in torch's cache)"""
    net = _classes()()
    if pretrained:
        import torch; w = torch.hub.load_state_dict_from_url("https://download.pytorch.org/models/resnet18-f37072fd.pth", map_location="cpu", weights_only=True, check_hash=True); w = {k: v for k, v in w.items() if not k.startswith("fc.")}
        miss, extra = net.body.load_state_dict(w, strict=False); assert not extra and all("num_batches" in m for m in miss), (miss, extra)
    return net


def _classes():
    import torch, torch.nn as nn, torch.nn.functional as F

    class Block(nn.Module):
        def __init__(s, a, b, stride=1):
            super().__init__(); s.conv1 = nn.Conv2d(a, b, 3, stride, 1, bias=False); s.bn1 = nn.BatchNorm2d(b); s.conv2 = nn.Conv2d(b, b, 3, 1, 1, bias=False); s.bn2 = nn.BatchNorm2d(b); s.downsample = nn.Sequential(nn.Conv2d(a, b, 1, stride, bias=False), nn.BatchNorm2d(b)) if stride > 1 or a != b else None
        def forward(s, x): y = s.bn2(s.conv2(F.relu(s.bn1(s.conv1(x)), True))); return F.relu(y + (x if s.downsample is None else s.downsample(x)), True)

    class Body(nn.Module):
        """ResNet-18 without its last layer, names as in torchvision so that its weights fit"""
        def __init__(s):
            super().__init__(); s.conv1 = nn.Conv2d(3, 64, 7, 2, 3, bias=False); s.bn1 = nn.BatchNorm2d(64); c = 64
            for i, d in enumerate((64, 128, 256, 512)): setattr(s, f"layer{i + 1}", nn.Sequential(Block(c, d, 1 if i == 0 else 2), Block(d, d))); c = d
        def forward(s, x): x = F.max_pool2d(F.relu(s.bn1(s.conv1(x)), True), 3, 2, 1); a = s.layer1(x); b = s.layer2(a); c = s.layer3(b); return a, b, c, s.layer4(c)

    class Up(nn.Module):
        """twice as large, joined with what the way down saw there"""
        def __init__(s, a, skip, b): super().__init__(); s.a = nn.Sequential(nn.Conv2d(a + skip, b, 3, 1, 1, bias=False), nn.BatchNorm2d(b), nn.ReLU(True), nn.Conv2d(b, b, 3, 1, 1, bias=False), nn.BatchNorm2d(b), nn.ReLU(True))
        def forward(s, x, y): return s.a(torch.cat([F.interpolate(x, size=y.shape[-2:], mode="bilinear", align_corners=False), y], 1))

    class BoardNet(nn.Module):
        def __init__(s, dim=256, layers=3):
            super().__init__(); s.body = Body(); s.thin = nn.Conv2d(512, dim, 1); s.think = nn.ModuleList([nn.TransformerEncoderLayer(dim, 8, dim * 2, .0, "gelu", batch_first=True, norm_first=True) for _ in range(layers)]); s.up = nn.ModuleList([Up(dim, 256, 160), Up(160, 128, 128), Up(128, 64, 96)]); s.out = nn.Sequential(nn.Conv2d(96, 96, 3, 1, 1), nn.ReLU(True), nn.Conv2d(96, len(MAPS), 1)); s.dim = dim
            s.register_buffer("mean", torch.tensor([.485, .456, .406])[None, :, None, None], persistent=False); s.register_buffer("std", torch.tensor([.229, .224, .225])[None, :, None, None], persistent=False)
            with torch.no_grad(): s.out[-1].bias.copy_(torch.tensor([-2.5, .75, .5, .5, -3., -4., -5.])); s.out[-1].weight.mul_(.2)
        def where(s, h, w, x):
            """a fixed wave pattern that tells the attention where each cell lies"""
            k = s.dim // 4; f = torch.exp(torch.arange(k, device=x.device, dtype=torch.float32) * (-math.log(1000.) / k)); y, z = torch.meshgrid(torch.arange(h, device=x.device) * 2. * math.pi / 16, torch.arange(w, device=x.device) * 2. * math.pi / 16, indexing="ij"); return torch.cat([torch.sin(y[..., None] * f), torch.cos(y[..., None] * f), torch.sin(z[..., None] * f), torch.cos(z[..., None] * f)], -1).reshape(1, h * w, -1).to(x.dtype)
        def forward(s, x):
            """x: RGB 0..1, sides a multiple of 32 -> [n, 7, h/4, w/4], see MAPS: logits for mask, wire, inlay, nut; fret in twelfths; log of the expected error in frets"""
            a, b, c, d = s.body((x - s.mean) / s.std); d = s.thin(d); n, _, h, w = d.shape; t = d.flatten(2).transpose(1, 2); t = t + s.where(h, w, t)
            for l in s.think: t = l(t)
            x = t.transpose(1, 2).reshape(n, -1, h, w)
            for u, y in zip(s.up, (c, b, a)): x = u(x, y)
            return s.out(x)
    return BoardNet


def save(net, f, **about):
    """half precision, but for the running statistics: some pass 65,504 and would be stored as infinite, which silences their channels without a word"""
    import torch; w = {k: v.detach().cpu().half() if v.is_floating_point() and "running" not in k else v.detach().cpu() for k, v in net.state_dict().items()}; bad = [k for k, v in w.items() if not torch.isfinite(v.float()).all()]
    if bad: raise ValueError(f"not finite, not saved: {bad}")
    torch.save(dict(weights=w, **about), f)


def load(f, device=None):
    import torch; device = device or ("cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"); q = torch.load(f, map_location="cpu", weights_only=True); bad = {k: int((~torch.isfinite(v)).sum()) for k, v in q["weights"].items() if v.is_floating_point() and not torch.isfinite(v).all()}
    if bad: print(f"NOTE: {f} was damaged when it was saved, channels that are dead: {bad}", file=__import__("sys").stderr, flush=True)
    net = make(False); net.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in q["weights"].items()}); return net.to(device).eval()


def readable(o):
    """what the network says, as numpy maps by name: probabilities, frets, 0..1 across, expected error in frets. o: [7, h, w] tensor or array"""
    o = np.asarray(o.detach().float().cpu() if hasattr(o, "detach") else o, "float32"); p = lambda a: 1 / (1 + np.exp(-np.clip(a, -30, 30))); return dict(mask=p(o[0]), fret=o[1] * 12, across=o[2], unsure=np.exp(np.clip(o[3], -4, 3)), wire=p(o[4]), inlay=p(o[5]), nut=p(o[6]))


# --- from the maps to the board ----------------------------------------------------------------------------------------

class Board:
    """a flat fretboard in the picture. H: board mm (x from the nut, y from the middle, plus is the high e side) -> pixels"""
    def __init__(s, H, score=0., sure=0., about=None): s.H = H / np.linalg.norm(H); s.score, s.sure, s.about = float(score), float(sure), about or {}
    def at(s, n, v=.5): n, v = np.broadcast_arrays(np.asarray(n, float), np.asarray(v, float)); X = place(n).ravel(); q = s.H @ np.stack([X, (v.ravel() - .5) * width(X), np.ones_like(X)]); w = np.where(np.abs(q[2]) < 1e-9, 1e-9, q[2]); return np.where(q[2] > 0, q[:2] / w, np.nan).T.reshape(*n.shape, 2)
    def fret(s, p): p = np.asarray(p, float).reshape(-1, 2); q = np.linalg.inv(s.H) @ np.c_[p, np.ones(len(p))].T; X, Y = q[0] / q[2], q[1] / q[2]; return np.stack([number(X), Y / width(X) + .5], 1)
    def moved(s, A): return Board(A @ s.H, s.score, s.sure, s.about)                                      # the same board after the picture was mapped by the 3x3 A


def _fit(P, T, S, g, rounds=12, stiff=.6):
    """robust least squares for the map picture -> board. P: [n, 2] normalised pixels, T: [n, 2] fret and across, S: [n, 2] their expected errors (inf: say nothing)"""
    x, y = P.T; o = np.ones_like(x); lam = 1e-3; ln = 12 / math.log(2)
    def res(g):
        w = g[6] * x + g[7] * y + 1; bad = w < .05; w = np.where(bad, .05, w); X, Y = (g[0] * x + g[1] * y + g[2]) / w, (g[3] * x + g[4] * y + g[5]) / w; W = width(X); r = np.stack([(number(X) - T[:, 0]) / S[:, 0], (Y / W + .5 - T[:, 1]) / S[:, 1]], 1); return r, w, X, Y, W
    def cost(r, g): return float(np.log1p(r * r / 4).sum() * 4 + ((g[6:] * stiff) ** 2).sum())           # Cauchy: cells far off hardly pull
    r, w, X, Y, W = res(g); c = cost(r, g)
    for _ in range(rounds):
        dn = ln / np.maximum(SCALE - X, 10) / S[:, 0]; dy = 1 / W / S[:, 1]; dw = -Y / W ** 2 * (13 / 485) / S[:, 1]; Z = np.zeros_like(x); JX = np.stack([x / w, y / w, o / w, Z, Z, Z, -X * x / w, -X * y / w], 1); JY = np.stack([Z, Z, Z, x / w, y / w, o / w, -Y * x / w, -Y * y / w], 1)
        J = np.concatenate([JX * dn[:, None], JY * dy[:, None] + JX * dw[:, None]]); q = np.concatenate([r[:, 0], r[:, 1]]); k = 1 / (1 + q * q / 4); A = (J * k[:, None]).T @ J; b = (J * k[:, None]).T @ q; A[6, 6] += stiff ** 2; A[7, 7] += stiff ** 2; b[6:] += stiff ** 2 * g[6:]; done = False
        for _ in range(6):
            try: h = g - np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-9), b)
            except np.linalg.LinAlgError: lam *= 10; continue
            z = res(h); c2 = cost(z[0], h)
            if c2 < c: done = c - c2 < 1e-4 * c; g, (r, w, X, Y, W), c = h, z, c2; lam = max(lam / 5, 1e-7); break
            lam *= 6
        else: break
        if done: break
    return g, r


def decode(m, least=10, bar=.5, snap=True, vote=True):
    """maps (readable) -> Board in pixels of the network's input, or None. least: cells of board there must be at least"""
    p, n, v, e = m["mask"], m["fret"], m["across"], m["unsure"]
    if (p > .5).sum() < least: return None
    ii, jj = np.nonzero(p > .3)
    if len(ii) > 900: q = np.random.default_rng(0).choice(len(ii), 900, False); ii, jj = ii[q], jj[q]
    px = np.stack([(jj + .5) * STEP - .5, (ii + .5) * STEP - .5], 1); mid = px.mean(0); half = max(8., np.abs(px - mid).max()); P = (px - mid) / half; N, V, E = n[ii, jj], v[ii, jj], np.clip(e[ii, jj], .08, 6); X = place(np.clip(N, -4, 30)); Y = (np.clip(V, -.3, 1.3) - .5) * width(X); cv2.setRNGSeed(0)
    H, ok = cv2.findHomography(P.astype("float32"), np.stack([X, Y], 1).astype("float32"), cv2.RANSAC, 9., maxIters=1500, confidence=.999); starts = []
    if H is not None and abs(H[2, 2]) > 1e-9: H = H / H[2, 2]; starts.append(H.ravel()[:8])
    A = np.c_[P, np.ones(len(P))]; w = 1 / E; a = np.linalg.lstsq(A * w[:, None], np.stack([X, Y], 1) * w[:, None], rcond=None)[0].T; starts.append(np.r_[_thick(a).ravel(), 0, 0])      # and one without perspective
    T, S = np.stack([N, V], 1), np.stack([np.maximum(E, .12), np.full(len(N), .07)], 1); best = min((_fit(P, T, S, np.array(g, float)) for g in starts), key=lambda z: np.log1p(z[1] ** 2 / 4).sum()); g, r = best
    if vote: k, sure = _numbering(m, g, mid, half)
    else: k, sure = 0, 0.
    if k: T = T + (k, 0); g, r = _fit(P, T, S, _shift(g, P, k))
    if snap:
        for reach in (.45, .3):
            Q = _wires(m["wire"], g, mid, half, reach)
            if len(Q) < 3: break
            f = max(.05, min(.3, 3 * len(Q) / len(P))); Q = np.array(Q); W = np.r_[S / (f, f ** .5), np.stack([np.full(len(Q), .07), np.full(len(Q), 1e6)], 1)]; g2, _ = _fit(np.r_[P, (Q[:, :2] - mid) / half], np.r_[T, np.stack([Q[:, 2], np.full(len(Q), .5)], 1)], W, g); r2 = _errors(g2, P, T)
            if np.median(np.abs(r2[:, 0])) < np.median(np.abs(_errors(g, P, T)[:, 0])) + .35: g = g2
    r = _errors(g, P, T); G = np.append(g, 1.).reshape(3, 3) @ np.array([[1 / half, 0, -mid[0] / half], [0, 1 / half, -mid[1] / half], [0, 0, 1]])
    if not np.isfinite(G).all() or abs(np.linalg.det(G)) < 1e-15: return None
    H = np.linalg.inv(G); fits = float(((np.abs(r[:, 0]) < np.maximum(.8, 1.5 * E)) & (np.abs(r[:, 1]) < .2)).mean()); yy, xx = np.mgrid[:p.shape[0], :p.shape[1]]; c = np.c_[(xx.ravel() + .5) * STEP - .5, (yy.ravel() + .5) * STEP - .5, np.ones(xx.size)]; q = Board(H).fret(c[:, :2]); front = c @ G[2] > 0
    inn = (q[:, 1] > .12) & (q[:, 1] < .88) & (q[:, 0] > .3) & (q[:, 0] < 18.5) & front; hard = p.ravel() > .5; there = float(hard[inn].mean()) if inn.sum() >= 3 else .5; expl = float(((q[:, 0] > -.7) & (q[:, 0] < 25) & (q[:, 1] > -.2) & (q[:, 1] < 1.2) & front)[hard].mean()); score = fits * expl * there ** .5 * float(p[p > .5].mean())
    b = Board(H, score, sure, dict(fits=fits, there=there, explained=expl, shifted=k, cells=int(hard.sum()), unsure=float(np.median(E)))); d = b.at([2, 14], .5); w_ = b.at([7, 7], [0, 1])
    if score < bar or not np.isfinite(d).all() or np.hypot(*(d[0] - d[1])) < 12 or np.hypot(*(w_[0] - w_[1])) < 1.5: return None
    return b


def _thick(a):
    """a neck far away is one cell wide and says nothing across: then as wide as it would be seen from the front"""
    u, q, w = np.linalg.svd(a[:, :2]); a[:, :2] += np.outer(u[:, 1], w[1]) * max(0., .5 * q[0] - q[1]) * (q[1] < .2 * q[0]); return a


def _errors(g, P, T): x, y = P.T; w = np.maximum(g[6] * x + g[7] * y + 1, .05); X, Y = (g[0] * x + g[1] * y + g[2]) / w, (g[3] * x + g[4] * y + g[5]) / w; return np.stack([number(X) - T[:, 0], Y / width(X) + .5 - T[:, 1]], 1)


def _shift(g, P, k):
    """the same map with every fret number k higher"""
    x, y = P.T; w = g[6] * x + g[7] * y + 1; X, Y = (g[0] * x + g[1] * y + g[2]) / w, (g[3] * x + g[4] * y + g[5]) / w; X2 = place(number(X) + k); Y2 = Y / width(X) * width(X2); H = cv2.findHomography(P.astype("float64"), np.stack([X2, Y2], 1), 0)[0]; return (H / H[2, 2]).ravel()[:8] if H is not None and abs(H[2, 2]) > 1e-9 else g


def _peek(h, xy):
    """the heat map h at pixels xy (nan outside)"""
    u = (xy + .5) / STEP - .5; out = cv2.remap(h.astype("float32"), u[..., 0].astype("float32"), u[..., 1].astype("float32"), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=-1.); return out.reshape(u.shape[:-1])                      # some versions of cv2 keep a last axis of 1


def _back(g, mid, half): G = np.append(g, 1.).reshape(3, 3) @ np.array([[1 / half, 0, -mid[0] / half], [0, 1 / half, -mid[1] / half], [0, 0, 1]]); return Board(np.linalg.inv(G))


def _wires(h, g, mid, half, reach):
    """[(x, y, n)]: where the heat really has wire n, near where the map expects it, at three places across"""
    b = _back(g, mid, half); d = np.linspace(-reach, reach, 25); out = []; n = np.arange(1, 25)
    A = b.at(np.tile((n[:, None] + d)[:, None], (1, 7, 1)), np.tile(np.linspace(.08, .92, 7)[None, :, None], (24, 1, 25)))                                   # [n, across, along, xy]
    if not np.isfinite(A).any(): return out
    q = _peek(h, np.nan_to_num(A, nan=-999).reshape(24 * 7, 25, 2)).reshape(24, 7, 25); gap = np.hypot(*(b.at(n + .5, .5) - b.at(n - .5, .5)).T)
    for i in range(24):
        if not gap[i] > 2.2 * STEP: continue                                                             # wires closer than two cells run into each other
        for part, c in ((slice(0, 3), .22), (slice(2, 5), .5), (slice(4, 7), .78)):
            z = q[i, part].mean(0); j = int(np.argmax(z))
            if z[j] < .3 or (q[i, part] < 0).any() or j in (0, 24): continue
            w = np.clip(z - .5 * z[j], 0, None) * (np.abs(d - d[j]) < .25); out.append((*b.at(n[i] + (w * d).sum() / w.sum(), c), n[i]))
    return out


def _numbering(m, g, mid, half, most=3, need=2.5):
    """(k, margin): should every number be k higher? Dots must stand where dots stand, the nut where the nut is; the maps' own opinion counts too"""
    b = _back(g, mid, half); n = np.arange(-4, 28); c = b.at(np.tile((n - .5)[:, None], (1, 5)), np.tile(np.array([.12, .28, .5, .72, .88]), (len(n), 1))); gap = np.hypot(*(b.at(n, .5) - b.at(n - 1., .5)).T); y = _peek(m["inlay"], np.nan_to_num(c, nan=-999)); on = _peek(m["mask"], np.nan_to_num(c[:, 2], nan=-999)); L = {}
    a = b.at(np.tile(n[:, None], (1, 5)), np.tile(np.linspace(.15, .85, 5), (len(n), 1))); nut = _peek(m["nut"], np.nan_to_num(a, nan=-999)); nut = np.where((nut < 0).any(1), 0, nut.mean(1)); use = (on > .5) & (gap > 2.5 * STEP)
    e = np.median(m["unsure"][m["mask"] > .5]); e = max(.35, float(e))
    for k in range(-most, most + 1):
        s = -abs(k) / e
        for i in np.flatnonzero(use):
            is_ = n[i] + k in MARKS; hot = np.clip(y[i].max(), 0, 1); s += (1.2 * hot if is_ else -2. * hot) - (.25 * (1 - hot) if is_ else 0)
        i = int(np.flatnonzero(n == -k)[0]); s += 3 * float(nut[i]); L[k] = s
    o = sorted(L, key=L.get, reverse=True); k = o[0]
    if k and L[k] - L[0] < need: return 0, float(L[0] - max(v for q, v in L.items() if q)) if L else 0.
    return k, float(L[o[0]] - L[o[1]])


# --- pictures -----------------------------------------------------------------------------------------------------------

def square(im, size=SIZE):
    """(RGB uint8 [size, size, 3], 3x3 from picture to square): the picture fitted in, black round it"""
    h, w = im.shape[:2]; k = size / max(h, w); a, b = round(w * k), round(h * k); q = cv2.resize(im, (a, b), interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC); o = np.zeros((size, size, 3), "uint8"); x, y = (size - a) // 2, (size - b) // 2; o[y:y + b, x:x + a] = cv2.cvtColor(q, cv2.COLOR_BGR2RGB); kx, ky = a / w, b / h
    return o, np.array([[kx, 0, x + (kx - 1) / 2], [0, ky, y + (ky - 1) / 2], [0, 0, 1.]])


def closer(im, b, size=SIZE):
    """the neck cut out level and as large as fits: (RGB square, 3x3 from picture to square), or None if there is nothing to gain"""
    H, W = im.shape[:2]; n = np.linspace(-1, 23, 49); q = b.at(n, .5); ok = np.isfinite(q).all(1) & (q[:, 0] > 0) & (q[:, 0] < W) & (q[:, 1] > 0) & (q[:, 1] < H)
    if ok.sum() < 6: return None
    p = np.concatenate([b.at(n[ok], .0), b.at(n[ok], 1.)]); p = p[np.isfinite(p).all(1)]; d = q[ok][-1] - q[ok][0]; t = math.atan2(d[1], d[0]); t = (t + math.pi / 2) % math.pi - math.pi / 2; c, s = math.cos(t), math.sin(t); R = np.array([[c, s], [-s, c]]); z = p @ R.T; lo, hi = z.min(0), z.max(0); L = max((hi - lo) * (1.16, 1.5)) + 8; k = min(size / L, 4.)
    if k < 1.25 * size / max(H, W): return None                                                          # it already fills the picture
    m = (lo + hi) / 2; A = np.eye(3); A[:2, :2] = R * k; A[:2, 2] = (size - 1) / 2 - k * m; f = im
    if k < .6: f = cv2.GaussianBlur(im, (0, 0), .35 / k)
    return cv2.cvtColor(cv2.warpAffine(f, A[:2], (size, size), flags=cv2.INTER_LINEAR if k < 1 else cv2.INTER_CUBIC), cv2.COLOR_BGR2RGB), A


def maps(net, squares):
    """the network over squares (RGB uint8), one readable map after the other. All are sent before the first is waited for: the GPU works while the next squares are drawn and the first maps read (several in one go were no faster)"""
    import torch; D = next(net.parameters()).device; O = []
    for q in squares:
        x = torch.from_numpy(q[None])                                    # kept until its map is read: it is copied to the GPU in the background
        with torch.inference_mode(): O.append((x, net(x.to(D, non_blocking=True).permute(0, 3, 1, 2).float() / 255)))
    for _, o in O: yield readable(o.cpu()[0])


def look(net, im, twice=True, **how):
    """BGR picture -> Board in its pixels, or None. twice: look again at the neck cut out level and large, and keep the better answer"""
    return looks(net, [im], twice, **how)[0]


def looks(net, ims, twice=True, **how):
    """look() at each of many pictures, in less time than one by one"""
    A, B, Z = [], [], []
    def whole():
        for im in ims: q, a = square(im); A.append(np.linalg.inv(a)); yield q
    def close():
        for i, m in enumerate(maps(net, whole())):
            b = decode(m, **how); B.append(None if b is None else b.moved(A[i])); z = closer(ims[i], B[i]) if twice and b is not None else None
            if z is not None: Z.append((i, np.linalg.inv(z[1]))); yield z[0]
    for (i, a), m in zip(Z, list(maps(net, close()))):
        c = decode(m, **how)
        if c is not None and c.score >= B[i].score - .08: B[i] = c.moved(a)
    if next(net.parameters()).device.type == "mps": import torch; torch.mps.empty_cache()     # some 1 GB that the graphics chip would keep for next time
    return B


def drawn(im, b, top=24):
    """the picture with the board's grid on it: wires green, 12th yellow, nut red, dots' cells numbered, low E edge blue"""
    o = im.copy()
    if b is None: cv2.putText(o, "no neck", (8, 24), 0, .7, (0, 0, 255), 2, cv2.LINE_AA); return o
    big = max(o.shape) * 4; ok = lambda *p: all(np.isfinite(q).all() and np.abs(q).max() < big for q in p); I = lambda p: tuple(int(round(v)) for v in p); t = max(1, round(max(o.shape) / 700))
    for n in range(top + 1):
        a, c = b.at(n, 0.), b.at(n, 1.)
        if ok(a, c): cv2.line(o, I(a), I(c), (0, 0, 255) if n == 0 else (0, 255, 255) if n % 12 == 0 else (0, 255, 0), t, cv2.LINE_AA)
    for v, c in ((0., (255, 120, 0)), (1., (200, 200, 200))):
        p = b.at(np.linspace(0, top, 40), v)
        for a, d in zip(p, p[1:]):
            if ok(a, d): cv2.line(o, I(a), I(d), c, t, cv2.LINE_AA)
    for n in MARKS:
        a = b.at(n - .5, -.28)
        if ok(a): cv2.putText(o, str(n), (int(a[0]) - 6, int(a[1]) + 4), 0, .42 * t, (0, 0, 0), 3 * t, cv2.LINE_AA); cv2.putText(o, str(n), (int(a[0]) - 6, int(a[1]) + 4), 0, .42 * t, (0, 255, 255), t, cv2.LINE_AA)
    cv2.putText(o, "score %.2f sure %.1f" % (b.score, b.sure), (8, 20 * t), 0, .5 * t, (0, 255, 255), t, cv2.LINE_AA); return o
