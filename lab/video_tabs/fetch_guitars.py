"""More guitars for the strum lessons.   python fetch_guitars.py egfx | egfx-some | idmt | idmt2
egfx: EGFxSet's clean notes (Pedroza et al. 2022, CC BY 4.0): a Stratocaster, every string and fret, five pickup settings. For training.
      egfx-some: two settings up to fret 12, read out of the archive (90 MB of 431), for trying things on the Mac.
idmt: IDMT-SMT-Guitar's dataset1 (Kehling et al. 2014, CC BY-NC-ND 4.0): single notes and real barre chords of two other guitars, every note labelled.
idmt2: its dataset2 and 3 (400 MB): bends, slides, vibrato, dead notes and harmonics, each marked, on three guitars. For setting and testing exp_bend.py's few limits.
      Only for testing: nothing may be trained on it. Read piece by piece out of the archive (90 MB of 1.3 GB)."""
import io, os, sys, time, zipfile, urllib.request
from pathlib import Path
D = Path.home() / "datasets"; Z = "https://zenodo.org/api/records/%s/files/%s/content"


class Remote(io.RawIOBase):
    """a file on the web, read piece by piece"""
    def __init__(s, u): s.u, s.pos = u, 0; s.size = int(urllib.request.urlopen(urllib.request.Request(u, headers={"Range": "bytes=0-0"}), timeout=60).headers["Content-Range"].split("/")[1])
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.pos
    def seek(s, o, w=0): s.pos = o if w == 0 else s.pos + o if w == 1 else s.size + o; return s.pos
    def readinto(s, b):
        n = min(len(b), s.size - s.pos)
        for k in range(8):
            if n <= 0: return 0
            try: x = urllib.request.urlopen(urllib.request.Request(s.u, headers={"Range": f"bytes={s.pos}-{s.pos + n - 1}"}), timeout=60).read()
            except Exception: x = b""  # cut off: again
            if x: b[:len(x)] = x; s.pos += len(x); return len(x)
            time.sleep(1 + 2 * k)
        raise OSError("no answer")


def idmt(part="/dataset1/"):
    o = (D / "idmt-guitar").resolve(); z = zipfile.ZipFile(io.BufferedReader(Remote(Z % (7544110, "IDMT-SMT-GUITAR_V2.zip")), 1 << 20)); n = 0
    for x in sorted((x for x in z.infolist() if part in x.filename and x.filename.endswith((".wav", ".xml", ".csv", ".txt"))), key=lambda x: x.header_offset):
        p = (o / x.filename.split("/", 1)[1]).resolve(); assert o in p.parents
        if not p.exists() or p.stat().st_size != x.file_size: p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(z.read(x))
        n += 1
    print("idmt", n, "files", flush=True)


def egfx():
    f = D / "egfx/Clean.zip"; f.parent.mkdir(parents=True, exist_ok=True)
    if not f.exists(): assert os.system(f"curl -sSL --retry 8 -C - -o '{f}.part' '{Z % (7044411, 'Clean.zip')}'") == 0; Path(f"{f}.part").rename(f)
    print("egfx", len(zipfile.ZipFile(f).namelist()), "files", flush=True)


def some():
    from concurrent.futures import ThreadPoolExecutor
    o = D / "egfx/some"; u = Z % (7044411, "Clean.zip"); L = [x for x in zipfile.ZipFile(io.BufferedReader(Remote(u), 1 << 18)).namelist() if x.startswith(("Clean/Neck/", "Clean/Bridge/")) and x.endswith(".wav") and int(Path(x).stem.split("-")[1]) <= 12]
    def part(k):
        z = zipfile.ZipFile(io.BufferedReader(Remote(u), 1 << 20))
        for x in L[k::4]:
            p = (o / x).resolve(); assert o.resolve() in p.parents
            if not p.exists(): p.parent.mkdir(parents=True, exist_ok=True); b = z.read(x); p.write_bytes(b)
    with ThreadPoolExecutor(4) as ex: list(ex.map(part, range(4)))
    print("egfx, some:", len(L), "files", flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]: {"idmt": idmt, "idmt2": lambda: (idmt("/dataset2/"), idmt("/dataset3/")), "egfx": egfx, "egfx-some": some}[a]()
