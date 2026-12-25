"""Second kind of sheet: two whole frames with lettered wires, then the sharp neck in two halves, enlarged.   python neck_kit2.py ID...
Letters come from count.bars on the sharp picture, so they sit where the numbering looks. Also writes the sharp picture itself."""
import sys, json, pickle, cv2, numpy as np, warnings; warnings.simplefilter("ignore")
from video_tabs import follow, watch, count, sharp; from video_tabs.notes import DATA
from neck_kit import to_frame, name
O = DATA / "necks"; O.mkdir(exist_ok=True); W0 = 1800


def wires(pic):
    s = cv2.resize(pic, (1000, 96), interpolation=cv2.INTER_AREA); best = max((count.bars(s, k) for k in (0, 1, -1)), key=lambda b: (lambda G: max((g[0] for g in G), default=0))(count.rungs(b[0], b[1], b[3]) if len(b[0]) > 5 else [])); return [int(x) for x in best[0]][:52], best[2]


def sheet(F, d, w, lean):
    W = d["W"]; q = lambda x: float(np.clip(lean[0] * x + lean[1], -1.25, 1.25)); sl = lambda x, y: x + q(x) * (y - W / 2); n = min(len(F), len(d["cover"])); clean = -d["cover"][:n].mean(1) + 30 * (d["likeness"][:n] - 1); tops = []
    for a, b in ((0, n // 2), (n // 2, n)):
        i = a + int(np.argmax(clean[a:b])); f = F[i].copy(); k = 1000 / max(f.shape[:2]); k = max(k, 900 / f.shape[1]); f = cv2.resize(f, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)
        for j, x in enumerate(w):
            far = -.15 * W - (j % 2) * .2 * W; u, v = to_frame(d, i, sl(x, .08 * W), .08 * W) * k, to_frame(d, i, sl(x, far), far) * k
            if np.isfinite([*u, *v]).all() and np.abs([*u, *v]).max() < 5000:
                cv2.line(f, tuple(int(z) for z in u), tuple(int(z) for z in v), (0, 255, 255), 1, cv2.LINE_AA)
                for c, t in (((0, 0, 0), 3), ((0, 255, 255), 1)): cv2.putText(f, name(j), (int(v[0]) - 5, int(v[1])), 0, .5, c, t, cv2.LINE_AA)
        tops.append(f)
    h = max(t.shape[0] for t in tops); top = np.hstack([cv2.copyMakeBorder(t, 0, h - t.shape[0], 0, 10, cv2.BORDER_CONSTANT) for t in tops]); rows = [cv2.resize(top, (W0, int(top.shape[0] * W0 / top.shape[1])), interpolation=cv2.INTER_AREA)]
    P = d["sharp"]; g = cv2.cvtColor(P, cv2.COLOR_BGR2LAB); g[..., 0] = cv2.createCLAHE(2.5, (2, 8)).apply(g[..., 0]); P = cv2.cvtColor(g, cv2.COLOR_LAB2BGR); H = P.shape[0]
    for a, b in ((0, 560), (440, 1000)):
        k = W0 / (b - a); im = cv2.resize(P[:, int(a * 1.6):int(b * 1.6)], (W0, int(H * W0 / ((b - a) * 1.6))), interpolation=cv2.INTER_CUBIC); bar = np.zeros((40, W0, 3), "uint8"); hh = im.shape[0]
        for j, x in enumerate(w):
            if a - 5 < x < b + 5:
                X = int((x - a) * k); cv2.putText(bar, name(j), (X - 8, 26), 0, .7, (0, 255, 255), 2, cv2.LINE_AA); t, m = (int((sl(x, y) - a) * k) for y in (.32 * W, .68 * W)); cv2.line(im, (t, int(.32 * hh)), (t, int(.36 * hh)), (0, 255, 255), 2); cv2.line(im, (m, int(.64 * hh)), (m, int(.68 * hh)), (0, 255, 255), 2)
        rows += [bar, im]
    return np.vstack(rows)


def one(k):
    follow.threads(1)
    try:
        F = watch.frames(DATA / f"reels/{k}.mp4"); y0, y1, x0, x1 = watch.picture_box(F); F = F[:, y0:y1, x0:x1]; o = []
        for c, (idx, d) in enumerate(pickle.load(open(DATA / f"seen/{k}.pkl", "rb"))[1]):
            f = F[idx]
            if "sharp" not in d: T, V, _, _ = sharp.stack(f, d); d["sharp"] = sharp.picture(T, V, d["strip"])
            cv2.imwrite(str(O / f"{k}_{c}.sharp.png"), d["sharp"]); w, lean = wires(d["sharp"]); cv2.imwrite(str(O / f"{k}_{c}.jpg"), sheet(f, d, w, lean), [cv2.IMWRITE_JPEG_QUALITY, 86]); (O / f"{k}_{c}.json").write_text(json.dumps(dict(id=k, camera=c, frames=len(idx), wires={name(j): x for j, x in enumerate(w)}))); o.append((k, c, len(w)))
        return o
    except Exception as e: return [(k, "failed", repr(e))]


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(2) as ex:
        for r in ex.map(one, sys.argv[1:]): print(r, flush=True)
