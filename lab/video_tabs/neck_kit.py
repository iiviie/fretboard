"""Pictures from which a person can say which fret is which -> data/necks/<id>_<camera>.jpg + .json   python neck_kit.py ID...
Top: two whole frames, wires lettered along the neck. Below: the neck cut out of the clearest frames and of the average, same letters."""
import sys, json, pickle, cv2, numpy as np, warnings; warnings.simplefilter("ignore")
from video_tabs import watch, frets; from video_tabs.notes import DATA
O = DATA / "necks"; O.mkdir(exist_ok=True); W0 = 1800
name = lambda i: chr(65 + i) if i < 26 else "A" + chr(65 + i - 26)


def to_frame(d, i, x, y):
    """strip point -> point in the (cropped) frame number i of this camera"""
    C, W, L = d["cut"], d["W"], d["cut"]["L"]
    for top, bot in reversed(C["bent"]): j = int(np.clip(x, 0, L - 1)); y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
    q = np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"] @ np.array([x, y, 1.0]); return q[:2] / q[2]


def wires(d):
    pr, lean = frets.profile(d["strip"], True); p = np.nan_to_num(pr); p = cv2.GaussianBlur(p[None].astype("float32"), (0, 0), 1.3)[0]
    pk = [int(i) for i in np.flatnonzero((p >= np.roll(p, 1)) & (p > np.roll(p, -1)) & (p > .16))]; out = []
    for i in sorted(pk, key=lambda i: -p[i]):
        if all(abs(i - j) > 9 for j in out): out.append(i)
    return sorted(out)[:52], lean


def sheet(F, d, w, lean):
    W, L = d["W"], d["cut"]["L"]; sl = lambda x, y: x + np.clip(lean[0] * x + lean[1], -1.25, 1.25) * (y - W / 2); clean = -d["cover"].mean(1) + 30 * (d["likeness"] - 1); n = len(F)
    picks = [int(np.argmax(np.where(np.arange(n) < n // 2, clean[:n], -1e9))), int(np.argmax(np.where(np.arange(n) >= n // 2, clean[:n], -1e9)))]; rows = []; tops = []
    for i in picks:
        f = F[i].copy(); k = 900 / f.shape[1] if f.shape[1] > f.shape[0] else 1150 / f.shape[0]; f = cv2.resize(f, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)
        for j, x in enumerate(w):
            a, b = to_frame(d, i, sl(x, .1 * W), .1 * W) * k, to_frame(d, i, sl(x, -.12 * W - (j % 2) * .2 * W), -.12 * W - (j % 2) * .2 * W) * k
            if np.isfinite([*a, *b]).all() and np.abs([*a, *b]).max() < 5000: cv2.line(f, tuple(int(v) for v in a), tuple(int(v) for v in b), (0, 255, 255), 1, cv2.LINE_AA); cv2.putText(f, name(j), (int(b[0]) - 5, int(b[1])), 0, .5, (0, 0, 0), 3, cv2.LINE_AA); cv2.putText(f, name(j), (int(b[0]) - 5, int(b[1])), 0, .5, (0, 255, 255), 1, cv2.LINE_AA)
        tops.append(f)
    h = max(t.shape[0] for t in tops); top = np.hstack([cv2.copyMakeBorder(t, 0, h - t.shape[0], 0, 10, cv2.BORDER_CONSTANT) for t in tops]); r = W0 / top.shape[1]; rows.append(cv2.resize(top, (W0, int(top.shape[0] * r)), interpolation=cv2.INTER_AREA))
    # the neck itself, larger than in the study: cut from the raw frames
    H = 200; cut = lambda i: cv2.remap(F[i], *[m.astype("float32") for m in grid(d, i, W0, H, L, W)], cv2.INTER_CUBIC)
    best = np.argsort(-clean[:n])[:40]; med = np.median(np.stack([cut(int(i)) for i in best[::2]]), 0).astype("uint8")
    for im, t in ((cut(picks[0]), "one frame"), (cut(picks[1]), "one frame"), (med, "average of clear frames")):
        bar = np.zeros((34, W0, 3), "uint8"); cv2.putText(bar, t, (4, 32), 0, .35, (120, 120, 120), 1)
        for j, x in enumerate(w): X = int(sl(x, 0) / L * W0); cv2.putText(bar, name(j), (X - 6, 14 + 14 * (j % 2)), 0, .5, (0, 255, 255), 1, cv2.LINE_AA); cv2.line(bar, (X, 30), (X, 33), (0, 255, 255), 1)
        rows += [bar, im]
    return np.vstack(rows)


def grid(d, i, w, h, L, W):
    X = np.linspace(0, L - 1, w); Y = np.linspace(0, W - 1, h); x = np.tile(X, (h, 1)); y = np.tile(Y[:, None], (1, w)); C = d["cut"]
    for top, bot in reversed(C["bent"]): j = X.astype(int); y = top[j] + (y / W - .2) / .6 * (bot[j] - top[j])
    q = np.diag([C["fx"], C["fx"], 1]) @ C["M"][i] @ C["A"]; p = np.stack([x, y, np.ones_like(x)]).reshape(3, -1); z = q @ p; return (z[0] / z[2]).reshape(h, w), (z[1] / z[2]).reshape(h, w)


if __name__ == "__main__":
    for k in sys.argv[1:]:
        try:
            v = DATA / f"reels/{k}.mp4"; v = v if v.exists() else next(p for p in (DATA / "..").glob(f"**/{k}.mp4")); F = watch.frames(v); y0, y1, x0, x1 = watch.picture_box(F); F = F[:, y0:y1, x0:x1]
            for c, (idx, d) in enumerate(pickle.load(open(DATA / f"seen/{k}.pkl", "rb"))[1]):
                w, lean = wires(d); cv2.imwrite(str(O / f"{k}_{c}.jpg"), sheet(F[idx], d, w, lean), [cv2.IMWRITE_JPEG_QUALITY, 88]); (O / f"{k}_{c}.json").write_text(json.dumps(dict(id=k, camera=c, frames=len(idx), wires={name(j): x for j, x in enumerate(w)}))); print(k, c, len(w), "wires", flush=True)
        except Exception as e: print(k, "failed", type(e).__name__, e, flush=True)
