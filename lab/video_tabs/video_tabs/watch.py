"""Video side: frames out of ffmpeg, hands out of Apple's Vision (native/hands.swift)."""
import json, shutil, subprocess, tempfile, threading
from pathlib import Path
import cv2, numpy as np
from .notes import DATA, ROOT

FPS = 10
BIN = DATA / "hands"


def probe(f):
    o = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "json", str(f)],
                       capture_output=True, text=True, check=True).stdout
    s = json.loads(o)["streams"][0]; turn = next((x["rotation"] for x in s.get("side_data_list", []) if "rotation" in x), s.get("tags", {}).get("rotate", 0))
    return (s["height"], s["width"]) if round(abs(float(turn))) % 180 == 90 else (s["width"], s["height"])          # phones store upright video lying down; ffmpeg turns it by itself


def seconds(f): return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)], capture_output=True, text=True, check=True).stdout.split()[0])


def frames(f, side=1280, fps=FPS, most=1.2e9):
    """All frames as one uint8 array [n, h, w, 3] (BGR), longer side `side`. Over `most` bytes (some 45 s) they lie in a temporary file, gone when the array is: a video of four and a half minutes once took 47 GB of memory."""
    w, h = probe(f); k = min(1, side / max(w, h)); w, h = round(w * k / 2) * 2, round(h * k / 2) * 2; size = seconds(f) * fps * w * h * 3
    say = ["ffmpeg", "-v", "error", "-i", str(f), "-vf", f"fps={fps},scale={w}:{h}", "-pix_fmt", "bgr24", "-f", "rawvideo"]
    if size <= most: return np.frombuffer(subprocess.run(say + ["-"], capture_output=True, check=True).stdout, "uint8").reshape(-1, h, w, 3)
    if shutil.disk_usage(tempfile.gettempdir()).free < size + 12e9: raise MemoryError(f"{size / 1e9:.0f} GB of frames and no room for them on the disk")
    d = tempfile.mkdtemp(prefix="frames_"); p = Path(d) / "raw"
    try: subprocess.run(say + [str(p)], capture_output=True, check=True); return np.memmap(p, "uint8", "r").reshape(-1, h, w, 3)
    finally: shutil.rmtree(d, ignore_errors=True)                         # the map keeps the data until it is let go


class Bright:
    """a clip brightened frame by frame when asked for, not all at once"""
    def __init__(s, raw): s.raw, s.shape = raw, raw.shape; s.table, s.gamma = lift(raw)
    def __len__(s): return len(s.raw)
    def __getitem__(s, i): return s.table[s.raw[i]]


def take(F, idx):
    """these frames: without a copy where they lie side by side"""
    idx = np.asarray(idx); return F[int(idx[0]):int(idx[-1]) + 1] if len(idx) and idx[-1] - idx[0] + 1 == len(idx) else F[idx]


def picture_box(F):
    """The part of the frame that holds the picture: phone clips often come with black bars."""
    m = F[::max(1, len(F) // 20)].max(3).astype(float); v = np.percentile(m, 97, axis=0)
    ys, xs = np.flatnonzero(np.percentile(v, 95, axis=1) > 22), np.flatnonzero(np.percentile(v, 95, axis=0) > 22)
    return (ys[0], ys[-1] + 1, xs[0], xs[-1] + 1) if len(ys) and len(xs) else (0, F.shape[1], 0, F.shape[2])


def lift(F):
    """One gamma for the clip, so a dark room still shows a hand: (a table for every brightness, gamma)"""
    med = np.percentile(F[::max(1, len(F) // 20)].max(3), 75) / 255
    g = float(np.clip(np.log(.6) / np.log(max(med, .02)), .3, 1.0)); return (255 * (np.arange(256) / 255) ** g).astype("uint8"), g


def brighten(F): t, g = lift(F); return t[F], g


def ready():
    if not BIN.exists():
        subprocess.run(["swiftc", "-suppress-warnings", "-O", str(ROOT / "native/hands.swift"), "-o", str(BIN)], check=True)


def hands(F, fps=FPS):
    """Apple's hand finder on every frame, fed a few frames at a time"""
    ready(); n, h, w, _ = F.shape; o = []; p = subprocess.Popen([str(BIN), str(w), str(h), str(fps)], stdin=subprocess.PIPE, stdout=subprocess.PIPE); t = threading.Thread(target=lambda: o.append(p.stdout.read())); t.start()
    for i in range(0, n, 16): x = np.asarray(F[i:i + 16]); p.stdin.write(np.concatenate([x, np.full((*x.shape[:3], 1), 255, "uint8")], 3).tobytes())
    p.stdin.close(); t.join(); o = o[0]
    if p.wait(): raise subprocess.CalledProcessError(p.returncode, BIN.name)
    return [json.loads(l) for l in o.splitlines()]
