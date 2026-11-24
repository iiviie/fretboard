"""Per-string shift methods: each of the six strings moved by its own number of semitones.

A method module exports
    NAME: str
    LABEL: str          one line for the app
    shift_strings(x: np.ndarray, sr: int, open_midi: list[int], offsets: list[int], **params) -> np.ndarray
(mono float32 in, same length and sample rate out). `open_midi` is the tuning the take was played in, low string
first; `offsets[i]` is how far string i moves (semitones, negative = down). Optional, as for uniform methods:
    CONTROL = True      a negative control (scored, never offered to the app)
    PARAMS: dict        default params passed to shift_strings()
    VERSION: str        bump it to invalidate cached outputs when the method changes

The audio is always the recording itself, split by soft masks and shifted part by part; nothing is transcribed
and re-synthesised (docs/retune.md, "The one rule"). Pitch tracking is used only to decide which part of the
spectrum belongs to which string.

`discover()` finds every module in this package; adding a method is adding one file.
"""

from __future__ import annotations

import importlib
import pkgutil
from types import ModuleType

# The app's default per-string method (listed first by `shift --list-strings`): the current leader of
# results/strings-leaderboard.md.
DEFAULT = "bp_boost"

# What the app's per-string chooser offers (`--list-strings --all` lists every runnable non-control method).
SHORTLIST = ("bp_boost", "bp_comb", "bp_ss", "comb")


def available(mod: ModuleType) -> bool:
    """False when the method needs a package this machine lacks (REQUIRES, e.g. onnxruntime from the pitch group)."""
    import importlib.util

    return all(importlib.util.find_spec(m) is not None for m in getattr(mod, "REQUIRES", ()))


def default_name() -> str:
    """DEFAULT if it can run here, else the first runnable candidate (comb needs nothing extra)."""
    found = discover()
    if DEFAULT in found and available(found[DEFAULT]):
        return DEFAULT
    return "comb"


def discover() -> dict[str, ModuleType]:
    found = {}
    for info in sorted(pkgutil.iter_modules(__path__), key=lambda i: i.name):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        if hasattr(mod, "shift_strings") and hasattr(mod, "NAME"):
            found[mod.NAME] = mod
    return found
