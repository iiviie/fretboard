"""One page to hear a written tab against the reel it was taken from: his guitar, the tab, both at once, with or without the band. Everything is inside the page; it stays on this Mac.
python listen.py TAB.txt REEL_ID OUT.html --first T [--late BAR:SHARE ...] [--title "..."]"""
import re, sys, json, base64, argparse, subprocess, tempfile; from pathlib import Path; from video_tabs.notes import DATA
HERE = Path(__file__).parent; b64 = lambda p: base64.b64encode(Path(p).read_bytes()).decode()


def systems(text):
    """the lines of the tab as they are written, two bars or so at a time, with the words above them left out"""
    L = text.split("\n"); o = []; bar = 0
    for i, l in enumerate(L):
        if not l.startswith("e|"): continue
        top = L[i - 1] if re.fullmatch(r"[ v^s]*", L[i - 1]) and L[i - 1].strip() else ""; rows = ([top] if top else []) + L[i:i + 6]; n = l.count("|") - 1; o.append(dict(text="\n".join(rows), bar=bar, bars=n, wide=max(map(len, rows)))); bar += n
    return o


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("tab"); a.add_argument("id"); a.add_argument("out"); a.add_argument("--first", type=float, required=True); a.add_argument("--late", nargs="+", default=["0:.3"]); a.add_argument("--title", default="a reel"); a = a.parse_args()
    run = lambda *c: subprocess.run([str(x) for x in c], check=True); T = Path(a.tab).read_text(); bpm = float(re.search(r"([\d.]+) bpm", T)[1]); v, d = DATA / f"reels/{a.id}.mp4", DATA / f"rsep/{a.id}"
    n = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(v)], capture_output=True, text=True).stdout); mp3 = lambda i, o: run("ffmpeg", "-nostdin", "-v", "error", "-y", "-i", i, "-t", n, "-b:a", "160k", o)
    with tempfile.TemporaryDirectory() as t:
        t = Path(t); g = d / "guitar.flac"; run(sys.executable, HERE / "play_tab.py", a.tab, t / "tab.wav", "--seconds", n, "--first", a.first, "--late", *a.late, "--like", g); A = dict(tab=t / "tab.wav", his=g, band=d / "no_guitar.flac"); j = DATA / f"reels98/{a.id}.json"
        if j.exists(): run(sys.executable, HERE / "play_tab.py", j, t / "auto.wav", "--seconds", n, "--like", g); A["auto"] = t / "auto.wav"
        for k, f in A.items(): mp3(f, t / f"{k}.mp3")
        run("ffmpeg", "-nostdin", "-v", "error", "-y", "-i", v, "-an", "-vf", "scale='min(960,iw)':-2", "-c:v", "libx264", "-crf", "27", "-preset", "slow", "-g", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", t / "v.mp4")
        D = dict(length=round(n, 2), first=a.first, step=15 / bpm, systems=systems(T), audio={k: b64(t / f"{k}.mp3") for k in A}); h = (HERE / "listen.html").read_text(); h = h.replace("%%TITLE%%", a.title).replace("%%LENGTH%%", str(round(n, 2))).replace("%%DATA%%", json.dumps(D).replace("</", "<\\/")).replace("%%VIDEO%%", b64(t / "v.mp4")); Path(a.out).write_text(h); print(a.out, "%.1f MB" % (len(h) / 1e6))
