"""Where things live.

The cache is shared by every worktree: it sits in the *main* checkout's `.cache/retune/`, found from
`git rev-parse --git-common-dir` (whose parent is the main checkout). `.cache/` is gitignored.
"""

from __future__ import annotations

import functools
import os
import subprocess
from pathlib import Path

LAB_DIR = Path(__file__).resolve().parent.parent  # lab/retune
RESULTS_DIR = LAB_DIR / "results"


@functools.cache
def main_repo() -> Path:
    env = os.environ.get("RETUNE_MAIN_REPO")
    if env:
        return Path(env).resolve()
    out = subprocess.run(
        ["git", "-C", str(LAB_DIR), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    return Path(out).resolve().parent


def cache_dir() -> Path:
    env = os.environ.get("RETUNE_CACHE")
    d = Path(env).resolve() if env else main_repo() / ".cache" / "retune"
    d.mkdir(parents=True, exist_ok=True)
    return d


def sources_dir() -> Path:
    """Raw downloads (dataset files), kept between corpus rebuilds."""
    return cache_dir() / "sources"


def corpus_dir() -> Path:
    return cache_dir() / "corpus"


def out_dir() -> Path:
    d = cache_dir() / "out"
    d.mkdir(parents=True, exist_ok=True)
    return d


def report_dir() -> Path:
    return cache_dir() / "report"


def listen_dir() -> Path:
    return cache_dir() / "listen"


def stems_dir() -> Path:
    return main_repo() / ".cache" / "stems" / "htdemucs_6s"
