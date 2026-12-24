"""Clips with cuts: find the shots, put shots from one camera together, read each camera on its own, join the hands."""
import cv2, numpy as np
from . import watch, eye, sharp, number, count, find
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


def look(F, raw=None):
    """What the pictures say, before any note is known: [(frame numbers, study)] and the reasons for cameras that failed."""
    out, lost = [], []
    for idx in [q for c in cameras(F) for q in parts(c)]:
        f = watch.take(F, idx); r = None if raw is None else watch.take(raw, idx)
        try:
            H = watch.hands(f); d, q = None, 0.
            try: d, q = study(f, H, r)
            except Exception as e: why = e
            if q < number.NECK and find.net() is not None:                 # that was no neck: ask our own vision model where it is
                ref = find.reference(f if r is None else r, min(1, 900 / max(f.shape[1:3])))
                if ref is not None:
                    d2, q2 = study(f, H, r, ref)
                    if d is None or q2 > q: d, q = d2, q2; d["found"] = "board net"
            if d is None: raise why
            if find.net() is not None: d["eye"] = find.votes(f if r is None else r, d)
            out.append((idx, d))
        except Exception as e: lost.append(f"camera of {len(idx)} frames: {type(e).__name__}: {e}")
    return out, lost


def fuse(seen, n, parts):
    """Number each camera's neck with the notes heard while it was on, then finger each guitar with every hand known.

    parts: the notes of each guitar heard (usually one). Two guitars vote on the numbering together and are fingered apart, both
    with the hand on screen: the picture does not say whose it is."""
    hand = np.full((n, 2), np.nan); info = []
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
        R = sorted(((np.mean([r[0] for r in v]), v[0]) for v in votes.values() if len(v) == P), key=lambda q: q[0])
        if not R: continue
        b = R[0][1]; m = float(R[1][0] - R[0][0]) if len(R) > 1 else None; c = float(number.chances([r[0] for r in R])[0]) if new else None
        if new and b[1] < number.NECK: info.append(dict(camera=cam, frames=len(idx), notes=len(own), no_neck=True, wires=round(float(b[1]), 2))); continue      # what was followed is not a neck: say nothing
        hand[idx] = b[6][:len(idx)]; info.append(dict(camera=cam, frames=len(idx), notes=len(own), law=[round(float(v), 2) for v in b[5]], margin=None if m is None else round(m, 2), chance=None if c is None else round(c, 2), sure=new and c >= number.SURE and b[5][2] <= number.STEEP, dots=round(float(b[2]), 2), wires=round(float(b[1]), 2)))
    good = [c for c in info if not c.get("no_neck")]
    return [assign(ns, eye.seer(hand) if good else None) for ns in parts], hand, info
