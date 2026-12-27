"""Clips with cuts: find the shots, put shots from one camera together, read each camera on its own, join the hands."""
import tempfile, cv2, numpy as np
from concurrent.futures import ProcessPoolExecutor; from multiprocessing import get_context
from . import watch, eye, sharp, number, count, find, bare
from .finger import assign


def shots(F, ratio=6, floor=12):
    """[(first, last+1)] split where one frame differs from the last far more than playing ever does."""
    s = 160 / max(F.shape[1:3]); g = np.stack([cv2.cvtColor(cv2.resize(f, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY) for f in F]).astype("float32")
    d = np.abs(np.diff(g, axis=0)).mean((1, 2)); c = np.flatnonzero((d > ratio * (np.median(d) + .5)) & (d > floor)) + 1
    return [(int(a), int(b)) for a, b in zip([0, *c], [*c, len(F)])], g


def cameras(F, near=.5, least=15):
    """[array of frame numbers] per camera, longest first; end cards and flashes shorter than 1.5 s in all are dropped."""
    S, g = shots(F)
    if len(S) == 1: return [np.arange(len(F))]
    step = np.median(np.abs(np.diff(g, axis=0)).mean((1, 2))) + .5; pics = [np.median(g[a:b][::max(1, (b - a) // 9)], 0) for a, b in S]
    jump = np.median([np.abs(g[a] - g[a - 1]).mean() for a, _ in S[1:]]); G = []
    for i in np.argsort([a - b for a, b in S]):
        hit = [q for q in G if np.abs(pics[q[0]] - pics[i]).mean() < near * jump]
        hit[0].append(i) if hit else G.append([i])
    R = [np.concatenate([np.arange(*S[i]) for i in sorted(q)]) for q in G]
    return sorted([r for r in R if len(r) >= least], key=len, reverse=True)


def parts(idx, most=250):
    """a camera that runs for long is read in parts of at most 25 s, each like a camera of its own: a study needs some 12 MB of memory for every frame"""
    return np.array_split(idx, -(-len(idx) // most))


def study(f, H, raw=None, ref=None):
    """(everything the picture says about this camera, how much the neck found looks like one)"""
    d = eye.study_frames(f, H, raw, ref); T, V, _, r = sharp.stack(f if raw is None else raw, d); d["sharp"] = sharp.picture(T, V, d["strip"]); d["laid"] = int((r > 0).sum())     # laid: how many frames could be laid on each other
    G = count.ladder(d["sharp"], top=1)[0]; return d, float(G[0][0]) if G else 0.


def missed(raw, idx, d, many=8):
    """How many of the first 14 wires our own eye sees in the picture are not on this study's strip (median over frames; None when it sees no neck): the track follows something else, or cuts the neck off."""
    at = np.unique(np.linspace(0, min(len(idx), len(d["likeness"])) - 1, many).astype(int)); net = find.net(); o = []
    if net is None: return None
    for i, b in zip(at, find.bn.looks(net, [raw[idx[i]] for i in at])):
        h, w = raw.shape[1:3]
        if b is None: continue
        p = b.at(np.arange(0, 15), .5); p = p[np.isfinite(p).all(1)]; p = p[(p[:, 0] > 0) & (p[:, 0] < w) & (p[:, 1] > 0) & (p[:, 1] < h)]
        if len(p) < 4: continue
        C, W = d["cut"], d["W"]; q = np.linalg.inv(np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"]) @ np.stack([p[:, 0], p[:, 1], np.ones(len(p))]); x, y = q[0] / q[2], q[1] / q[2]; o.append(int(((x < 0) | (x > C["L"]) | (y < -.5 * W) | (y > 1.5 * W)).sum()))
    return float(np.median(o)) if len(o) >= 3 else None


GONE = 4                                                                 # from so many missing wires on, a study is made once more from where our eye sees the neck
def better(d, q, m, d2, q2, m2):
    """May the second study take the first one's place? (ladder, missed wires of each) Only with both hands along its neck: a guitar that lies on the bed has a fine ladder too."""
    if q2 < number.NECK or eye.pairs(d2) is None: return False
    return d is None or q < number.NECK or eye.pairs(d) is None or (m is not None and m2 is not None and m - m2 >= GONE - 1)


def again(f, H, r, d, q):
    """The study, or a second one where the first followed something else or cut the neck short. f, H, r: the camera's frames, hands and untouched frames"""
    raw = f if r is None else r; every = np.arange(len(raw)); m = None if d.get("found") else missed(raw, every, d)
    if m is None or m < GONE: return d
    ref = find.reference(raw, min(1, 900 / max(f.shape[1:3])))
    if ref is None: return d
    try: d2, q2 = study(f, H, r, ref)
    except Exception: return d
    if not better(d, q, m, d2, q2, missed(raw, every, d2)): return d
    d2["found"] = "board net"; return d2


FIRST = "bars"                                                           # where a study starts: "bars", the clearest row of bars, or "eye", where our own model sees the neck


def pick(run, first=None):
    """(the study that counts, why there is none). run: "bars" or "eye" -> (study, how much its neck looks like one, wires missed, why it failed). The other way is only tried when the first found no neck, followed something else or cut the neck short"""
    a, b = ("eye", "bars") if (first or FIRST) == "eye" else ("bars", "eye"); d, q, m, why = run(a)
    if d is None or q < number.NECK or (m or 0) >= GONE or (a == "eye" and eye.pairs(d) is None):      # our own model also sees the guitar that lies on the bed
        d2, q2, m2, w = run(b); why = why or w
        if d2 is not None and (d is None or (q < number.NECK and q2 > q) or better(d, q, m, d2, q2, m2)): d = d2
    return d, why


def one(f, r=None, first=None):
    """The study of one camera, or of part of it. f, r: brightened and untouched frames"""
    raw = f if r is None else r; H = watch.hands(f); net = find.net() is not None
    def run(way):
        ref = find.reference(raw, min(1, 900 / max(f.shape[1:3]))) if way == "eye" and net else None
        if way == "eye" and ref is None: return None, 0., None, None
        try: d, q = study(f, H, r, ref)
        except Exception as e: return None, 0., None, e
        if way == "eye": d["found"] = "board net"
        return d, q, missed(raw, np.arange(len(raw)), d) if net else None, None
    d, why = pick(run, first)
    if d is None: raise why or ValueError("no neck to start from")
    if net: d["eye"] = find.votes(raw, d)
    return d


def _there(path, shape, idx, table):
    """one part, in a process of its own: the frames lie in a file that all of them read"""
    cv2.setNumThreads(2); r = watch.take(np.memmap(path, "uint8", "r", shape=shape), idx); return one(table[r], r)


def look(F, raw=None, at_once=1):
    """What the pictures say, before any note is known: [(frame numbers, study)] and the reasons for cameras that failed. at_once: how many parts are read side by side, each in a process of its own (some 1.5 GB each)"""
    P = [q for c in cameras(F) for q in parts(c)]; out, lost = [], []
    def keep(idx, get):
        try: out.append((idx, get()))
        except Exception as e: lost.append(f"camera of {len(idx)} frames: {type(e).__name__}: {e}")
    if raw is None or at_once < 2 or len(P) < 2:
        for idx in P: keep(idx, lambda: one(watch.take(F, idx), None if raw is None else watch.take(raw, idx)))
        return out, lost
    table = watch.lift(raw)[0]
    with tempfile.TemporaryDirectory(prefix="frames_") as t:
        path = f"{t}/raw"; w = np.memmap(path, "uint8", "w+", shape=raw.shape)
        for i in range(0, len(raw), 64): w[i:i + 64] = raw[i:i + 64]
        w.flush(); del w
        with ProcessPoolExecutor(min(at_once, len(P)), mp_context=get_context("spawn"), initializer=watch.leash) as ex:
            for idx, job in [(idx, ex.submit(_there, path, raw.shape, idx, table)) for idx in P]: keep(idx, job.result)
    return out, lost


def place(d, i, x, back=False):
    """strip -> picture (or back) in frame i, along the middle of the neck; along the strip only: x -> [n, 2], or [n, 2] -> x"""
    C, W = d["cut"], d["W"]; A = np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"]
    if back: q = np.linalg.inv(A) @ np.stack([x[:, 0], x[:, 1], np.ones(len(x))]); return q[0] / q[2]
    x = np.asarray(x, float); y = np.full(len(x), W / 2.); j = np.clip(x, 0, C["L"] - 1).astype(int)
    for top, bot in reversed(C["bent"]): y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
    q = A @ np.stack([x, y, np.ones(len(x))]); return (q[:2] / q[2]).T


def rim(d, x, last, k=5):
    """Where these places along the strip are in the picture at the moment a part ends (last) or starts: a line through its k frames there that does not mind an odd one (Theil-Sen).
    One frame alone will not do, the track may have slipped just there (1.9 frets on one reel); nor will the middle of several, for guitars move"""
    n = min(len(d["cut"]["M"]), len(d["likeness"])); I = np.arange(max(0, n - k), n) if last else np.arange(min(k, n)); P = np.stack([place(d, i, x) for i in I]); t = I - (n - .5 if last else -.5)
    i, j = np.triu_indices(len(I), 1); v = np.median((P[j] - P[i]) / (t[j] - t[i])[:, None, None], 0) if len(i) else 0 * P[0]; return np.median(P - v * t[:, None, None], 0)


def across(a, b, x, end=True):
    """places along a's strip -> along b's, nan beyond it, where a ends and b begins (end) or the other way round; None where the two strips do not lie on each other in the picture"""
    g = np.linspace(0, b["cut"]["L"], 41); p, q = rim(a, np.asarray(x, float), end), rim(b, g, not end); u = q[-1] - q[0]; u = u / np.hypot(*u); s, z = q @ u, p @ u; off = np.abs((p - q[0]) @ np.array([-u[1], u[0]]) - np.interp(z, s, (q - q[0]) @ np.array([-u[1], u[0]])))
    y = np.interp(z, s, g, left=np.nan, right=np.nan); on = np.isfinite(y); C, W, L = b["cut"], b["W"], b["cut"]["L"]
    if on.sum() < 6: return None
    A = np.diag([C["fx"], C["fx"], 1]) @ C["M"][0 if end else min(len(C["M"]), len(b["likeness"])) - 1] @ C["A"]; e = A @ np.array([[L / 2, L / 2], [W * .2, W * .8], [1, 1]]); tall = np.hypot(*(e[:2, 0] / e[2, 0] - e[:2, 1] / e[2, 1]))      # how wide the neck is in the picture
    return y if np.median(off[on]) < .5 * tall else None


def bridge(a, b, la, lb):
    """How many frets apart two numberings are for the same neck, where one part of a shot ends and the next begins; None when the wires do not fall on each other (a cut, or one of the two followed something else)."""
    n = np.arange(1, 22); x = count.law(la, n); ok = np.isfinite(x) & (x > 5) & (x < 995) & (np.abs(np.gradient(x)) > 8)
    if ok.sum() < 6: return None
    z = across(a, b, x[ok])
    if z is None: return None
    N = np.arange(-14, 40); X = count.law(lb, N); g = np.isfinite(X); o = np.argsort(X[g]); f = np.interp(z, X[g][o], N[g][o]) - n[ok]; f = f[(z > 5) & (z < 995)]
    if len(f) < 6 or np.percentile(np.abs(f - np.median(f)), 75) > .35 or abs(np.median(f) - round(float(np.median(f)))) > .35: return None
    return int(round(float(np.median(f))))


def agree(seen, R):
    """[(total, vote)] per camera -> (how likely each numbering is; whether a part stands on its neighbour): one after the other on the same neck in the same shot, two parts must count alike, so the clear one helps the other.
    A neck seen from beside the head is helped but does not help: called certain, two of four were wrong, and one of them took its right neighbour along."""
    P = [number.chances([r[0] for r in q]) if q else None for q in R]; K = {}; flat = [bool(q) and q[0][1][5][2] <= number.STEEP for q in R]; own = [None if p is None else p if ok else np.ones(len(p)) / len(p) for p, ok in zip(P, flat)]
    for j in range(len(seen) - 1):
        (i0, a), (i1, b) = seen[j], seen[j + 1]
        if P[j] is None or P[j + 1] is None or i1[0] != i0[-1] + 1 or "cut" not in a or "cut" not in b: continue
        D = [[bridge(a, b, u[1][5], v[1][5]) for v in R[j + 1]] for u in R[j]]
        if any(q == 0 for r in D for q in r): K[j] = np.array([[1. if q == 0 else APART for q in r] for r in D])
    f, g = [None if p is None else np.ones(len(p)) for p in P], [None if p is None else np.ones(len(p)) for p in P]        # what comes from the left, from the right
    for j in range(len(seen) - 1):
        if j in K: m = (f[j] * own[j]) @ K[j]; f[j + 1] = m / m.max()
    for j in range(len(seen) - 2, -1, -1):
        if j in K: m = K[j] @ (g[j + 1] * own[j + 1]); g[j] = m / m.max()
    C = [None if p is None else u * p * v / (u * p * v).sum() for p, u, v in zip(P, f, g)]; top = [None if c is None else int(np.argmax(c)) for c in C]; good = [c is not None and ok and c.max() >= number.SURE for c, ok in zip(C, flat)]
    held = [any(k in K and good[o] and K[k][top[k], top[k + 1]] == 1. for k, o in ((j - 1, j - 1), (j, j + 1))) for j in range(len(seen))]; return C, held


APART = .02                                                              # the odds of two parts of one shot counting differently and both being right: the track may have been lost in between


def fuse(seen, n, parts):
    """Number each camera's neck with the notes heard while it was on, then finger each guitar with every hand known.

    parts: the notes of each guitar heard (usually one). Two guitars vote on the numbering together and are fingered apart, both
    with the hand on screen: the picture does not say whose it is."""
    hand = np.full((n, 2), np.nan); info = []; every = []
    for cam, (idx, d) in enumerate(seen):
        at = {int(f): i for i, f in enumerate(idx)}; votes = {}; own = []; P = 0; new = "sharp" in d
        for ns in parts:
            o = [dict(x, t=at[int(x["t"] * watch.FPS)] / watch.FPS + (x["t"] * watch.FPS) % 1 / watch.FPS) for x in ns if int(x["t"] * watch.FPS) in at]
            if len(o) < 6: continue
            own += o; P += 1
            if new:
                for f in number.features(d, o, d["sharp"]): votes.setdefault(tuple(np.round(f["law"], 4)), []).append((number.total(f), f["ladder"], f["marks"], 0, 0, f["law"], f["hand"]))
            else:
                for r in eye.number_frets(d, o): votes.setdefault(tuple(np.round(r[5], 4)), []).append(r)
        every.append((sorted(((np.mean([r[0] for r in v]), v[0]) for v in votes.values() if len(v) == P), key=lambda q: q[0]), len(own), new))
    chance, held = agree(seen, [R if R and new and R[0][1][1] >= number.NECK else [] for R, _, new in every])
    for cam, ((idx, d), (R, own, new), C, h) in enumerate(zip(seen, every, chance, held)):
        if not R: continue
        if new and C is None: info.append(dict(camera=cam, frames=len(idx), notes=own, no_neck=True, wires=round(float(R[0][1][1]), 2))); continue      # what was followed is not a neck: say nothing
        j = int(np.argmax(C)) if new else 0; b = R[j][1]; m = float(min([r[0] for k, r in enumerate(R) if k != j]) - R[j][0]) if len(R) > 1 else None; c = float(C[j]) if new else None
        hand[idx] = b[6][:len(idx)]; info.append(dict(camera=cam, frames=len(idx), notes=own, law=[round(float(v), 2) for v in b[5]], margin=None if m is None else round(m, 2), chance=None if c is None else round(c, 2), sure=bool(new and c >= number.SURE and (b[5][2] <= number.STEEP or h)), dots=round(float(b[2]), 2), wires=round(float(b[1]), 2)))
    good = [c for c in info if not c.get("no_neck")]
    eyes = bare.seer(seen, info, hand) if good else None; return [assign(ns, eyes) for ns in parts], hand, info
