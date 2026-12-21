"""Shared plumbing for the neural methods (torch is optional: `uv sync --group neural`).

Nothing here imports torch at module import time, so `methods.discover()` keeps working in the light base
environment; a neural method only fails, with a clear message, when it is actually called.

Model weights and fetched model code go under the retune cache (`<cache>/neural/`), and the Hugging Face cache
defaults to `<cache>/hf` unless HF_HOME is already set, so nothing lands in the user's home-wide caches.
"""

from __future__ import annotations

import functools
import os

from .. import paths


def require_torch():
    try:
        import torch
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise RuntimeError(
            "this method needs PyTorch, which is an optional dependency of the retune lab: "
            "run `uv sync --group neural` (or `uv run --group neural ...`) in lab/retune"
        ) from e
    return torch


def hf_home() -> str:
    os.environ.setdefault("HF_HOME", str(paths.cache_dir() / "hf"))
    return os.environ["HF_HOME"]


@functools.cache
def device() -> str:
    """cuda if there is one, else cpu. RETUNE_DEVICE overrides (e.g. 'cpu' to compare)."""
    torch = require_torch()
    env = os.environ.get("RETUNE_DEVICE")
    if env:
        return env
    return "cuda" if torch.cuda.is_available() else "cpu"


def github_source(owner: str, repo: str, sha: str) -> str:
    """Download (once) a GitHub repository's source at a pinned commit into <cache>/neural/src; returns its folder."""
    import io
    import tarfile
    import urllib.request

    dest = paths.cache_dir() / "neural" / "src" / f"{repo}-{sha}"
    if not (dest / ".complete").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(f"https://codeload.github.com/{owner}/{repo}/tar.gz/{sha}", timeout=60) as r:
            data = r.read()
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
            tf.extractall(dest.parent, filter="data")  # top folder is <repo>-<sha>
        (dest / ".complete").write_text(sha)
    return str(dest)


def snapshot(repo_id: str, revision: str, allow_patterns: list[str]) -> str:
    """Download (once) the listed files of a Hugging Face repo at a pinned revision; returns the local folder."""
    hf_home()
    try:
        from huggingface_hub import snapshot_download
    except ImportError as e:  # pragma: no cover
        raise RuntimeError("huggingface_hub is missing: run `uv sync --group neural` in lab/retune") from e
    return snapshot_download(repo_id=repo_id, revision=revision, allow_patterns=allow_patterns)
