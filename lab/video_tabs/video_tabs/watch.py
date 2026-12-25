"""Video side: frames out of ffmpeg, hands out of Apple's Vision (native/hands.swift)."""
import json, mmap, os, shutil, signal, subprocess, tempfile, threading, time
from _posixshmem import shm_open, shm_unlink
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import parent_process
from pathlib import Path
import cv2, numpy as np
from .notes import DATA, ROOT

FPS = 10
BIN = DATA / "hands2"


def leash():
    """for a process of a pool: it ends when the one that started it is gone. Interrupted first, so that its temporary files go too"""
    def f(): parent_process().join(); signal.pthread_kill(threading.main_thread().ident, signal.SIGINT); time.sleep(5); os._exit(1)
    threading.Thread(target=f, daemon=True).start()


def told(f, *what): return subprocess.run(["ffprobe", "-v", "error", *what, str(f)], capture_output=True, text=True, check=True).stdout


def probe(f):
    s = json.loads(told(f, "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "json"))["streams"][0]; turn = next((x["rotation"] for x in s.get("side_data_list", []) if "rotation" in x), s.get("tags", {}).get("rotate", 0))
    return (s["height"], s["width"]) if round(abs(float(turn))) % 180 == 90 else (s["width"], s["height"])          # phones store upright video lying down; ffmpeg turns it by itself


def seconds(f): return float(told(f, "-show_entries", "format=duration", "-of", "csv=p=0").split()[0])


def frames(f, side=1280, fps=FPS, most=1.2e9):
    """All frames as one uint8 array [n, h, w, 3] (BGR), longer side `side`. Over `most` bytes (some 45 s) they lie in a temporary file, gone when the array is: a video of four and a half minutes once took 47 GB of memory."""
    w, h = probe(f); k = min(1, side / max(w, h)); w, h = round(w * k / 2) * 2, round(h * k / 2) * 2; size = seconds(f) * fps * w * h * 3
    say = ["ffmpeg", "-v", "error", "-i", str(f), "-vf", f"fps={fps},scale={w}:{h}", "-pix_fmt", "bgr24", "-f", "rawvideo"]
    if size <= most: return poured(say + ["-"], int(size) + 9 * w * h * 3).reshape(-1, h, w, 3)
    if shutil.disk_usage(tempfile.gettempdir()).free < size + 12e9: raise MemoryError(f"{size / 1e9:.0f} GB of frames and no room for them on the disk")
    d = tempfile.mkdtemp(prefix="frames_"); p = Path(d) / "raw"
    try: subprocess.run(say + [str(p)], capture_output=True, check=True); return np.memmap(p, "uint8", "r").reshape(-1, h, w, 3)
    finally: shutil.rmtree(d, ignore_errors=True)                         # the map keeps the data until it is let go


def poured(say, size):
    """what a command prints, read straight into one array of about `size` bytes: collecting it in pieces took as long as decoding the video"""
    x = np.empty(size, "uint8"); n = 0
    with tempfile.TemporaryFile() as bad, subprocess.Popen(say, stdout=subprocess.PIPE, stderr=bad, bufsize=0) as p:
        while k := p.stdout.readinto(memoryview(x)[n:]):
            n += k
            if n == len(x): x = np.concatenate([x, np.empty_like(x)])    # longer than its file said
        if p.wait(): bad.seek(0); raise subprocess.CalledProcessError(p.returncode, say, stderr=bad.read())
    return x[:n]


class Bright:
    """a clip brightened frame by frame when asked for, not all at once"""
    def __init__(s, raw): s.raw, s.shape = raw, raw.shape; s.table, s.gamma = lift(raw)
    def __len__(s): return len(s.raw)
    def __getitem__(s, i): return through(s.table, s.raw[i])


def through(t, x):
    """t[x] for a picture or many, t: a table for every brightness; OpenCV does it ten times faster"""
    if x.ndim == 3: return cv2.LUT(x, t)
    o = np.empty_like(x)
    for a, b in zip(x, o): cv2.LUT(a, t, b)
    return o


def take(F, idx):
    """these frames: without a copy where they lie side by side"""
    idx = np.asarray(idx); return F[int(idx[0]):int(idx[-1]) + 1] if len(idx) and idx[-1] - idx[0] + 1 == len(idx) else F[idx]


def lightest(F):
    """some 20 frames of the clip, for every pixel the lightest of its three colours"""
    return [np.maximum(np.maximum(b, g), r) for b, g, r in (cv2.split(x) for x in F[::max(1, len(F) // 20)])]


def rank(n, q):
    """np.percentile(x, q) of n values lies between the j-th smallest and the next, so far (t) towards that one: (j, t)"""
    v = (n - 1) * (q / 100); return int(v), v - int(v)


def between(a, b, t): return a + (b - a) * t if t < .5 else b - (b - a) * (1 - t)      # as numpy rounds it


def picture_box(F):
    """The part of the frame that holds the picture: phone clips often come with black bars."""
    m = lightest(F); j, t = rank(len(m), 97); top = [np.zeros_like(m[0]) for _ in range(len(m) - j)]
    for x in m:                                                          # the few lightest of every pixel, in order: all that the 97th percentile asks for
        for y in top: low = np.minimum(x, y); np.maximum(x, y, out=y); x = low
    v = between(top[-1].astype(float), top[max(0, len(top) - 2)].astype(float), t)
    ys, xs = np.flatnonzero(np.percentile(v, 95, axis=1) > 22), np.flatnonzero(np.percentile(v, 95, axis=0) > 22)
    return (ys[0], ys[-1] + 1, xs[0], xs[-1] + 1) if len(ys) and len(xs) else (0, F.shape[1], 0, F.shape[2])


def lift(F):
    """One gamma for the clip, so a dark room still shows a hand: (a table for every brightness, gamma)"""
    n = np.cumsum(sum(cv2.calcHist([x], [0], None, [256], [0, 256]).astype(int).ravel() for x in lightest(F))); j, t = rank(int(n[-1]), 75); med = between(*(float(np.searchsorted(n, k, "right")) for k in (j, min(j + 1, n[-1] - 1))), t) / 255
    g = float(np.clip(np.log(.6) / np.log(max(med, .02)), .3, 1.0)); return (255 * (np.arange(256) / 255) ** g).astype("uint8"), g


def brighten(F): t, g = lift(F); return through(t, F), g


def ready():
    if not BIN.exists():                                                 # under a name of its own first: another study may be waiting for the same file
        new = BIN.with_name(f"{BIN.name}.{os.getpid()}"); subprocess.run(["swiftc", "-suppress-warnings", "-O", str(ROOT / "native/hands.swift"), "-o", str(new)], check=True); new.replace(BIN)


class Helper:
    """One running native/hands.swift and the memory we share with it: pictures are drawn right into it. It waits between calls (starting costs .2 s of processor time) and ends when we do."""
    def __init__(s):
        name = f"/hands{os.getpid()}.{threading.get_native_id()}"; fd = shm_open(name, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600); shm_unlink(name); os.ftruncate(fd, ROOM); s.room = np.frombuffer(mmap.mmap(fd, ROOM), "uint8")
        s.p = subprocess.Popen([str(BIN), str(fd), str(ROOM)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, pass_fds=[fd]); os.close(fd)
    def read(s, k):
        b = s.p.stdout.read(8 * k)
        if len(b) < 8 * k: raise subprocess.CalledProcessError(s.p.wait(), BIN.name)
        return np.frombuffer(b)
    def look(s, todo, h, w, draw):
        for x, i in zip(s.room[:len(todo) * h * w * 3].reshape(-1, h, w, 3), todo): draw(i, x)
        s.p.stdin.write(b"%d %d %d\n" % (len(todo), w, h)); s.p.stdin.flush(); k = 2 + 3 * len(TOLD); o = []
        for _ in todo: n = int(s.read(1)[0]); o.append([dict(conf=v[1], pts={j: v[a:a + 3] for j, a in zip(TOLD, range(2, k, 3)) if v[a] == v[a]}, side=SIDE[v[0]]) for v in s.read(n * k).reshape(n, k).tolist()])
        return o


TOLD, SIDE = "indexDIP indexMCP indexPIP indexTip littleMCP littlePIP littleTip middleMCP middlePIP middleTip ringMCP ringPIP ringTip thumbTip wrist".split(), {-1.: "left", 1.: "right", 0.: "?"}      # as native/hands.swift tells them
MANY, ROOM = 4, 64 << 20                                                 # helpers at once: 16 ms for a picture with one, 3.2 with four, and no better with more: the Neural Engine is busy then; bytes of pictures for each
_crew, _own = ThreadPoolExecutor(MANY), threading.local()


def look(n, h, w, draw):
    """Apple's hand finder on n pictures of h x w; draw(i, x) puts the BGR picture i into the array x. -> the hands of each"""
    ready(); k = max(1, min(4, ROOM // (h * w * 3)))
    def some(todo):
        if not hasattr(_own, "helper") or _own.helper.p.poll() is not None: _own.helper = Helper()
        try: return _own.helper.look(todo, h, w, draw)
        except Exception: _own.helper.p.kill(); del _own.helper; raise   # what it still had to say would be taken for the next answer
    return [x for q in _crew.map(some, [range(a, min(a + k, n)) for a in range(0, n, k)]) for x in q]


def hands(F, fps=FPS):
    """Apple's hand finder on every frame"""
    return [dict(hands=x, t=i / fps) for i, x in enumerate(look(*F.shape[:3], lambda i, x: np.copyto(x, F[i])))]
