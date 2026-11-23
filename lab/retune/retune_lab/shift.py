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
DEFAULT = "rb_r3_hybrid"


# Methods that need a model runtime this machine may not have (the `neural` dependency group): hidden from the
# app unless torch is importable, so the app never offers a method that can only fail.
NEURAL_PREFIXES = ("bigvgan_", "discoder_")


def _available(name: str) -> bool:
    if name.startswith(NEURAL_PREFIXES):
        import importlib.util

        return importlib.util.find_spec("torch") is not None
    return True


# What the app's method chooser offers, in this order: the leaderboard's contenders, not every variant tried.
# `--list --all` lists everything.
SHORTLIST = ("rb_r3_hybrid", "signalsmith_hybrid", "rb_r3_hybrid_tx", "cqt_shift_env", "pghi_env", "rb_r3_formant",
             "discoder_hybrid", "librosa_pv")


def listing(all_methods: bool = False) -> list[dict]:
    out = []
    for name, mod in discover().items():
        if getattr(mod, "CONTROL", False) or not _available(name):
            continue
        if not all_methods and name not in SHORTLIST:
            continue
        out.append({"name": name, "label": getattr(mod, "LABEL", None) or getattr(mod, "DESCRIPTION", None) or name})
    order = {n: i for i, n in enumerate(SHORTLIST)}
    out.sort(key=lambda m: (m["name"] != DEFAULT, order.get(m["name"], len(order)), m["name"]))
    return out


def shift_file(method: str, semitones: float, src: str, dst: str) -> None:
    methods = discover()
    if method not in methods or getattr(methods[method], "CONTROL", False):
        raise SystemExit(f"unknown method {method!r}; available: {[m['name'] for m in listing(True)]}")
    mod = methods[method]
    x, sr = sf.read(src, dtype="float32", always_2d=True)
    info = sf.info(src)
    from .methods._stft import limit

    # Some methods only run at the corpus rate (the neural vocoders); a take at another rate (browsers often
    # record at 48 kHz) goes through 44.1 kHz and back for those.
    work_sr = getattr(mod, "SR", None) or (44100 if method.startswith(NEURAL_PREFIXES) else sr)
    chans = []
    for c in range(x.shape[1]):
        xc = np.ascontiguousarray(x[:, c])
        if work_sr != sr:
            import soxr

            xc = soxr.resample(xc, sr, work_sr, quality="VHQ").astype(np.float32)
        y = np.asarray(mod.shift(xc, work_sr, float(semitones)), dtype=np.float32).reshape(-1)
        if work_sr != sr:
            y = soxr.resample(y, work_sr, sr, quality="VHQ").astype(np.float32)
        if len(y) != len(x):  # the contract says same length; never hand the app anything else
            y = np.concatenate([y, np.zeros(max(0, len(x) - len(y)), np.float32)])[: len(x)]
        # Regenerated phase can raise peaks above full scale (neural re-vocoding: up to 1.66 from inputs <= 0.9);
        # only those peaks are pulled down, so nothing is hard-clipped when written as PCM.
        chans.append(limit(np.nan_to_num(y).astype(np.float64), sr).astype(np.float32))
    y = np.stack(chans, axis=1)
    subtype = info.subtype if info.subtype in ("PCM_16", "PCM_24", "FLOAT") else "FLOAT"
    if subtype.startswith("PCM"):
        y = np.clip(y, -1.0, 1.0)
    sf.write(dst, y if y.shape[1] > 1 else y[:, 0], sr, subtype=subtype, format="WAV")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--all", action="store_true", help="with --list: every method, not just the shortlist")
    ap.add_argument("--method")
    ap.add_argument("--semitones", type=float)
    ap.add_argument("paths", nargs="*")
    a = ap.parse_args(argv)
    import warnings

    warnings.filterwarnings("ignore", category=FutureWarning)  # keep stderr for real errors (the app reads it)
    if a.list:
        print(json.dumps(listing(a.all)))
        return 0
    if not a.method or a.semitones is None or len(a.paths) != 2:
        ap.error("need --method M --semitones S in.wav out.wav (or --list)")
    shift_file(a.method, a.semitones, a.paths[0], a.paths[1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
