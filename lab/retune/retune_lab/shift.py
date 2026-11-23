"""The CLI the app's server calls.

    uv run python -m retune_lab.shift --list
        -> JSON [{"name": ..., "label": ...}] of every method in retune_lab/methods except negative controls
    uv run python -m retune_lab.shift --method M --semitones S in.wav out.wav
        -> out.wav: same length, sample rate and channel count as in.wav (each channel shifted on its own)
"""

from __future__ import annotations

import argparse
import json
import sys

import numpy as np
import soundfile as sf

from .methods import discover


# The app's default: the current leader of results/leaderboard.md on the ground-truth tiers.
# Listed first, so the server (which takes the first method) uses it.
DEFAULT = "rb_r3_formant"


def listing() -> list[dict]:
    out = []
    for name, mod in discover().items():
        if getattr(mod, "CONTROL", False):
            continue
        out.append({"name": name, "label": getattr(mod, "LABEL", None) or getattr(mod, "DESCRIPTION", None) or name})
    out.sort(key=lambda m: m["name"] != DEFAULT)
    return out


def shift_file(method: str, semitones: float, src: str, dst: str) -> None:
    methods = discover()
    if method not in methods or getattr(methods[method], "CONTROL", False):
        raise SystemExit(f"unknown method {method!r}; available: {[m['name'] for m in listing()]}")
    mod = methods[method]
    x, sr = sf.read(src, dtype="float32", always_2d=True)
    info = sf.info(src)
    chans = []
    for c in range(x.shape[1]):
        y = np.asarray(mod.shift(np.ascontiguousarray(x[:, c]), sr, float(semitones)), dtype=np.float32).reshape(-1)
        if len(y) != len(x):  # the contract says same length; never hand the app anything else
            y = np.concatenate([y, np.zeros(max(0, len(x) - len(y)), np.float32)])[: len(x)]
        chans.append(np.nan_to_num(y))
    y = np.stack(chans, axis=1)
    subtype = info.subtype if info.subtype in ("PCM_16", "PCM_24", "FLOAT") else "FLOAT"
    if subtype.startswith("PCM"):
        y = np.clip(y, -1.0, 1.0)
    sf.write(dst, y if y.shape[1] > 1 else y[:, 0], sr, subtype=subtype, format="WAV")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--method")
    ap.add_argument("--semitones", type=float)
    ap.add_argument("paths", nargs="*")
    a = ap.parse_args(argv)
    import warnings

    warnings.filterwarnings("ignore", category=FutureWarning)  # keep stderr for real errors (the app reads it)
    if a.list:
        print(json.dumps(listing()))
        return 0
    if not a.method or a.semitones is None or len(a.paths) != 2:
        ap.error("need --method M --semitones S in.wav out.wav (or --list)")
    shift_file(a.method, a.semitones, a.paths[0], a.paths[1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
