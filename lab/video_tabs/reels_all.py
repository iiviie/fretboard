"""All reels, video to tab, step by step, each step kept (data/ stays on this Mac).
python reels_all.py hear [ID...]    sound -> notes, as tab.py hears it          data/heard7/<id>.pkl
python reels_all.py look [ID...]    the studies of the pictures brought up to date: the better of the old study and the second try, the straightened neck, our own eye's
                                    vote; a camera without a neck is studied once more from where our own eye sees one      data/seen3/<id>.pkl
python reels_all.py fresh ID        a reel nobody has looked at yet: the guitar split off and heard while the picture is read      data/{rsep,heard7,seen,seen3}
python reels_all.py write [ID...]   both -> data/reels98/<id>.{json,txt} and data/reels_tabs.txt
--minutes N: stops in time and goes on with the same command."""
import sys, json, re, time, pickle, argparse, subprocess, tempfile, warnings; warnings.simplefilter("ignore"); import cv2, numpy as np
import tab; from video_tabs import watch, views, find, number, count, sharp; from video_tabs.notes import DATA; from concurrent.futures import ProcessPoolExecutor; from pathlib import Path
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
    n, seen, lost = pickle.load(open(DATA / f"seen/{k}.pkl", "rb")); F = watch.frames(DATA / f"reels/{k}.mp4"); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1]; out, say = [], []; table = watch.lift(raw)[0]
    cams = views.cameras(table[small(raw)]); old = [(np.asarray(i), d) for i, d in seen if d["strip"].shape[1] >= 998]; have = set(np.concatenate([i for i, _ in old]).tolist()) if old else set()          # narrower strips are from before 2026-12-24 and count wrong
    at = {int(c[0]): j for j, c in enumerate(cams)}; todo = sorted(old + [(q, None) for c in cams if np.mean([int(f) in have for f in c]) < .5 for q in views.parts(c)], key=lambda q: int(q[0][0]))
    for i, d in todo:
        r = watch.take(raw, i); d = laid(r, d); q = strength(d) if d else 0.; f = DATA / f"seen2/{k}_{at.get(int(i[0]), -1)}.pkl"; was = q
        if f.exists():
            i2, d2 = pickle.load(open(f, "rb"))
            if d2["strip"].shape[1] >= 998 and len(i2) and i2[0] == i[0]:
                r2 = watch.take(raw, i2); q2 = strength(laid(r2, d2))
                if q2 > q: i, d, q, r = i2, d2, q2, r2
        if q < number.NECK:                                                 # no neck yet: once more, from where today's eye sees one, at most 25 s at a time
            better = []
            for part in views.parts(i):
                r3 = watch.take(raw, part); ref = find.reference(r3, min(1, 900 / max(r3.shape[1:3])))
                if ref is None: continue
                try:
                    b = table[r3]; d2, q2 = views.study(b, watch.hands(b), r3, ref); d2["found"] = "board net"
                    if q2 > max(q, .3): better.append((part, d2, q2, r3))
                except Exception as e: say.append(f"{type(e).__name__}")
            if better:
                for part, d2, q2, r3 in better: d2["eye"] = find.votes(r3, d2); out.append((part, d2)); say.append("%d frames, ladder %.2f (was %.2f), %d frames speak" % (len(part), q2, was, len(d2["eye"])))
                continue
        if d is None: continue
        m = None if d.get("found") else views.missed(r, np.arange(len(r)), d)
        if m is not None and m >= views.GONE: b = table[r]; d2 = views.again(b, watch.hands(b), r, d, q); say += ["%.0f wires missed, %s" % (m, "kept all the same" if d2 is d else "studied again")]; q = q if d2 is d else strength(d2); d = d2
        d["eye"] = find.votes(r, d); out.append((i, d)); say.append("%d frames, ladder %.2f%s, %d frames speak" % (len(i), q, "" if q == was else " (was %.2f)" % was, len(d["eye"])))
    keep((n, out, lost), S / f"{k}.pkl"); return " | ".join(say) or "no camera"


def split(k):
    """the guitar alone, by the Rust splitter"""
    d = DATA / f"rsep/{k}"; g = d / "guitar.flac"; to = lambda *a: subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *map(str, a)], check=True)
    if g.exists(): return g
    d.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=d) as t:
        t = Path(t); to("-i", DATA / f"reels/{k}.mp4", "-vn", "-ar", 44100, "-ac", 2, t / "mix.wav")
        with open(d / "log", "w") as log: subprocess.run([str(tab.RS / "target/release/htdemucs-rs"), "separate", "-n", "megaguitar", "--weights", str(tab.RS / "weights"), "-o", str(t), "--mega-chunk-size", "441000", str(t / "mix.wav")], check=True, stdout=subprocess.DEVNULL, stderr=log)
        for a, b in (("mix.wav", "mix"), ("megaguitar/mix/no_guitar.wav", "no_guitar"), ("megaguitar/mix/guitar.wav", "guitar")): to("-i", t / a, d / f"{b}.part.flac"); (d / f"{b}.part.flac").rename(d / f"{b}.flac")
    return g


def fresh(k):
    """what is not there yet, sound and picture side by side"""
    if (H / f"{k}.pkl").exists() and (S / f"{k}.pkl").exists(): return "is there already"
    heard, seen, took = tab.both(DATA / f"reels/{k}.mp4", lambda: split(k))
    if not seen[0]: raise RuntimeError("; ".join(seen[2]))
    keep((heard, dict(tab.SURE)), H / f"{k}.pkl"); keep(seen, DATA / f"seen/{k}.pkl"); keep(seen, S / f"{k}.pkl"); return "%d notes, parts %s %s | seconds: %s" % (sum(len(ns) for _, ns in heard), [len(i) for i, _ in seen[1]], seen[2] or "", took)


def one(f):
    k = f.stem; heard, sure = pickle.load(open(f, "rb")); s = S / f"{k}.pkl"; n, seen, lost = pickle.load(open(s, "rb")) if s.exists() else (0, [], ["not looked at"]); done, hand, cams, voiced = tab.join(heard, n, seen); state, sureof, seenf = tab.said(done, seen, cams); state = state if s.exists() else "unseen"
    parts = [(g, [x for x in ns if x.get("fret") is not None]) for (g, _), ns in zip(heard, done)]; N = sum(len(ns) for _, ns in parts)
    e = sum(sure.get(g or "guitar", 0) * len(ns) for g, ns in parts) / max(N, 1); t = "\n\n".join((f"{g} guitar\n\n" if g else "") + tab.text(ns) for g, ns in parts); tuned = tab.TUNING["name"]; t = f"tuned {tuned}\n\n{t}" if tuned else t
    i = DATA / f"reels/{k}.info.json"; say = re.sub(r"\s+", " ", (json.loads(i.read_text()).get("description") or "")).strip()[:90] if i.exists() else ""
    info = dict(id=k, tuning=tuned or "standard, taken for granted", expects=round(e, 2), notes=N, frets=state, neck_seen=seenf, sure_of=sureof, guitars=len(parts), cameras=cams, problems=lost, caption=say); (O / f"{k}.json").write_text(json.dumps(dict(info=info, notes=[{q: (x[q] if isinstance(x[q], str) else round(float(x[q]), 3) if q in ("t", "off", "conf") else int(x[q])) for q in ("t", "off", "string", "fret", "midi", "how", "peak", "conf") if x.get(q) is not None} | ({"guitar": g} if g else {}) for g, ns in parts for x in ns]))); (O / f"{k}.txt").write_text(t); return info, t


def kept(k): return json.loads((O / f"{k}.json").read_text())["info"], (O / f"{k}.txt").read_text()


def write(ids=()):
    """all reels, or these, with the others as they were written last"""
    O.mkdir(exist_ok=True); every = sorted(H.glob("*.pkl"), key=lambda f: -f.stat().st_size); new = [f for f in every if not ids or f.stem in ids or not (O / f"{f.stem}.json").exists()]
    with ProcessPoolExecutor(min(4, max(1, len(new)))) as ex: R = list(ex.map(one, new)) + [kept(f.stem) for f in every if f not in new]
    order = {s: i for i, s in enumerate(tab.FRETS)}; R.sort(key=lambda r: (order[r[0]["frets"]], -r[0]["expects"])); c = {s: sum(r[0]["frets"] == s for r in R) for s in order}; line = "=" * 100
    head = f"""{len(R)} reels, from video to tab with no language model in the loop.
'expects' is the note score the pipeline gives itself. It puts clips in order, it does not measure them: clips with known answers that scored under .8 rated themselves .12 too high on average.
Nobody has checked these tabs. On 100 lesson clips with known tabs (acoustic and classical, clean sound) this pipeline got .89 of the notes and .83 of strings and frets right; distorted reels with a band are harder: .81 on four clips, and those were compared with another AI's tabs, not with a person's.
Standard tuning is taken for granted unless notes keep coming below the low E ({sum(r[0]['tuning'][:8] != 'standard' for r in R)} of these reels, marked 'tuned'). A guitar tuned down that never plays that low is not noticed: its fretted numbers are then all one off.
How far the frets can be trusted:
{chr(10).join(f"  {s} ({c[s]} reels): {m}" for s, m in tab.FRETS.items() if c[s])}
h hammer-on, p pull-off, / slide, 13b15 a bend: pressed at 13, pushed up to the pitch of 15. The time at each row is where it starts in the reel.
On 78 labelled licks 56 of 59 written slides were real, but four in ten slides were missed.
"""
    (DATA / "reels_tabs.txt").write_text(head + "".join(f"\n{line}\n{i['caption']}\nhttps://www.instagram.com/reel/{i['id']}/   expects {i['expects']:.2f}   frets: {i['frets']}   neck seen for {i['neck_seen']:.0%} of the notes\n\n{t}\n" for i, t in R))
    e = np.array([r[0]["expects"] for r in R]); print(len(R), "reels", c, "| expects: median %.2f, over .85: %d, under .65: %d" % (np.median(e), (e >= .85).sum(), (e < .65).sum()))


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("what"); p.add_argument("ids", nargs="*"); p.add_argument("--minutes", type=float, default=7); a = p.parse_args(); t0 = time.time()
    if a.what == "write": write(a.ids); sys.exit()
    if a.what == "fresh": [print(k, fresh(k), flush=True) for k in a.ids]; sys.exit()
    D, f = dict(hear=(H, hear), look=(S, look))[a.what]; D.mkdir(exist_ok=True); left = 0
    for k in a.ids or sorted(q.name[:-4] for q in (DATA / "reels").glob("*.mp4")):
        if (D / f"{k}.pkl").exists(): continue
        if a.what == "look" and not (DATA / f"seen/{k}.pkl").exists(): print(k, "has no study yet (study_reels.py)", flush=True); left += 1; continue
        if time.time() - t0 > a.minutes * 60: left += 1; continue
        t = time.time()
        try: print(k, f(k), "| %.0f s" % (time.time() - t), flush=True)
        except Exception as e: print(k, "failed", type(e).__name__, e, flush=True)
    print("left", left)
