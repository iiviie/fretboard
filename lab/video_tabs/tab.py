"""One command: guitar video in, tab out.   uv run python tab.py video.mp4 [out-name] [--guitar isolated.wav]

ffmpeg -> Rust splitter (guitar alone) -> trained ear -> notes       (sound: what and when)
ffmpeg -> Apple hand pose -> fret wires -> fret numbers -> hand    (video: where)
both   -> string and fret for every note
"""
import sys, json, time, pickle, subprocess, argparse, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from video_tabs import ear, hear as ears, pan, watch, views
from video_tabs import finger
from video_tabs.notes import DATA

RS = Path.home() / "htdemucs-rs"


def isolate(video, out):
    out.mkdir(parents=True, exist_ok=True); wav = out / "mix.wav"; g = out / "sep/mix/guitar.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-ar", "44100", "-ac", "2", str(wav)], check=True)
    if not g.exists():
        subprocess.run([str(RS / "target/release/htdemucs-rs"), "separate", "-n", "megaguitar", "--weights", str(RS / "weights"), "-o", str(out / "sep"),
                        "--mega-chunk-size", "441000", str(wav)], check=True, capture_output=True)
        found = sorted((out / "sep").rglob("guitar.wav")); g = found[0]
    return g


EAR = Path(__file__).parent / "models/ear-b1.onnx"; BIG = sorted((DATA / "models/live").glob("*.pth"))  # the big ears in use; without them the small one listens alone
TAB = DATA / "models/live/tab.pt"  # our own model: which string
SURE = {}  # the score it expects of itself (F of the notes), per guitar: close to the truth on clips with known answers


def hear(wav):
    """[(guitar's name, notes)]: one guitar, or two when they are panned apart"""
    y, sr = sf.read(wav, dtype="float32", always_2d=True); two = pan.two(y)
    def listen(k, x):
        if not BIG: return ear.transcribe(x, sr, str(EAR), fuse="auto")
        ns, considered, info = ears.transcribe(x, sr, BIG); SURE[k or "guitar"] = round(info["expect"], 2); return ears.voices(ns, x, sr, str(TAB)) if TAB.exists() else ns
    return [(k, [{**n, "how": n.get("how", "pick")} for n in listen(k, x.astype("float32"))]) for k, x in (zip(("left", "right"), pan.apart(y)) if two else [("", y.mean(1))])]


def see(video):
    F = watch.frames(video); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1]; F, _ = watch.brighten(raw)
    return len(F), *views.look(F, raw)


def text(ns, width=96, per=12):
    """Plain tab, spaced by time: `per` columns a second."""
    if not ns: return ""
    t0 = ns[0]["t"]; put = []; last = -9
    for n in ns:
        if n.get("string") is None: continue                             # heard, but no free string can play it
        c = max(int(round((n["t"] - t0) * per)), last + 1); s = str(n["fret"]); s = {"hammer": "h", "pull": "p", "slide": "/"}.get(n["how"], "") + s
        if n["how"] == "bend": s += "b"
        put.append((c, n["string"], s)); last = c + len(s)
    out = []
    for a in range(0, last + 1, width):
        rows = [["-"] * width for _ in range(6)]
        for c, st, s in put:
            for i, ch in enumerate(s):
                if a <= c + i < a + width: rows[st][c + i - a] = ch
        out.append(f"{t0 + a / per:.1f}s\n" + "\n".join(nm + "|" + "".join(r) for nm, r in zip("eBGDAE", rows)))
    return "\n\n".join(out)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("video"); ap.add_argument("name", nargs="?"); ap.add_argument("--guitar"); a = ap.parse_args()
    out = DATA / "tab" / (a.name or Path(a.video).stem); out.mkdir(parents=True, exist_ok=True); t = time.time(); took = {}
    def clock(k, f, *x):
        z = time.time(); r = f(*x); took[k] = round(time.time() - z, 1); return r
    with ThreadPoolExecutor(1) as ex:
        eyes = ex.submit(clock, "video", see, a.video); g = Path(a.guitar) if a.guitar else clock("split", isolate, a.video, out)
        heard = clock("pitch", hear, g)
        try: n, seen, lost = eyes.result()
        except Exception as e: n, seen, lost = 0, [], [f"{type(e).__name__}: {e}"]
    finger.W["voice"] = 0.; done, hand, cams = views.fuse(seen, n, [[dict(x) for x in ns] for _, ns in heard])
    voiced = any(x.get("voice") is not None for _, ns in heard for x in ns)
    if voiced:  # what the strings sound like: a light vote, tuned to this song by the camera; without a camera it is all there is (voice_weight.py)
        if cams: [ears.calibrate(ns, d) for (_, ns), d in zip(heard, done)]
        finger.W["voice"] = .15 if cams else 1.2; done, hand, cams = views.fuse(seen, n, [[dict(x) for x in ns] for _, ns in heard])
    if out.exists(): pickle.dump((n, seen), open(out / "seen.pkl", "wb"))
    pick = lambda n: {k: (round(float(n[k]), 3) if k in ("t", "off", "conf") else n[k] if isinstance(n[k], str) else int(n[k])) for k in ("t", "off", "string", "fret", "midi", "how", "conf") if n.get(k) is not None}
    parts = [(k, [n for n in ns if n.get("fret") is not None]) for (k, _), ns in zip(heard, done)]
    notes = sorted(({**pick(n), **({"guitar": k} if k else {})} for k, ns in parts for n in ns), key=lambda n: n["t"])
    tab = "\n\n".join((f"{k} guitar\n\n" if k else "") + text(ns) for k, ns in parts)
    info = dict(guitars=len(parts), sure=SURE, listeners=[p.stem for p in BIG] or ["small"], strings_from=("video" if cams else "playability") + (" and sound" if voiced else ""), cameras=cams, video_problems=lost, frets_unsure=any(c["margin"] < .1 for c in cams), seconds=round(time.time() - t, 1), took=took)
    (out / "tab.json").write_text(json.dumps(dict(info=info, notes=notes))); (out / "tab.txt").write_text(tab)
    print(json.dumps(info)); print(tab[:2200])


if __name__ == "__main__": main()
