"""Rubber Band R3 exactly as pedalboard.time_stretch runs it. pedalboard is GPL-3.0 (Rubber Band GPL-2.0-or-later).

Kept to show a timing fault, not as a candidate to ship: pedalboard 0.9.26 hands Rubber Band 524288-sample
process blocks, and with R3 that makes the output timeline drift about 1 ms per second of audio (direction and
rate depend on the shift). Same engine fed 1024-sample blocks is `rb_r3`. No delay compensation here (a drift
can't be fixed by a constant cut); padding, DC and the no-clip limiter are the same as every other method.

pedalboard has no pitch-only call: pitch_shift_in_semitones with stretch_factor=1.0 is it. With
high_quality=True (R3) only use_long_fft_window=False (R3 short window) and preserve_formants change the
output; transient_mode, transient_detector, retain_phase_continuity and use_time_domain_smoothing are R2-only
and leave R3's output bit-identical (checked).
"""

import numpy as np
import pedalboard

from . import _align

NAME = "rb_r3_pedalboard"
DESCRIPTION = "pedalboard.time_stretch R3, formants move (shows pedalboard's ~1 ms/s timeline drift)"
PARAMS = {"preserve_formants": False}
VERSION = "1"


def _engine(x: np.ndarray, sr: int, semitones: float, preserve_formants: bool = False) -> np.ndarray:
    y = pedalboard.time_stretch(
        np.ascontiguousarray(x, dtype=np.float32)[None, :], float(sr),
        stretch_factor=1.0, pitch_shift_in_semitones=float(semitones), high_quality=True,
        transient_mode="crisp", transient_detector="compound", retain_phase_continuity=True,
        use_long_fft_window=None, use_time_domain_smoothing=False, preserve_formants=bool(preserve_formants),
    )
    return y[0]


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _engine, x, sr, semitones, {**PARAMS, **params}, compensate=False)
