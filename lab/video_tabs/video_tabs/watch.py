"""Video side: frames out of ffmpeg, hands out of Apple's Vision (native/hands.swift)."""
import json, subprocess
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


def frames(f, side=1280, fps=FPS):
    """All frames as one uint8 array [n, h, w, 3] (BGR), longer side `side`."""
    w, h = probe(f); k = min(1, side / max(w, h)); w, h = round(w * k / 2) * 2, round(h * k / 2) * 2
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(f), "-vf", f"fps={fps},scale={w}:{h}", "-pix_fmt", "bgr24", "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, "uint8").reshape(-1, h, w, 3)


def picture_box(F):
    """The part of the frame that holds the picture: phone clips often come with black bars."""
    m = F[::max(1, len(F) // 20)].max(3).astype(float); v = np.percentile(m, 97, axis=0)
    ys, xs = np.flatnonzero(np.percentile(v, 95, axis=1) > 22), np.flatnonzero(np.percentile(v, 95, axis=0) > 22)
    return (ys[0], ys[-1] + 1, xs[0], xs[-1] + 1) if len(ys) and len(xs) else (0, F.shape[1], 0, F.shape[2])


def brighten(F):
    """One gamma for the clip, so a dark room still shows a hand."""
    med = np.percentile(F[::max(1, len(F) // 20)].max(3), 75) / 255
    g = float(np.clip(np.log(.6) / np.log(max(med, .02)), .3, 1.0))
    return (255 * (np.arange(256) / 255) ** g).astype("uint8")[F], g


def ready():
    if not BIN.exists():
        subprocess.run(["swiftc", "-suppress-warnings", "-O", str(ROOT / "native/hands.swift"), "-o", str(BIN)], check=True)


def hands(F, fps=FPS):
    ready()
    n, h, w, _ = F.shape
    bgra = np.concatenate([F, np.full((n, h, w, 1), 255, "uint8")], 3)
    o = subprocess.run([str(BIN), str(w), str(h), str(fps)], input=bgra.tobytes(), capture_output=True, check=True).stdout
    return [json.loads(l) for l in o.splitlines()]
