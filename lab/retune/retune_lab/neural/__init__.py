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


def snapshot(repo_id: str, revision: str, allow_patterns: list[str]) -> str:
    """Download (once) the listed files of a Hugging Face repo at a pinned revision; returns the local folder."""
    hf_home()
    try:
        from huggingface_hub import snapshot_download
    except ImportError as e:  # pragma: no cover
        raise RuntimeError("huggingface_hub is missing: run `uv sync --group neural` in lab/retune") from e
    return snapshot_download(repo_id=repo_id, revision=revision, allow_patterns=allow_patterns)
