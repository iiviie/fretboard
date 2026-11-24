"""The CLI the app's server calls.

    uv run python -m retune_lab.shift --list
        -> JSON [{"name": ..., "label": ...}] of every method in retune_lab/methods except negative controls
    uv run python -m retune_lab.shift --method M --semitones S in.wav out.wav
        -> out.wav: same length, sample rate and channel count as in.wav (each channel shifted on its own)

Per string (each string moved by its own amount; retune_lab/strings):
    uv run python -m retune_lab.shift --list-strings
        -> JSON [{"name": ..., "label": ...}] of the per-string methods, the default first
    uv run python -m retune_lab.shift --strings=-2,0,0,0,0,0 --open=E2,A2,D3,G3,B3,E4 [--method M] in.wav out.wav
        -> out.wav as above. --open is the tuning the take was played in, low string first; --strings the
           semitones each string moves (negative = down). Values start with '-', so use the '=' form. Equal
           offsets are a uniform shift: the default uniform method runs (or --method, if it names one).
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
    # Some methods only run at the corpus rate (the neural vocoders); a take at another rate (browsers often
    # record at 48 kHz) goes through 44.1 kHz and back for those.
    work_sr = getattr(mod, "SR", None) or (44100 if method.startswith(NEURAL_PREFIXES) else None)
    _process(src, dst, lambda xc, sr: mod.shift(xc, sr, float(semitones)), work_sr)


def listing_strings(all_methods: bool = False) -> list[dict]:
    from .strings import SHORTLIST as SSHORT, available, default_name, discover as sdiscover

    sdef = default_name()
    out = [{"name": n, "label": getattr(m, "LABEL", None) or n} for n, m in sdiscover().items()
           if not getattr(m, "CONTROL", False) and available(m) and (all_methods or n in SSHORT or n == sdef)]
    order = {n: i for i, n in enumerate(SSHORT)}
    out.sort(key=lambda m: (m["name"] != sdef, order.get(m["name"], len(order)), m["name"]))
    return out


def parse_strings(offsets: str, open_: str) -> tuple[list[int], list[int]]:
    from .strings._common import note_midi

    offs = [float(v) for v in offsets.replace(" ", "").split(",") if v != ""]
    if any(o != round(o) for o in offs):
        raise SystemExit(f"--strings: whole semitones only, got {offsets!r}")
    opens = [note_midi(v) for v in open_.replace(" ", "").split(",") if v != ""]
    if len(offs) != len(opens):
        raise SystemExit(f"--strings has {len(offs)} offsets but --open has {len(opens)} strings")
    if any(b < a for a, b in zip(opens, opens[1:])):
        raise SystemExit(f"--open must list the strings low to high: {open_!r}")
    return opens, [int(o) for o in offs]


def shift_strings_file(offsets: list[int], open_midi: list[int], src: str, dst: str, method: str | None = None) -> None:
    """Per-string shift of a file (see the module doc). Equal offsets take the uniform path."""
    from .strings import default_name, discover as sdiscover

    SDEFAULT = default_name()
    smethods = sdiscover()
    if len(set(offsets)) == 1:
        um = method if method in discover() else DEFAULT
        return shift_file(um, float(offsets[0]), src, dst)
    params = {}
    if method is None or method in smethods:
        name = method or SDEFAULT
    elif method in discover() and not method.startswith(NEURAL_PREFIXES):  # a uniform method: use it inside
        name, params = SDEFAULT, {"uniform": method}
    else:
        raise SystemExit(f"unknown per-string method {method!r}; available: {[m['name'] for m in listing_strings(True)]}")
    mod = smethods[name]
    if getattr(mod, "CONTROL", False):
        raise SystemExit(f"{name!r} is a negative control, not a method")
    _process(src, dst, lambda xc, sr: mod.shift_strings(xc, sr, open_midi, offsets, **params), None)


def _process(src: str, dst: str, fn, work_sr: int | None) -> None:
    """Run fn(mono float32, sr) on each channel of src; write dst with src's length, rate, channels and subtype."""
    x, sr = sf.read(src, dtype="float32", always_2d=True)
    info = sf.info(src)
    from .methods._stft import limit

    work_sr = work_sr or sr
    chans = []
    for c in range(x.shape[1]):
        xc = np.ascontiguousarray(x[:, c])
        if work_sr != sr:
            import soxr

            xc = soxr.resample(xc, sr, work_sr, quality="VHQ").astype(np.float32)
        y = np.asarray(fn(xc, work_sr), dtype=np.float32).reshape(-1)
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
    ap.add_argument("--list-strings", action="store_true", help="per-string methods, JSON, the default first")
    ap.add_argument("--method")
    ap.add_argument("--semitones", type=float)
    ap.add_argument("--strings", help="semitones per string, low string first, e.g. --strings=-2,0,0,0,0,0")
    ap.add_argument("--open", help="the take's tuning, low string first, e.g. --open=E2,A2,D3,G3,B3,E4")
    ap.add_argument("paths", nargs="*")
    argv = list(sys.argv[1:] if argv is None else argv)
    # '--strings -2,0,...' (space form): argparse would read '-2,0,...' as an option, so join it here
    for i in range(len(argv) - 1, -1, -1):
        if argv[i] in ("--strings", "--open", "--semitones") and i + 1 < len(argv):
            argv[i: i + 2] = [f"{argv[i]}={argv[i + 1]}"]
    a = ap.parse_args(argv)
    import warnings

    warnings.filterwarnings("ignore", category=FutureWarning)  # keep stderr for real errors (the app reads it)
    if a.list:
        print(json.dumps(listing(a.all)))
        return 0
    if a.list_strings:
        print(json.dumps(listing_strings(a.all)))
        return 0
    if a.strings is not None or a.open is not None:
        if a.strings is None or a.open is None or len(a.paths) != 2:
            ap.error("need --strings=O1,...,O6 --open=N1,...,N6 [--method M] in.wav out.wav")
        opens, offs = parse_strings(a.strings, a.open)
        shift_strings_file(offs, opens, a.paths[0], a.paths[1], a.method)
        return 0
    if not a.method or a.semitones is None or len(a.paths) != 2:
        ap.error("need --method M --semitones S in.wav out.wav (or --list)")
    shift_file(a.method, a.semitones, a.paths[0], a.paths[1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
