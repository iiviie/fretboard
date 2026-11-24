"""Shared plumbing for per-string methods: note names, the mask STFT, the uniform shifter, and the recombination.

Every mask-based method ends the same way (`render`): the recording's STFT is split by soft masks that sum to 1
(one per string, plus a residual for what no string explains: pick noise, fret noise, hiss), the strings that
move by the same amount are summed, each such group goes back to audio and through the best uniform shifter by
its offset, and everything is added up again. With every offset 0 the output is the input, sample for sample.
"""

from __future__ import annotations

import re
from functools import lru_cache

import librosa
import numpy as np

_NOTE = re.compile(r"^\s*([A-Ga-g])([#♯b♭]?)(-?\d+)\s*$")
_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def note_midi(name: str) -> int:
    """'E2' -> 40, 'C#2' -> 37, 'Bb3' -> 58 (scientific pitch, C4 = 60). Plain integers pass through."""
    s = str(name).strip()
    if re.fullmatch(r"-?\d+", s):
        return int(s)
    m = _NOTE.match(s)
    if not m:
        raise ValueError(f"not a note name: {name!r} (want e.g. E2, C#2, Bb3)")
    pc = _PC[m.group(1).upper()] + {"#": 1, "♯": 1, "b": -1, "♭": -1, "": 0}[m.group(2)]
    return 12 * (int(m.group(3)) + 1) + pc


def midi_hz(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=float) - 69.0) / 12.0)


def hz_midi(f):
    return 69.0 + 12.0 * np.log2(np.maximum(np.asarray(f, dtype=float), 1e-9) / 440.0)


# ------------------------------------------------------------------------------------------- STFT

def mask_fft(sr: int) -> tuple[int, int]:
    """(n_fft, hop) of the mask STFT: ~93 ms windows (low-E partials 82 Hz apart are ~8 bins apart), hop n/8."""
    n = 1 << int(round(np.log2(sr * 0.093)))
    return n, n // 8


def stft(x: np.ndarray, n_fft: int, hop: int) -> np.ndarray:
    return librosa.stft(np.asarray(x, np.float32), n_fft=n_fft, hop_length=hop, window="hann", center=True)


def istft(X: np.ndarray, hop: int, n: int) -> np.ndarray:
    return librosa.istft(X, hop_length=hop, window="hann", center=True, length=n).astype(np.float32)


# ------------------------------------------------------------------------------------------- uniform shift

@lru_cache(maxsize=1)
def _uniform_methods() -> dict:
    from ..methods import discover

    return discover()


def uniform_default() -> str:
    from ..shift import DEFAULT

    return DEFAULT


def uniform_shift(x: np.ndarray, sr: int, semitones: float, method: str | None = None) -> np.ndarray:
    """Shift a whole signal with one of the uniform methods (retune_lab/methods); 0 semitones returns it as is."""
    x = np.asarray(x, np.float32)
    if semitones == 0 or len(x) == 0 or not np.any(x):
        return x.copy()
    mod = _uniform_methods()[method or uniform_default()]
    y = np.asarray(mod.shift(x, sr, float(semitones)), np.float32).reshape(-1)
    if len(y) != len(x):
        y = np.concatenate([y, np.zeros(max(0, len(x) - len(y)), np.float32)])[: len(x)]
    return np.nan_to_num(y)


# ------------------------------------------------------------------------------------------- recombination

RESIDUAL_RULES = ("keep", "mean", "low", "split")


def residual_offset(offsets: list[int], rule: str) -> float:
    """Where the unexplained part (pick and fret noise, hiss, whatever no string claims) goes.

    keep: unshifted (pick noise has no pitch, hiss and room shouldn't move); mean: the mean offset;
    low: the lowest string's offset (most of a riff's residual is the low string's attack and body)."""
    if rule == "keep":
        return 0.0
    if rule == "mean":
        return float(np.mean(offsets))
    if rule == "low":
        return float(offsets[0])
    raise ValueError(rule)


# The hybrid shifters' attack handling (methods/_transient.py: no smear before an attack, the attack's top band
# from the input) needs the attacks, and a masked part has lost its broadband attack to the residual. With
# restore=True each part goes through the hybrid's engine and loudness match only, and the attack handling runs
# once, on the recombined output, against the recording. (engine part, transplant) per hybrid:
HYBRID_BASES = {"rb_r3_hybrid": ("rb", False), "rb_r3_hybrid_tx": ("rb", True), "signalsmith_hybrid": ("ss", True)}


def base_shift(x: np.ndarray, sr: int, semitones: float, uniform: str | None) -> np.ndarray:
    """A hybrid uniform shifter without its attack handling (or any other uniform method as it is)."""
    name = uniform or uniform_default()
    x = np.asarray(x, np.float32)
    if semitones == 0 or len(x) == 0 or not np.any(x):
        return x.copy()
    kind = HYBRID_BASES.get(name, (None,))[0]
    if kind == "rb":
        from ..methods import rb_r3_formant75_level

        y = rb_r3_formant75_level.base(x, sr, float(semitones), {})
    elif kind == "ss":
        from ..methods import _level, signalsmith_formant

        y = _level.match(signalsmith_formant.shift(x, sr, float(semitones)), x, sr)
    else:
        return uniform_shift(x, sr, semitones, name)
    y = np.asarray(y, np.float32).reshape(-1)
    return np.nan_to_num(np.concatenate([y, np.zeros(max(0, len(x) - len(y)), np.float32)])[: len(x)])


def render(x: np.ndarray, sr: int, X: np.ndarray, masks: np.ndarray, offsets: list[int], hop: int,
           residual: str = "keep", uniform: str | None = None, restore: bool = False) -> np.ndarray:
    """Split X (the STFT of x) by `masks` (strings x bins x frames, each <= 1, summing to <= 1; the rest is the
    residual), shift each group of strings that moves by the same amount, add everything back up.

    residual="split" hands each bin's residual to the strings in proportion to their masks in the neighbourhood
    (so a string's attack noise moves with it); the other rules send it to one offset (residual_offset).
    restore=True does the hybrid shifter's attack handling once on the sum (see HYBRID_BASES)."""
    name = uniform or uniform_default()
    restore = restore and name in HYBRID_BASES
    n = len(x)
    masks = np.clip(masks, 0.0, 1.0)
    tot = masks.sum(axis=0)
    over = tot > 1.0
    if over.any():
        masks = masks / np.where(over, tot, 1.0)[None]
        tot = masks.sum(axis=0)
    res = 1.0 - tot
    groups: dict[float, np.ndarray] = {}
    for s, o in enumerate(offsets):
        groups[float(o)] = groups.get(float(o), 0.0) + masks[s]
    if residual == "split":
        # spread the residual over the strings by their share of the local (+-3 frames, +-6 bins) mask energy
        from scipy import ndimage

        share = {o: ndimage.uniform_filter(m, size=(13, 7), mode="nearest") for o, m in groups.items()}
        den = sum(share.values()) + 1e-6
        lone = sum(share.values()) < 1e-3  # nothing played nearby: noise, hiss -> unshifted
        for o in list(groups):
            groups[o] = groups[o] + res * np.where(lone, 0.0, share[o] / den)
        groups[0.0] = groups.get(0.0, 0.0) + res * lone
    else:
        ro = residual_offset(offsets, residual)
        groups[ro] = groups.get(ro, 0.0) + res
    y = np.zeros(n, np.float32)
    for o, m in sorted(groups.items()):
        if np.isscalar(m) or not np.any(m):
            continue
        part = istft(X * m, hop, n)
        y += base_shift(part, sr, o, name) if restore else uniform_shift(part, sr, o, name)
    if restore and any(offsets):
        from ..methods import _align, _transient

        y = _align.limit(_transient.restore(y, x, sr, pre=True, transplant=HYBRID_BASES[name][1]), sr)
    return y


def check_args(x: np.ndarray, open_midi, offsets) -> tuple[np.ndarray, list[int], list[int]]:
    x = np.nan_to_num(np.asarray(x, np.float32).reshape(-1))
    open_midi = [int(round(float(m))) for m in open_midi]
    offsets = [int(round(float(o))) for o in offsets]
    if len(open_midi) != len(offsets) or not open_midi:
        raise ValueError(f"need one offset per string: {len(open_midi)} strings, {len(offsets)} offsets")
    return x, open_midi, offsets
