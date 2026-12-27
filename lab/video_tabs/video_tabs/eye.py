"""Video in, "which frets is the hand over" out."""
import cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from . import watch, neck, frets, fingers, quick, follow
from .finger import assign


def study(path, cache=None):
    """Everything that needs the picture, once per clip."""
    F = watch.frames(path); y0, y1, x0, x1 = watch.picture_box(F); F, g = watch.brighten(F[:, y0:y1, x0:x1]); H = watch.hands(F)
    return study_frames(F, H)


def square_up(g, c, t, hw, half, W=96):
    """Turn, move and size the strip until fret wires cross the whole neck as clearly as they can. g: the hand-free picture."""
    def worth(z):
        c, t, hw = z; b = np.nan_to_num(frets.crossings(neck.warp(g, c, t, hw * 1.7, half, W=W), floor=.2)[0])      # the ladder has no use for bars below .22
        return neck.ladder(b, lo=4)[0] * hw ** .4                        # a thinner strip is always easier to cross
    best = (worth((c, t, hw)), c, t, hw)
    with ThreadPoolExecutor(4) as ex:
        for turn, move, size in ((range(-28, 29, 4), np.arange(-2.4, 2.5, .4), (1,)), (range(-3, 4, 3), (-.4, 0, .4), (.65, .8, 1, 1.25, 1.5)), (range(-9, 10, 3), (-.6, -.3, 0, .3, .6), (.8, 1, 1.25)), ((-2, -1, 0, 1, 2), (-.2, 0, .2), (.88, 1, 1.12))):
            _, c, t, hw = best; tries = []
            for a in turn: v = t + np.deg2rad(a); n = np.array([-np.sin(v), np.cos(v)]); tries += [(c + n * o * hw, v, hw * k) for o in move for k in size]
            for q, z in zip(ex.map(worth, tries), tries):
                if q > best[0]: best = (q, *z)
    return best[1:]


class Cuts:
    """n pictures of one shape, each made when it is asked for"""
    def __init__(s, n, shape, make): s.shape, s.make = (n, *shape), make
    def __len__(s): return s.shape[0]
    def __getitem__(s, i): return np.stack(follow.each(s.make, range(*i.indices(len(s))), 3)) if isinstance(i, slice) else s.make(i)
    def __array__(s, dtype=None, copy=None): return s[:]


def study_frames(F, H, raw=None, ref=None):
    """F is asked for one frame at a time, and nothing is kept at full size: a study holds the small grey clip and the strips."""
    sc = min(1, 900 / max(F.shape[1:3])); N = len(F); every = range(N); few = range(0, N, max(1, N // 30)); LINE = dict(flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    shrink = follow.shrinker(*F.shape[1:3], sc) if sc < 1 else lambda x: x; small = lambda i: shrink(F[i])
    G = np.stack(follow.each(lambda i: cv2.cvtColor(small(i), cv2.COLOR_BGR2GRAY), every)); f = dict(zip(few, follow.each(small, few)))
    T = [[neck.tips(q) * sc for q in x["hands"] if len(neck.tips(q)) >= 3] for x in H]
    i0, b = ref or neck.reference(G, T); _, c, t, hw, sh, bp = b; size = np.hypot(*G.shape[1:]); half = size * .5
    c, t, hw = neck.level(G[i0], c, t, hw, bp[0], bp[-1])
    u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]]); q = lambda a, d: c + u * a + n * d
    lo, hi = bp[0] - .12 * size, bp[-1] + .12 * size
    box = np.float32([q(lo, -1.15 * hw), q(hi, -1.15 * hw), q(hi, 1.15 * hw), q(lo, 1.15 * hw)])
    M, Q, still = neck.settle(G, i0, box); W = 96; c, t, hw = square_up(still, c, t, hw, half, W)
    M = np.array(M, float); M, moved, like_ = neck.unslip(G, M, c, t, half, hw)
    if (moved > .01 * size).mean() > .02:                                # some frames had slipped: the clean neck is worth another look
        good = np.argsort(-like_)[:max(10, len(M) // 2)]; c, t, hw = square_up(neck.average(G, M, good[::max(1, len(good) // 60)]), c, t, hw, half, W)
    frame, G = G.shape[1:], None
    slant = 0.0
    for _ in range(2):                                                   # fit the strip to the neck: its wires say how wide it is
        try1 = follow.middle(np.stack(follow.each(lambda i: neck.warp(cv2.warpPerspective(f[i], M[i], frame[::-1], **LINE), c, t, hw * 1.7, half, W=W), few))).astype("uint8"); fit = frets.snug(try1)
        if fit is None: break
        slope, mid, tall, slant = fit; k = 2 * hw * 1.7 / W; u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]])
        c = c + n * (mid - W / 2) * k; t = t + np.arctan(slope * k); hw = float(np.clip(tall * k / 2, .5 * hw, 1.6 * hw))
    u = np.array([np.cos(t), np.sin(t)]); n = np.array([-u[1], u[0]])
    # hands' joints: along the neck from its middle in px, and across it (0..W)
    P = []; named = []                                                   # named: the same joints kept apart by name, for reading single fingers
    for m, ts, hs in zip(M, T, H):
        inv = np.linalg.inv(m); row = []
        for h in ts:
            z = cv2.perspectiveTransform(h[None].astype("float32"), inv)[0] - c
            y = (z @ n / (hw * 1.7) + 1) * W / 2; row.append(np.stack([z @ u - slant * (y - W / 2), y], 1))
        P.append(row); few_ = []
        for h in (neck.joints(q) for q in hs["hands"] if len(neck.tips(q)) >= 3):
            z = cv2.perspectiveTransform((h[None, :, :2] * sc).astype("float32"), inv)[0] - c; y = (z @ n / (hw * 1.7) + 1) * W / 2
            few_.append(np.stack([z @ u - slant * (y - W / 2), y, h[:, 2]], 1))
        named.append(few_)
    # the final strip is cut from the full-size frames and zoomed until wires and both hands fill it
    near = [np.median(h[:, 0]) for row in P for h in row if -.6 * W < np.median(h[:, 1]) < 1.6 * W]; span = bp[-1] - bp[0]
    ends = [bp[0] - .2 * span, bp[-1] + .2 * span] + ([np.percentile(near, 5), np.percentile(near, 95)] if near else [])
    left, right = max(-half, min(ends)), min(half, max(ends)); L = 1000; zoom = L / (right - left); fx = F.shape[2] / frame[1]; full = np.diag([fx, fx, 1])       # always 1000 wide: every law is in these pixels
    A = np.vstack([np.float32([[u[0] / zoom, n[0] * 3.4 * hw / W + u[0] * slant, c[0] + u[0] * (left - slant * W / 2) - n[0] * 1.7 * hw], [u[1] / zoom, n[1] * 3.4 * hw / W + u[1] * slant, c[1] + u[1] * (left - slant * W / 2) - n[1] * 1.7 * hw]]), [0, 0, 1]])
    for row in P + named:
        for h in row: h[:, 0] = (h[:, 0] - left) * zoom
    # second look, zoomed in and upright: small, dark or steeply angled hands are found here that the whole frame hides
    a0, a1 = max(-half, lo - .05 * size), min(half, hi + .05 * size); zh = 4.2 * hw; out_h = 448; k = out_h / (2 * zh); out_w = int(min(1280, (a1 - a0) * k)) // 2 * 2
    B = np.vstack([np.float32([[u[0] / k, n[0] / k, c[0] + u[0] * a0 - n[0] * zh], [u[1] / k, n[1] / k, c[1] + u[1] * a0 - n[1] * zh]]), [0, 0, 1]])
    for row, few_, q2 in zip(P, named, watch.hands(Cuts(N, (out_h, out_w, 3), lambda i: cv2.warpPerspective(F[i], full @ M[i] @ B, (out_w, out_h), **LINE)))):
        for h in q2["hands"]:
            z = neck.tips(h)
            if len(z) >= 3:                                              # by name, the closer look is kept beside the first
                j = neck.joints(h); y = ((j[:, 1] / k - zh) / (hw * 1.7) + 1) * W / 2
                few_.append(np.stack([(j[:, 0] / k + a0 - left - slant * (y - W / 2)) * zoom, y, j[:, 2]], 1))
            if len(z) >= 3:
                y = ((z[:, 1] / k - zh) / (hw * 1.7) + 1) * W / 2; z = np.stack([(z[:, 0] / k + a0 - left - slant * (y - W / 2)) * zoom, y], 1)
                if all(abs(np.median(z[:, 0]) - np.median(o[:, 0])) > .05 * size * zoom for o in row): row.append(z)
    # flatten: perspective makes one end of the neck thinner; bring its edges to the same two rows everywhere
    S = np.stack(follow.each(lambda i: cv2.warpPerspective(F[i], full @ M[i] @ A, (L, W), **LINE), every)); some = range(0, N, max(1, N // 60)); med = follow.middle(S, some).astype("uint8"); bent = []
    for _ in range(2):
        e = frets.rows(med)
        if e is None: break
        top, bot = e; yy = np.arange(W, dtype="float32")[:, None]; my = (top + (yy / W - .2) / .6 * (bot - top)).astype("float32"); mx = np.tile(np.arange(L, dtype="float32"), (W, 1))
        bent.append((top, bot)); S = np.stack(follow.each(lambda x: cv2.remap(x, mx, my, cv2.INTER_LINEAR), S)); med = follow.middle(S, some).astype("uint8")
        for row in P + named:
            for h in row:
                i = np.clip(np.nan_to_num(h[:, 0]), 0, L - 1).astype(int); h[:, 1] = ((h[:, 1] - top[i]) / (bot - top)[i] * .6 + .2) * W
    small_ = np.stack(follow.each(lambda x: cv2.resize(x, (L // 2, W // 2), interpolation=cv2.INTER_AREA), S))     # kept: once the frets have numbers, it shows which places are bare (bare.py)
    # where the neck is covered: change against the clean neck, inside the neck's width
    low, top_ = int(W * .22), int(W * .8); back = cv2.cvtColor(med, cv2.COLOR_BGR2LAB).astype("float32") * follow.LAB; S = np.stack(follow.each(lambda x: cv2.cvtColor(x, cv2.COLOR_BGR2LAB), S))
    skin = []                                                            # its colour, from where joints were seen on the neck or beside it
    for i, row in enumerate(P):
        for h in row:
            x, y = np.round(h[:, 0]).astype(int), np.round(h[:, 1]).astype(int); ok = (x > 3) & (x < L - 3) & (y > 2) & (y < W - 2)
            skin += [S[i, v, u_] * follow.LAB for u_, v in zip(x[ok], y[ok])]
    if len(skin) > 60: skin = np.array(skin); mid = np.median(skin, 0); skin = np.stack([mid, 2 * (1.5 * np.median(np.abs(skin - mid), 0) + 4)])
    else: skin = np.zeros((0, 3), "float32")
    def change(x):
        D = np.empty((W, L), "float32"); follow.unlike(x, back, skin, D); t = cv2.resize(cv2.GaussianBlur(D, (0, 0), 1.2), (L // 2, W // 2), interpolation=cv2.INTER_AREA).clip(0, 255).astype("uint8"); return t, np.percentile(cv2.GaussianBlur(D[low:top_], (0, 0), 3), 80, axis=0)
    touch, cover = (np.stack(z) for z in zip(*follow.each(change, S))); cover = cv2.GaussianBlur(cover.astype("float32"), (0, 0), 3, sigmaY=.6)
    d = dict(slipped=moved, likeness=like_, strip=med, joints=P, named=named, touch=touch, small=small_, cover=cover, Q=Q, W=W, angle=float(np.rad2deg(t)), cut=dict(M=np.stack(M), A=A, fx=fx, L=L, bent=bent, frame=frame))
    d["fingers"], _ = fingers.find(F if raw is None else raw, d, fx)       # the untouched picture: brightening hides hands from the detector
    lost = like_ < np.median(like_) - .15                                # the neck itself is uncertain there: say nothing rather than something wrong
    d["old"] = d["joints"]; d["joints"] = [[] if lost[i] else [h[:4, :2][np.isfinite(h[:4, 0])] for h in hs] for i, hs in enumerate(d["fingers"])]
    return d


SCALE, HOVER = 648.0, 12.0                                               # mm: string length of a common guitar; a seen fingertip above the board


def camera(d, law):
    """Where the camera stands, in mm along, across and above the fretboard, or None. The board's size is known, so its
    picture gives the viewpoint away (focal length assumed: .8 of the picture's diagonal, a phone or a webcam)."""
    if "cut" not in d or "bent" not in d["cut"]: return None
    C, W, L = d["cut"], d["W"], d["cut"]["L"]; e = frets.edges(d["strip"], d.setdefault("lean", frets.profile(d["strip"], True)[1])); obj, img = [], []
    for n in range(0, 21):
        x = float(frets.law(law, n)); X = SCALE * (1 - 2 ** (-n / 12))
        if not 0 <= x < L: continue
        for side, (a, b) in ((-1, e[0]), (1, e[1])):
            y = a * x + b; sx = x + np.clip(d["lean"][0] * x + d["lean"][1], -1.25, 1.25) * (y - W / 2)
            for top, bot in reversed(C["bent"]): i = int(np.clip(sx, 0, L - 1)); y = top[i] + (y / W - .2) / .6 * (bot[i] - top[i])
            q = C["A"] @ np.array([sx, y, 1.0]); obj.append([X, side * (43 + 13 * X / 485) / 2, 0]); img.append(q[:2] / q[2])
    if len(obj) < 12: return None
    h, w = C["frame"]; f = .8 * np.hypot(h, w); K = np.float64([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]])
    ok, r, t, err = cv2.solvePnPGeneric(np.float64(obj), np.float64(img), K, None, flags=cv2.SOLVEPNP_IPPE)
    if not ok: return None
    j = int(np.argmin(err)); at = -cv2.Rodrigues(r[j])[0].T @ t[j]; at = at[:, 0]; at[2] = abs(at[2])
    return at if at[2] > 60 and float(err[j].item()) < .03 * np.hypot(h, w) else None


def unhover(d, law, hand):
    """Joints float above the board, so a camera off to one side sees them over the wrong fret. Put them back."""
    c = camera(d, law)
    if c is None: return hand
    X = SCALE * (1 - 2 ** (-np.asarray(hand) / 12)); X = X + np.clip((c[0] - X) / c[2], -2.5, 2.5) * HOVER
    return -12 * np.log2(np.clip(1 - X / SCALE, .2, 1.1))


LASTS, STEADY = 4, .6                                                    # frames on either side; how much of the best company a hand needs


def hands(d):
    """(every joint of every hand near the neck, one after the other; where each hand begins, and the end; its frame)"""
    J = [(i, h) for i, row in enumerate(d["joints"]) for h in row]; return np.concatenate([h for _, h in J]) if J else np.zeros((0, 2)), np.cumsum([0] + [len(h) for _, h in J]), np.array([i for i, _ in J], int)


BODY, BREADTH = 24.5, 85.                                                # past this fret there is no fingerboard on any guitar; mm


def picking(x, y, at):
    """The fret from which on a hand is the picking one, where the two were never seen together (one finder shows little but the picking hand on some clips): a finger past the end of the board does not fret, and what comes nearer than
    a hand's breadth to where that hand rests is that hand too, for two do not fit there. x, y: every joint in frets and across the neck, at: where each hand begins"""
    m = [np.median(x[a:b]) for a, b in zip(at, at[1:]) if b - a >= 3 and np.nanmax(x[a:b]) > BODY and -.6 < np.median(y[a:b]) < 1.6]
    return np.inf if len(m) < 8 else float(-12 * np.log2(1 - (SCALE * (1 - 2 ** (-float(np.clip(np.median(m), 20, 24)) / 12)) - BREADTH) / SCALE))


def hand_at(d, law, fps=watch.FPS):
    """[frames, 2] low and high fret under the fretting hand; nan where unknown."""
    n = len(d["joints"]); out = np.full((n, 2), np.nan); W = d["W"]
    if "lean" not in d: d["lean"] = frets.profile(d["strip"], True)[1]
    slide = lambda x, y: x - np.clip(d["lean"][0] * x + d["lean"][1], -1.25, 1.25) * (y - W / 2)      # along the wire to mid-neck
    fr = frets.inverse(law, np.arange(d["cover"].shape[1])); on = (fr > .3) & (fr < 20.5)
    v = pairs(d); wall = np.inf                                            # the picking hand's side, in frets
    if v is not None: wall = float(np.max(frets.inverse(law, np.array([v[0] * .35 + v[1] * .65, v[0] * .65 + v[1] * .35])))) 
    xy, at, frame = hands(d); y = xy[:, 1] / d["W"]; x = frets.inverse(law, slide(xy[:, 0], xy[:, 1]))
    on &= fr < wall
    if v is None: wall = picking(x, y, at)                                 # of the hands seen only: what lies over the neck still counts beyond it
    q = np.asarray(d.get("likeness", np.zeros(n)))[:n]; lost = np.zeros(n, bool); lost[:len(q)] = q < np.median(q) - .15             # the neck itself is uncertain there: the strip may show something else
    some = on.any(); near = np.compress(on, d["cover"][:n], 1); noise = np.median(near[~lost]) if some else 1
    ok = (y > -.35) & (y < 1.35) & (x > -.5) & (x < 21) & np.repeat(quick.medians(x, at) < wall, np.diff(at))
    C = quick.spans(x, ok, at); there = np.isfinite(C[:, 0]); C = C[there]; best = quick.steadiest(C, frame[there], n, LASTS, STEADY); out[best >= 0] = C[best[best >= 0]]      # every hand seen on this neck, and per frame the one to believe
    if some:
        step = np.abs(np.gradient(fr))[on]; hot = near.dtype.type(max(14, 2.5 * noise))
        for i in np.flatnonzero((best < 0) & ~lost): out[i] = quick.covered(near[i], fr[on], step, hot)
    # a hand doesn't blink: median over half a second, gaps up to a second filled
    m = quick.unblinked(out)
    for j in range(2):
        ok = ~np.isnan(m[:, j])
        if ok.sum() > 2:
            x = np.interp(np.arange(n), np.flatnonzero(ok), m[ok, j]); far = np.abs(np.arange(n)[:, None] - np.flatnonzero(ok)[None]).min(1) > 10
            m[:, j] = np.where(far, np.nan, x)
    return unhover(d, law, m)


def seer(hand, fps=watch.FPS, cost=.55, slack=1.0, cap=4.0):
    def see(t):
        i = int(round((t + .03) * fps))
        if i >= len(hand) or np.isnan(hand[i, 0]): return None
        n = np.arange(25); v = cost * np.minimum(np.maximum(0, np.maximum(hand[i, 0] - slack - n, n - hand[i, 1] - slack)), cap / cost)
        v[0] = 0; return np.tile(v, (6, 1))
    return see


def bill(ns, see):
    """What the best fingering costs per note: low when hand, pitches and playability agree."""
    a = assign(ns, see, full=True); return a[1] / max(1, len(ns)), a[0]


def number_frets(d, ns, wires=2.0, dots=1.0, sound=1.0, wood=1.0, top=24):
    """Pick the numbering that the wires, the inlay dots and the notes heard agree on."""
    R = []; side = bridge_side(d); cand = frets.laws(d["strip"], free=clear_share(d))
    if abs(side) > .3: cand = [c for c in cand if (c[2][1] > c[2][0]) == (side > 0)] or cand
    v = pairs(d)
    if v is not None and abs(side) > .3:      # the fretting hand is on the neck, the picking hand at or past its end
        a, b = v if side > 0 else v[::-1]
        def sits(p):
            grid = np.arange(0, 60, .25); x = frets.law(p, grid) * np.sign(p[1] - p[0]); a_, b_ = a * np.sign(p[1] - p[0]), b * np.sign(p[1] - p[0])
            return x[4] <= a_ + 5 and a_ < x[80] and b_ > x[52]      # hand between frets 0 and 20, picking past fret 13
        cand = [c for c in cand if sits(c[2])] or cand
    _, lean = frets.profile(d["strip"], True); ed = frets.edges(d["strip"], lean); near = None
    if v is not None and abs(side) > .3: x = v[0] if side > 0 else v[1]; near = (x, x)
    for w, b, p in cand[:top]:
        odd = frets.not_board(d["strip"], p, lean, ed, near) if near else 0.0
        h = hand_at(d, p); known = np.mean([not np.isnan(h[min(len(h) - 1, int(n["t"] * watch.FPS))][0]) for n in ns])
        c, a = bill(ns, seer(h)); R.append((sound * (c + 1.5 * (1 - known)) - wires * w - dots * b + wood * odd, w, b, c, known, p, h, a, odd))
    return sorted(R, key=lambda r: r[0])


def clear_share(d):
    """Per column, how much to trust the averaged picture there: 1 where the neck lay open most of the time, 0 under the hand."""
    c = d["cover"]; quiet = np.percentile(c, 20) + 6; f = (c < quiet).mean(0); return np.clip((f - .35) / .4, 0, 1)


def pairs(d):
    """Where the two hands usually are along the neck: (left, right) or None."""
    W, L = d["W"], d["strip"].shape[1]; v = []; xy, at, frame = hands(d); x, y = quick.medians(xy[:, 0], at), quick.medians(xy[:, 1], at); on = (-.6 * W < y) & (y < 1.6 * W)
    for i in range(len(d["joints"])):
        xs = np.sort(x[on & (frame == i)])
        if len(xs) >= 2 and xs[-1] - xs[0] > .06 * L: v.append((xs[0], xs[-1]))
    return np.median(v, 0) if len(v) >= 8 else None


def bridge_side(d):
    """+1 if the bridge is towards larger x, -1 if smaller, 0 unknown. Beyond the picking hand there are no fret wires."""
    v = pairs(d)
    if v is None: return 0.0
    pr = np.nan_to_num(frets.profile(d["strip"])); pr = np.where(pr > .25, pr, 0); a, b = np.clip(v, 0, len(pr)); L, R_ = pr[:int(a)].sum(), pr[int(b):].sum()
    return float((L - R_) / (L + R_ + 1.0))
