"""One command: guitar video in, tab out.   uv run python tab.py video.mp4 [out-name] [--guitar isolated.wav]

ffmpeg -> Rust splitter (guitar alone) -> trained ear -> notes       (sound: what and when)
ffmpeg -> Apple hand pose -> fret wires -> fret numbers -> hand    (video: where)
both   -> string and fret for every note
"""
import sys, json, time, pickle, subprocess, argparse, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from video_tabs import ear, bare, hear as ears, watch, views
from video_tabs import finger, tuning
from video_tabs.notes import DATA

RS = Path.home() / "htdemucs-rs"


def isolate(video, out):
    out.mkdir(parents=True, exist_ok=True); wav = out / "mix.wav"; g = out / "sep/mix/guitar.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-ar", "44100", "-ac", "2", str(wav)], check=True)
    if not g.exists():
        with subprocess.Popen([str(RS / "target/release/htdemucs-rs"), "separate", "-n", "megaguitar", "--weights", str(RS / "weights"), "-o", str(out / "sep"), "-q", "--mega-chunk-size", "441000", str(wav)], stdout=subprocess.DEVNULL) as p:
            try:
                if BIG: ears.ready(BIG, str(TAB) if TAB.exists() else None)  # it works on the graphics chip alone: time to read the listeners from the disk
                p.wait()
            except BaseException: p.kill(); raise
        if p.returncode: raise subprocess.CalledProcessError(p.returncode, p.args)
        found = sorted((out / "sep").rglob("guitar.wav")); g = found[0]
    return g


EAR = Path(__file__).parent / "models/ear-b1.onnx"; BIG = sorted((DATA / "models/live").glob("*.pth"))  # the big ears in use; without them the small one listens alone
TAB = DATA / "models/live/tab.pt"  # our own model: which string
SURE = {}  # the score it expects of itself (F of the notes), per guitar: close to the truth on clips with known answers


def hear(wav):
    """[(guitar's name, notes)]: one guitar, or two when they are panned apart"""
    y, sr = sf.read(wav, dtype="float32", always_2d=True); G = ears.guitars(y, sr, BIG, str(TAB) if TAB.exists() else None) if BIG else [("", ear.transcribe(y.mean(1), sr, str(EAR), fuse="auto"), {})]
    SURE.clear(); SURE.update({k or "guitar": round(i["expect"], 2) for k, _, i in G if "expect" in i}); return [(k, [{**n, "how": n.get("how", "pick")} for n in ns]) for k, ns, _ in G]


def see(video, at_once=1):
    F = watch.frames(video, most=1.2e9 if at_once < 2 else 0); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1]      # with others at work beside it, the frames stay on the disk
    return len(raw), *views.look(watch.Bright(raw), raw, at_once)


def both(video, guitar, at_once=1):
    """Sound and picture side by side: (what was heard, (frames, studies, problems), seconds of each). guitar: gives the file with the guitar alone. at_once: parts of the picture read side by side; two took 52 s for a reel that takes 57 with one, and 4.6 GB for 3.7. The picture has processes of its own: in one with the sound, each kept the other waiting."""
    took = {}
    def clock(k, f, *x):
        z = time.time(); r = f(*x); took[k] = round(time.time() - z, 1); return r
    with ProcessPoolExecutor(1, mp_context=get_context("spawn"), initializer=watch.leash) as ex:
        z = time.time(); eyes = ex.submit(see, video, at_once); eyes.add_done_callback(lambda _: took.update(video=round(time.time() - z, 1)))
        try: heard = clock("pitch", hear, clock("split", guitar))
        except BaseException: [p.kill() for p in list(ex._processes.values())]; raise                                        # nobody waits for the picture any more
        try: seen = eyes.result()
        except Exception as e: seen = 0, [], [f"{type(e).__name__}: {e}"]
    return heard, seen, took


def text(ns, width=96, per=None):
    """Plain tab, spaced by time: `per` columns a second, more where notes crowd. A chord stands in one column; every row says when it starts."""
    ns = [n for n in sorted(ns, key=lambda n: n["t"]) if n.get("string") is not None]; G = []; out = []                    # heard, but no free string: left out
    for n in ns: G[-1].append(n) if G and n["t"] - G[-1][0]["t"] < .05 and n["string"] not in [m["string"] for m in G[-1]] else G.append([n])
    def sign(n): return {"hammer": "h", "pull": "p", "slide": "/"}.get(n["how"], "") + str(n["fret"]) + (f"b{n['fret'] + n['peak'] - n['midi']}" if n["how"] == "bend" and n.get("peak", 0) > n["midi"] else "b" if n["how"] == "bend" else "")
    if per is None:  # room enough that all but the very fastest notes stand where they are played
        need = [(max(len(sign(n)) for n in a) + 1) / max(.05, b[0]["t"] - a[0]["t"]) for a, b in zip(G, G[1:])]; per = min(32., max(14., float(np.percentile(need, 85)))) if need else 14.
    i = 0
    while i < len(G):
        t0 = G[i][0]["t"]; rows = [["-"] * width for _ in range(6)]; last = -2
        while i < len(G):
            S = [(n["string"], sign(n)) for n in G[i]]; w = max(len(s) for _, s in S); c = max(int(round((G[i][0]["t"] - t0) * per)), last + 2)
            if c + w > width: break
            for st, s in S: rows[st][c:c + len(s)] = s
            last = c + w - 1; i += 1
        out.append(f"{t0:.1f}s\n" + "\n".join(nm + "|" + "".join(r) for nm, r in zip("eBGDAE", rows)))
    return "\n\n".join(out)


TUNING = {}  # what join() last took the guitar to be tuned to: name, None for standard
VOICE = .4      # the say of a string's sound. Recordings with true strings, player 3 and EGDB held out, simulated hand: right string .78 .80 .78 .92 at .15, .80 .81 .80 .95 at .4, best near .6; the four filmed clips are flat from .15 to .6 (.816-.810), and on reels the sound is less reliable


def join(heard, n, seen):
    """what was heard and what was seen -> (notes with string and fret, per guitar; the hand; what each camera says; whether the sound had a say in the strings)"""
    TUNING["name"], t = tuning.guess([x for _, ns in heard for x in ns]); finger.TUNE[:] = t; heard = [(g, [dict(x) for x in ns]) for g, ns in heard]      # the strings' sound is tuned to the song below: in a copy, or a second join with the same notes would tune it twice
    if any(t): [tuning.voice(ns, t) for _, ns in heard]
    try: return _join(heard, n, seen)
    finally: finger.TUNE[:] = [0] * 6


def _join(heard, n, seen):
    fresh = lambda: [[dict(x) for x in ns] for _, ns in heard]; finger.W["voice"] = 0.; done, hand, cams = views.fuse(seen, n, fresh()); voiced = any(x.get("voice") is not None for _, ns in heard for x in ns)
    if voiced:  # what the strings sound like has a vote (its weight: exp_voice.py, on recordings with known strings), tuned to this song by the notes with a hand; without any camera it is all there is, and counts double
        onscreen = lambda x: 0 <= int(x["t"] * watch.FPS) < len(hand) and np.isfinite(hand[int(x["t"] * watch.FPS)]).all(); tuned = False
        for (_, ns), d in zip(heard, done):
            K = [bool(cams) and onscreen(x) for x in ns]; ok = ears.calibrate(ns, d, K); tuned |= ok
            for x, k in zip(ns, K): x["voice"] = x["voice"] * (1. if k or ok else 2.)                               # of the weight VOICE below
        finger.W["voice"] = VOICE; eyes = bare.seer(seen, cams, hand) if any(not c.get("no_neck") for c in cams) else None; done = [finger.assign(ns, eyes) for ns in fresh()]     # the neck keeps the numbers it got without the strings' sound: that was fitted to them
    done = [finger.tidy(ns) for ns in done]
    return done, hand, cams, voiced


FRETS = dict(sure="the neck was read, its numbering is as good as certain (where it could be checked: right on 34 of 35 reel necks and 76 of 78 lesson clips), and the hand was on screen for nearly all notes", partly="numbering as good as certain, but over a tenth of the notes were played with no hand in sight: those frets are a guess",
             unsure="the neck was read, but the hand may be too low or too high on it", sound="no neck could be read: strings and frets are the ones the sound suggests", unseen="the picture was not looked at")


def said(done, seen, cams):
    """(how much the frets can be trusted, a key of FRETS; the share of notes with a hand on a neck of certain numbering; the share with any hand)"""
    good = [c for c in cams if not c.get("no_neck")]; at = {int(f): bool(c["sure"]) for c in good for f in seen[c["camera"]][0]}; F = [int(x["t"] * watch.FPS) for ns in done for x in ns if x.get("fret") is not None]
    a, b = (sum(at.get(f, False) for f in F) / max(1, len(F)), sum(f in at for f in F) / max(1, len(F))); return "sound" if not good else "unsure" if not all(c["sure"] for c in good) else "sure" if a >= .9 else "partly", round(a, 2), round(b, 2)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("video"); ap.add_argument("name", nargs="?"); ap.add_argument("--guitar"); a = ap.parse_args()
    out = DATA / "tab" / (a.name or Path(a.video).stem); out.mkdir(parents=True, exist_ok=True); t = time.time()
    heard, (n, seen, lost), took = both(a.video, (lambda: Path(a.guitar)) if a.guitar else (lambda: isolate(a.video, out)))
    done, hand, cams, voiced = join(heard, n, seen)
    if out.exists(): pickle.dump((n, seen), open(out / "seen.pkl", "wb"))
    pick = lambda n: {k: (round(float(n[k]), 3) if k in ("t", "off", "conf") else n[k] if isinstance(n[k], str) else int(n[k])) for k in ("t", "off", "string", "fret", "midi", "how", "peak", "conf") if n.get(k) is not None}
    parts = [(k, [n for n in ns if n.get("fret") is not None]) for (k, _), ns in zip(heard, done)]
    notes = sorted(({**pick(n), **({"guitar": k} if k else {})} for k, ns in parts for n in ns), key=lambda n: n["t"])
    tab = "\n\n".join((f"{k} guitar\n\n" if k else "") + text(ns) for k, ns in parts)
    if TUNING["name"]: tab = f"tuned {TUNING['name']}\n\n" + tab
    state, sure, seen_ = said(done, seen, cams)
    info = dict(guitars=len(parts), tuning=TUNING["name"] or "standard, taken for granted", sure=SURE, listeners=[p.name for p in BIG] + sorted(p.name for p in TAB.parent.glob("*.pt") if p.name != "board.pt") if BIG else ["small"], strings_from=("playability" if state == "sound" else "video") + (" and sound" if voiced else ""), cameras=cams, video_problems=lost, frets=state, frets_mean=FRETS[state], sure_of=sure, neck_seen=seen_, frets_unsure=state != "sure", left_out=sum(x.get("string") is None for ns in done for x in ns), seconds=round(time.time() - t, 1), took=took)
    (out / "tab.json").write_text(json.dumps(dict(info=info, notes=notes))); (out / "tab.txt").write_text(tab)
    print(json.dumps(info)); print(tab[:2200])


if __name__ == "__main__": main()
