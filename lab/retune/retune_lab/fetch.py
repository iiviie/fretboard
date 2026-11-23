"""Fetch single files out of a large remote zip with HTTP range requests.

The datasets are 0.6-1.3 GB zips on Zenodo; we need ~60 MB of them. `zipfile` only needs a seekable file, so
a file object that turns reads into `Range:` requests reads the central directory and then just the members we
ask for. Each member's CRC is checked by `zipfile` on read.
"""

from __future__ import annotations

import io
import time
import urllib.request
import zipfile
from pathlib import Path

UA = "retune-lab/0.1 (dataset fetch)"


class _RangeFile(io.RawIOBase):
    def __init__(self, url: str):
        self.url = url
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            self.size = int(r.headers["Content-Length"])
        self.pos = 0
        self.bytes_fetched = 0

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, off: int, whence: int = 0) -> int:
        self.pos = off if whence == 0 else (self.pos + off if whence == 1 else self.size + off)
        return self.pos

    def readinto(self, b) -> int:  # type: ignore[override]
        if self.pos >= self.size:
            return 0
        end = min(self.size, self.pos + len(b)) - 1
        for attempt in range(5):
            try:
                req = urllib.request.Request(
                    self.url, headers={"Range": f"bytes={self.pos}-{end}", "User-Agent": UA}
                )
                with urllib.request.urlopen(req, timeout=120) as r:
                    if r.status != 206:
                        raise IOError(f"server ignored Range (HTTP {r.status}) for {self.url}")
                    data = r.read()
                break
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(2 * (attempt + 1))
        b[: len(data)] = data
        self.pos += len(data)
        self.bytes_fetched += len(data)
        return len(data)


def fetch_members(url: str, members: list[str], dest: Path, strip: str = "") -> list[Path]:
    """Extract `members` of the zip at `url` into `dest` (skipping files already there).

    `strip` is a prefix removed from member paths when saving."""
    dest.mkdir(parents=True, exist_ok=True)
    out = []
    todo = []
    for m in members:
        p = dest / m[len(strip):] if strip and m.startswith(strip) else dest / m
        out.append(p)
        if not p.exists():
            todo.append((m, p))
    if not todo:
        return out
    rf = _RangeFile(url)
    z = zipfile.ZipFile(io.BufferedReader(rf, buffer_size=1 << 16))
    names = set(z.namelist())
    for m, p in todo:
        if m not in names:
            raise FileNotFoundError(f"{m} not in {url}")
        data = z.read(m)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(p.suffix + ".part")
        tmp.write_bytes(data)
        tmp.rename(p)
    print(f"  fetched {len(todo)} files, {rf.bytes_fetched / 1e6:.1f} MB over the wire from {url}")
    return out
