"""Faster, with the same answers: what today's code says on three pieces of film is kept once, and every faster version has to say it again.
python speed.py gold [CLIP...]                 run the code as it is, twice (is it the same both times?), and keep inputs, answers and seconds in data/speed/gold (about 3 GB, stays on this Mac)
python speed.py parts [NAME...]      hand the kept inputs to the functions as they are now: same answers? how long?      names: neck.settle eye.square_up ...
python speed.py whole [CLIP...]      the whole study of a clip, compared by what it leads to: the straightened neck, the hands, the numbering, the notes
python speed.py reel [CLIP...]       a whole reel as reel.sh does it, sound and picture side by side, against the tab it got before; writes nothing into data/
Clips: a (neck given), b, c. Times count only when nothing else is running."""
import sys, io, time, pickle, hashlib, importlib, warnings; warnings.simplefilter("ignore"); import cv2, numpy as np
from video_tabs import watch, views, find, number, eye, neck, frets, fingers, sharp, count; from video_tabs.notes import DATA, private
G = DATA / "speed/gold"; KEEP = {"watch.hands": 1, "neck.reference": 1, "neck.level": 1, "neck.settle": 1, "neck.track": 3, "neck.unslip": 1, "eye.square_up": 2, "frets.profile": 12, "frets.laws": 2, "frets.snug": 2, "frets.rows": 2, "neck.ladder": 12, "neck.search": 2, "fingers.find": 1, "sharp.stack": 1, "sharp.picture": 1, "count.ladder": 2, "count.read": 1, "find.reference": 1, "find.votes": 1, "number.features": 1, "eye.hand_at": 2}
MANY = {"frets.profile": 40, "neck.ladder": 40, "eye.hand_at": 8}          # called all the time: every so-manieth call is kept


class Out(pickle.Pickler):
    """big arrays lie beside the pickle, once each"""
    def persistent_id(s, x):
        if not isinstance(x, np.ndarray) or x.nbytes < 2e7: return None
        x = np.ascontiguousarray(x); h = hashlib.sha1(x.tobytes()).hexdigest()[:16]; p = G / f"{h}.npy"
        if not p.exists(): np.save(p, x)
        return h
class In(pickle.Unpickler):
    def persistent_load(s, h): return np.load(G / f"{h}.npy", mmap_mode="c")
def dump(x, p): b = io.BytesIO(); Out(b, protocol=5).dump(x); p.write_bytes(b.getvalue())
def load(p): return In(open(p, "rb")).load()


def clip(c):
    """(untouched frames, the neck to start from or None, the reel, the first frame)"""
    k, a, b, given = private("speed")[c]; F = watch.frames(DATA / f"reels/{k}.mp4"); y0, y1, x0, x1 = watch.picture_box(F); raw = F[a:b, y0:y1, x0:x1].copy(); return raw, find.reference(raw, min(1, 900 / max(raw.shape[1:3]))) if given else None, k, a


def heard(k, a, n):
    """the notes of this piece, on its own clock"""
    h = pickle.load(open(DATA / f"heard7/{k}.pkl", "rb"))[0]; return [dict(x, t=x["t"] - a / watch.FPS, off=x["off"] - a / watch.FPS) for _, ns in h for x in ns if 0 <= x["t"] * watch.FPS - a < n - 1]


def study(c, took=None):
    raw, ref, k, a = clip(c); b = watch.lift(raw)[0][raw]; t = time.time(); d, q = views.study(b, watch.hands(b), raw, ref); d["eye"] = find.votes(raw, d); s = time.time() - t; ns = heard(k, a, len(raw)); done, hand, cams = views.fuse([(np.arange(len(raw)), d)], len(raw), [ns]); return dict(d=d, q=q, notes=[(round(n["t"], 3), n["midi"], n.get("string"), n.get("fret")) for n in done[0]], hand=hand, cams=cams, seconds=s, all=time.time() - t)


def far(a, b, at=""):
    """[(where, how far apart)] of two answers, the worst first"""
    if isinstance(a, dict): return [x for k in a for x in (far(a[k], b[k], f"{at}.{k}") if k in b else [(f"{at}.{k} is gone", np.inf)])]
    if isinstance(a, (list, tuple)): return [(f"{at} length {len(a)} {len(b)}", np.inf)] if len(a) != len(b) else [x for i, (u, v) in enumerate(zip(a, b)) for x in far(u, v, f"{at}[{i}]")]
    if isinstance(a, (np.ndarray, float, int, np.generic)) and not isinstance(a, bool):
        u, v = np.asarray(a), np.asarray(b)
        if u.shape != v.shape: return [(f"{at} shape {u.shape} {v.shape}", np.inf)]
        if u.dtype.kind not in "fiub" or not u.size: return []
        u, v = u.astype("float64"), v.astype("float64"); g = np.isfinite(u) != np.isfinite(v); e = np.abs(u - v); e = np.where(np.isfinite(u) & np.isfinite(v), e, 0); return [(at, np.inf if g.any() else float(e.max()))]
    return [] if a is None and b is None or a == b or not isinstance(a, (str, bool, type(None))) else [(f"{at} {a!r} {b!r}", np.inf)]


def told(E, bar=1e-6): E = sorted((x for x in E if x[1] > bar), key=lambda x: -x[1]); return "same" if not E else "DIFFERENT in %d places: " % len(E) + ", ".join("%s by %.3g" % x for x in E[:4])


def verdict(g, r):
    """two whole studies by what they lead to"""
    M = np.abs(np.asarray(g["d"]["strip"], float) - np.asarray(r["d"]["strip"], float)).mean() if g["d"]["strip"].shape == r["d"]["strip"].shape else np.inf; same = [x[2:] == y[2:] for x, y in zip(g["notes"], r["notes"])]; h = np.nanmax(np.abs(g["hand"] - r["hand"])) if np.isfinite(g["hand"]).any() and np.isfinite(r["hand"]).any() else 0.
    return "every number: %s | ladder %.3f was %.3f, straightened neck off by %.1f grey levels, hand by at most %.2f frets, notes on the same string and fret %d of %d, sure %s was %s" % (told(far(g["d"], r["d"])), r["q"], g["q"], M, h, sum(same), len(same), [x.get("chance") for x in r["cams"]], [x.get("chance") for x in g["cams"]])


def gold(clips=()):
    G.mkdir(parents=True, exist_ok=True)
    for c in clips or private("speed"):
        first = study(c); kept = {n: [] for n in KEEP}; calls = dict.fromkeys(KEEP, 0); secs = dict.fromkeys(KEEP, 0.); real = {}
        def watcher(n, f):
            def w(*a, **k):
                calls[n] += 1; i = None
                if (calls[n] - 1) % MANY.get(n, 1) == 0 and len(kept[n]) < KEEP[n]: i = len(kept[n]); kept[n].append(None); dump((a, k), G / f"{c}.{n}.{i}.in")
                t = time.time(); r = f(*a, **k); s = time.time() - t; secs[n] += s
                if i is not None: dump((r, s), G / f"{c}.{n}.{i}.out"); kept[n][i] = s
                return r
            return w
        for n in KEEP: m, f = n.split("."); m = importlib.import_module(f"video_tabs.{m}"); real[n] = (m, f, getattr(m, f)); setattr(m, f, watcher(n, real[n][2]))
        try: r = study(c)
        finally:
            for m, f, g in real.values(): setattr(m, f, g)
        dump(dict(r, seconds=first["seconds"], calls=calls), G / f"{c}.whole"); print("%s: %.1f s (%.1f with the numbering) | again: %s | calls %s" % (c, first["seconds"], first["all"], verdict(first, r), {n: v for n, v in calls.items() if v}), flush=True)


def parts(names):
    for p in sorted(G.glob("*.in")):
        c, n = p.name.split(".")[0], ".".join(p.name.split(".")[1:3])
        if names and n not in names: continue
        o = p.with_suffix(".out")
        if not o.exists(): continue
        (a, k), (r, s) = load(p), load(o); m, f = n.split("."); f = getattr(importlib.import_module(f"video_tabs.{m}"), f); t = time.time(); z = f(*a, **k); s2 = time.time() - t; small = s < .05
        if small: t = time.time(); [f(*load(p)[0], **k) for _ in range(5)]; s2 = min(s2, (time.time() - t) / 5)
        print("%-24s %8.3f s was %8.3f (x%.1f)  %s" % (p.stem, s2, s, s / max(s2, 1e-6), told(far(r, z))), flush=True)


def reel(c):
    import json, tempfile, tab; from pathlib import Path; k = private("speed")[c][0]; v = DATA / f"reels/{k}.mp4"; t = time.time()
    with tempfile.TemporaryDirectory() as o: heard, (n, seen, lost), took = tab.both(v, lambda: tab.isolate(v, Path(o)))
    t1 = time.time(); done, hand, cams, _ = tab.join(heard, n, seen); t2 = time.time(); was = json.loads((DATA / f"reels98/{k}.json").read_text())["notes"]; new = [x for ns in done for x in ns if x.get("fret") is not None]; near = [next((x for x in new if x["midi"] == w["midi"] and abs(x["t"] - w["t"]) < .02), None) for w in was]
    print("%s: %.0f s in all | side by side %.0f s %s, joining %.0f s | %d notes, were %d; %d heard again, %d of them on the same string and fret | parts %s %s, sure %s" % (c, t2 - t, t1 - t, took, t2 - t1, len(new), len(was), sum(x is not None for x in near), sum(x is not None and (x["string"], x["fret"]) == (w["string"], w["fret"]) for x, w in zip(near, was)), [len(i) for i, _ in seen], lost or "", [(x.get("chance"), x.get("sure")) for x in cams]), flush=True)


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["gold"]: gold(a[1:])
    elif a[:1] == ["parts"]: parts(a[1:])
    elif a[:1] == ["whole"]:
        for c in a[1:] or private("speed"): g = load(G / f"{c}.whole"); r = study(c); print("%s: %.1f s, was %.1f | %s" % (c, r["seconds"], g["seconds"], verdict(g, r)), flush=True)
    elif a[:1] == ["reel"]: [reel(c) for c in a[1:] or "b"]
    else: sys.exit(__doc__)
