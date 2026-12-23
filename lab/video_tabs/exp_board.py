"""The board net on real reels, on this Mac only (they are for testing: never trained on, never sent anywhere).

python exp_board.py WEIGHTS.pt [ID...] [--frames 12] [--once]        # WEIGHTS as train_board.py writes them; no ID: all with known frets, and those where the old finder failed

Known frets: two readers' letters in data/necks/truth.json, each letter a wire on the study's strip (data/necks/<id>_<camera>.json), brought into each frame by the study's tracker.
So an error here is ours or the tracker's. Every frame stands alone; the last column is what the frames say together (median), a fret counted as wrong from half a fret on.
Pictures to look at: data/necks/board_<id>_<camera>.jpg. --once: no second look at the neck cut out large."""
import json, pickle, argparse, time, warnings; warnings.simplefilter("ignore")
import cv2, numpy as np
from video_tabs import watch, boardnet as bn; from video_tabs.notes import DATA
from neck_kit import to_frame
N = DATA / "necks"; LOST = ("CmB4SANDlWq", "DgtqRC5hiYq", "Df2trDEg97J", "DYSEAanvGpG")       # captions, a curtain, a whole guitar taken for the neck


def known(k, d, truth, i):
    """(frets, their pixels in frame i) from the letters"""
    w = json.loads((N / f"{k}.json").read_text())["wires"]; a = [x for x in truth if x in w]; return np.array([truth[x] for x in a], float), np.array([to_frame(d, i, w[x], d["W"] / 2) for x in a])      # half way across, where a slanted wire is where its letter says


def reel(net, id_, T, many, twice):
    """rows for every camera of one reel"""
    v = DATA / f"reels/{id_}.mp4"; v = v if v.exists() else next((DATA / "..").glob(f"**/{id_}.mp4")); F = watch.frames(v); y0, y1, x0, x1 = watch.picture_box(F); F = F[:, y0:y1, x0:x1]; S = DATA / f"seen/{id_}.pkl"; cams = pickle.load(open(S, "rb"))[1] if S.exists() else [(np.arange(len(F)), None)]; R = []
    for c, (idx, d) in enumerate(cams):
        k = f"{id_}_{c}"; t = T.get(k, {}).get("frets") or {}; G = F[idx]; n = len(G)
        if n < 4: continue
        ok = np.arange(n) if d is None else np.flatnonzero(d["likeness"][:n] >= np.median(d["likeness"][:n]) - .02); pick = ok[np.linspace(0, len(ok) - 1, min(many, len(ok))).astype(int)]; rows, tiles = [], []; s = time.time()
        for i in pick:
            b = bn.look(net, G[i], twice); q = dict(frame=int(i), found=b is not None, score=0. if b is None else round(b.score, 2), sure=0. if b is None else round(b.sure, 1)); im = bn.drawn(G[i], b)
            if t:
                f, p = known(k, d, t, int(i)); h, w = im.shape[:2]; inn = (p[:, 0] > 0) & (p[:, 0] < w) & (p[:, 1] > 0) & (p[:, 1] < h)
                for a, (x, y) in zip(f[inn], p[inn]): cv2.circle(im, (int(x), int(y)), 4, (255, 0, 255), 1, cv2.LINE_AA); cv2.putText(im, "%d" % a, (int(x) + 3, int(y) - 3), 0, .4, (255, 0, 255), 1, cv2.LINE_AA)
                if b is not None and inn.sum() >= 3: e = b.fret(p[inn])[:, 0] - f[inn]; q.update(off=round(float(np.median(e)), 2), worst=round(float(np.abs(e).max()), 2), uneven=round(float(np.abs(e - np.median(e)).max()), 2))
            rows.append(q); z = 460 / max(im.shape[:2]); tiles.append(cv2.resize(im, None, fx=z, fy=z, interpolation=cv2.INTER_AREA))
        dt = (time.time() - s) / len(pick); h, w = max(q.shape[0] for q in tiles), max(q.shape[1] for q in tiles); tiles = [cv2.copyMakeBorder(q, 0, h - q.shape[0], 0, w - q.shape[1], cv2.BORDER_CONSTANT) for q in tiles]; m = 6 if w < h else 4; tiles += [np.zeros_like(tiles[0])] * (-len(tiles) % m); cv2.imwrite(str(N / f"board_{k}.jpg"), np.vstack([np.hstack(tiles[a:a + m]) for a in range(0, len(tiles), m)]), [cv2.IMWRITE_JPEG_QUALITY, 86])
        r = dict(key=k, frames=len(rows), found=float(np.mean([q["found"] for q in rows])), rows=rows, known=bool(t)); E = [q for q in rows if "off" in q]
        if E: off = np.array([q["off"] for q in E]); r.update(within3=sum(q["worst"] < .3 for q in E) / len(rows), within5=sum(q["worst"] < .5 for q in E) / len(rows), slipped=float((np.abs(off) > .5).mean()), error=float(np.median([q["worst"] for q in E])), uneven=float(np.median([q["uneven"] for q in E])), together=float(np.median(off)))
        R.append(r); print("%-15s found %2d of %2d" % (k, sum(q["found"] for q in rows), len(rows)), "| all known frets within .3: %.2f, within .5: %.2f | slipped a fret or more: %.2f | worst fret per frame %.2f, apart from the slip %.2f | together %+.2f %s" % (r["within3"], r["within5"], r["slipped"], r["error"], r["uneven"], r["together"], "right" if abs(r["together"]) < .5 else "WRONG") if E else "| " + ("nothing to compare" if t else "no known frets: look at the picture"), "| %.0f ms a frame" % (1000 * dt), flush=True)
    return R


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("weights"); p.add_argument("ids", nargs="*"); p.add_argument("--frames", type=int, default=12); p.add_argument("--once", action="store_true"); p.add_argument("--device"); a = p.parse_args(); cv2.setNumThreads(2); T = json.loads((N / "truth.json").read_text()); net = bn.load(a.weights, a.device); R = []
    for i in a.ids or list(dict.fromkeys([k.rsplit("_", 1)[0] for k, v in T.items() if v.get("frets")] + list(LOST))):
        try: R += reel(net, i, T, a.frames, not a.once)
        except Exception as e: print(i, "failed:", type(e).__name__, e, flush=True)
    K = [r for r in R if "error" in r]; (N / "board.json").write_text(json.dumps(R, indent=1))
    if K: print("\n%d necks with known frets: found in %.2f of frames, all known frets within .3 in %.2f, within .5 in %.2f; numbered right by the frames together: %d of %d" % (len(K), np.mean([r["found"] for r in K]), np.mean([r["within3"] for r in K]), np.mean([r["within5"] for r in K]), sum(abs(r["together"]) < .5 for r in K), sum(r["known"] for r in R)))
