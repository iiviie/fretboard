"""Pitch-shift methods. One file per method; see docs/retune.md for the contract.

A method module exports
    NAME: str
    shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray
(mono float32 in, same length and sample rate out; semitones < 0 shifts down). Optional:
    CONTROL = True      a negative control (scored and reported, never a candidate)
    DESCRIPTION: str    one line for the leaderboard
    PARAMS: dict        default params passed to shift()
    VERSION: str        bump it to invalidate cached outputs when the method changes

`discover()` finds every module in this package; adding a method is adding one file.
"""

from __future__ import annotations

import importlib
import pkgutil
from types import ModuleType


def discover() -> dict[str, ModuleType]:
    found = {}
    for info in sorted(pkgutil.iter_modules(__path__), key=lambda i: i.name):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        if hasattr(mod, "shift") and hasattr(mod, "NAME"):
            found[mod.NAME] = mod
    return found
