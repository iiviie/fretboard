"""All reels, video to tab, step by step, each step kept (data/ stays on this Mac).
python reels_all.py hear [ID...]    sound -> notes, as tab.py hears it          data/heard7/<id>.pkl
python reels_all.py look [ID...]    the studies of the pictures brought up to date: the better of the old study and the second try, the straightened neck, our own eye's
                                    vote; a camera without a neck is studied once more from where our own eye sees one      data/seen3/<id>.pkl
python reels_all.py write           both -> data/reels98/<id>.{json,txt} and data/reels_tabs.txt
--minutes N: stops in time and goes on with the same command."""
import sys, json, re, time, pickle, argparse, warnings; warnings.simplefilter("ignore"); import cv2, numpy as np
import tab; from video_tabs import watch, views, find, number, count, sharp; from video_tabs.notes import DATA
H, S, O = (DATA / d for d in ("heard7", "seen3", "reels98"))


def keep(x, f): tmp = f.with_suffix(".part"); pickle.dump(x, open(tmp, "wb")); tmp.rename(f)
def strength(d): G = count.ladder(d["sharp"], top=1)[0] if d.get("sharp") is not None else []; return float(G[0][0]) if G else 0.


def small(F): k = 160 / max(F.shape[1:3]); return np.stack([cv2.resize(f, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) for f in F])     # enough to find the cuts in


def hear(k): h = tab.hear(DATA / f"rsep/{k}/guitar.flac"); keep((h, dict(tab.SURE)), H / f"{k}.pkl"); return " ".join(f"{n or 'guitar'} {len(ns)} notes, expects {tab.SURE.get(n or 'guitar')}" for n, ns in h)


def laid(r, d):
    """the straightened neck, where it is missing or from before 2026-12-24, when it was often a loose average"""
    if d is not None and "laid" not in d: T, V, _, q = sharp.stack(r, d); d["sharp"] = sharp.picture(T, V, d["strip"]); d["laid"] = int((q > 0).sum())
    return d


def look(k):
    n, seen, lost = pickle.load(open(DATA / f"seen/{k}.pkl", "rb")); F = watch.frames(DATA / f"reels/{k}.mp4"); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1]; out, say = [], []; have = {int(i[0]): (i, d) for i, d in seen}
    for c, idx in enumerate(views.cameras(watch.brighten(small(raw))[0])):
        i, d = have.pop(int(idx[0]), (idx, None)); d = None if d is not None and d["strip"].shape[1] < 998 else d; r = raw[i]          # narrower strips are from before 2026-12-24 and count wrong
        d = laid(r, d)
        q = strength(d) if d else 0.; f = DATA / f"seen2/{k}_{c}.pkl"; was = q
        if f.exists():
            i2, d2 = pickle.load(open(f, "rb"))
            if d2["strip"].shape[1] >= 998 and len(i2) and i2[0] == i[0]:
                q2 = strength(laid(raw[i2], d2))
                if q2 > q: i, d, q = i2, d2, q2; r = raw[i]
        if q < number.NECK:                                                 # no neck yet: once more, from where today's eye sees one
            b = watch.brighten(r)[0]; ref = find.reference(r, min(1, 900 / max(r.shape[1:3])))
            if ref is not None:
                try:
                    d2, q2 = views.study(b, watch.hands(b), r, ref)
                    if d is None or q2 > q: d, q = d2, q2; d["found"] = "board net"
                except Exception as e: say.append(f"{type(e).__name__}")
        if d is None: continue
        d["eye"] = find.votes(r, d); out.append((i, d)); say.append("camera %d: %d frames, ladder %.2f%s, %d frames speak" % (c, len(i), q, "" if q == was else " (was %.2f)" % was, len(d["eye"])))
    if have: say.append("studies without a camera: %s" % [len(v[0]) for v in have.values()])
    keep((n, out, lost), S / f"{k}.pkl"); return " | ".join(say) or "no camera"


def write():
    O.mkdir(exist_ok=True); R = []
    for f in sorted(H.glob("*.pkl")):
        k = f.stem; heard, sure = pickle.load(open(f, "rb")); s = S / f"{k}.pkl"; n, seen, lost = pickle.load(open(s, "rb")) if s.exists() else (0, [], ["not looked at"]); done, hand, cams, voiced = tab.join(heard, n, seen); state, sureof, seenf = tab.said(done, seen, cams); state = state if s.exists() else "unseen"
        parts = [(g, [x for x in ns if x.get("fret") is not None]) for (g, _), ns in zip(heard, done)]; N = sum(len(ns) for _, ns in parts)
        e = sum(sure.get(g or "guitar", 0) * len(ns) for g, ns in parts) / max(N, 1); t = "\n\n".join((f"{g} guitar\n\n" if g else "") + tab.text(ns) for g, ns in parts)
        i = DATA / f"reels/{k}.info.json"; say = re.sub(r"\s+", " ", (json.loads(i.read_text()).get("description") or "")).strip()[:90] if i.exists() else ""
        info = dict(id=k, expects=round(e, 2), notes=N, frets=state, neck_seen=seenf, sure_of=sureof, guitars=len(parts), cameras=cams, problems=lost, caption=say); (O / f"{k}.json").write_text(json.dumps(dict(info=info, notes=[{q: (x[q] if isinstance(x[q], str) else round(float(x[q]), 3) if q in ("t", "off", "conf") else int(x[q])) for q in ("t", "off", "string", "fret", "midi", "how", "peak", "conf") if x.get(q) is not None} | ({"guitar": g} if g else {}) for g, ns in parts for x in ns]))); (O / f"{k}.txt").write_text(t); R.append((info, t))
    order = {s: i for i, s in enumerate(tab.FRETS)}; R.sort(key=lambda r: (order[r[0]["frets"]], -r[0]["expects"])); c = {s: sum(r[0]["frets"] == s for r in R) for s in order}; line = "=" * 100
    head = f"""{len(R)} reels, from video to tab with no language model in the loop.
'expects' is the note score the pipeline gives itself. It puts clips in order, it does not measure them: clips with known answers that scored under .8 rated themselves .12 too high on average.
Nobody has checked these tabs. How far the frets can be trusted:
{chr(10).join(f"  {s} ({c[s]} reels): {m}" for s, m in tab.FRETS.items() if c[s])}
h hammer-on, p pull-off, / slide, 13b15 a bend: pressed at 13, pushed up to the pitch of 15. The time at each row is where it starts in the reel.
"""
    (DATA / "reels_tabs.txt").write_text(head + "".join(f"\n{line}\n{i['caption']}\nhttps://www.instagram.com/reel/{i['id']}/   expects {i['expects']:.2f}   frets: {i['frets']}   neck seen for {i['neck_seen']:.0%} of the notes\n\n{t}\n" for i, t in R))
    e = np.array([r[0]["expects"] for r in R]); print(len(R), "reels", c, "| expects: median %.2f, over .85: %d, under .65: %d" % (np.median(e), (e >= .85).sum(), (e < .65).sum()))


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("what"); p.add_argument("ids", nargs="*"); p.add_argument("--minutes", type=float, default=7); a = p.parse_args(); t0 = time.time()
    if a.what == "write": write(); sys.exit()
    D, f = dict(hear=(H, hear), look=(S, look))[a.what]; D.mkdir(exist_ok=True); left = 0
    for k in a.ids or sorted(q.name[:-4] for q in (DATA / "reels").glob("*.mp4")):
        if (D / f"{k}.pkl").exists(): continue
        if a.what == "look" and not (DATA / f"seen/{k}.pkl").exists(): print(k, "has no study yet (study_reels.py)", flush=True); left += 1; continue
        if time.time() - t0 > a.minutes * 60: left += 1; continue
        t = time.time()
        try: print(k, f(k), "| %.0f s" % (time.time() - t), flush=True)
        except Exception as e: print(k, "failed", type(e).__name__, e, flush=True)
    print("left", left)
