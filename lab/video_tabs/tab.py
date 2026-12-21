"""One command: guitar video in, tab out.   uv run python tab.py video.mp4 [out-name] [--guitar isolated.wav]

ffmpeg -> Rust splitter (guitar alone) -> pitch path -> notes      (sound: what and when)
ffmpeg -> Apple hand pose -> fret wires -> fret numbers -> hand    (video: where)
both   -> string and fret for every note
"""
import sys, json, time, subprocess, argparse, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import librosa
from video_tabs import lead, articulate, watch, eye
from video_tabs.finger import assign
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


def hear(wav):
    y, sr = sf.read(wav); y = y.mean(1) if y.ndim > 1 else y
    y = librosa.resample(y.astype("float32"), orig_sr=sr, target_sr=lead.SR); y /= np.percentile(abs(y), 99.5) + 1e-9
    f = lead.flux(y); p, E = lead.follow(lead.salience(y), voice=.32, jump=3.0); tn = lead.tuning(p); q = lead.quantise(p, 5.0, tn)
    f = np.pad(f, (0, max(0, len(p) - len(f))))[:len(p)]; f = f / (np.percentile(f, 99) + 1e-9)
    return articulate.notes(dict(p=np.where(p > 0, p - tn, p), q=q, f=f, E=E)), float(tn)


def see(video):
    F = watch.frames(video); y0, y1, x0, x1 = watch.picture_box(F); F, _ = watch.brighten(F[:, y0:y1, x0:x1])
    return eye.study_frames(F, watch.hands(F))


def text(ns, width=96, per=12):
    """Plain tab, spaced by time: `per` columns a second."""
    if not ns: return ""
    t0 = ns[0]["t"]; put = []; last = -9
    for n in ns:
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
        ns, tune = clock("pitch", hear, g)
        try: d = eyes.result(); why = None
        except Exception as e: d = None; why = f"{type(e).__name__}: {e}"
    ns = [dict(n) for n in ns]; R = eye.number_frets(d, ns) if d is not None else []
    if R: ns = R[0][7]
    else: ns = assign(ns)
    pick = lambda n: {k: (round(float(n[k]), 3) if k in ("t", "off", "conf") else n[k] if isinstance(n[k], str) else int(n[k])) for k in ("t", "off", "string", "fret", "midi", "how", "conf") if n.get(k) is not None}
    ns = [n for n in ns if n.get("fret") is not None]
    info = dict(strings_from="video" if R else "playability only", video_problem=why, tuning_cents=round(tune * 100), margin=round(R[1][0] - R[0][0], 2) if len(R) > 1 else None,
                law=[round(float(v), 2) for v in R[0][5]] if R else None, seconds=round(time.time() - t, 1), took=took)
    (out / "tab.json").write_text(json.dumps(dict(info=info, notes=[pick(n) for n in ns]))); (out / "tab.txt").write_text(text(ns))
    print(json.dumps(info)); print(text(ns)[:2200])


if __name__ == "__main__": main()
