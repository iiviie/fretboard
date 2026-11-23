"""Signalsmith Stretch 1.4.0 through our own binding (ext/signalsmith_ext, MIT; vendored MIT headers).

python-stretch 0.3.1 can't reach the formant controls; this binding can. One call runs the library's own
offline exact() over the whole buffer (same length out, aligned; _align still measures and removes any delay).

Params:
  block_ms, interval_ms  0 = presetDefault (120 ms blocks, 30 ms interval)
  tonality_hz            setTransposeSemitones' tonalityLimit (0 = off)
  formant_keep           None = no formant processing. 1.0 = envelope kept in place (formant compensation);
                         k in (0, 1): envelope moves by ratio**(1-k), like _rubberband's formant_keep
  formant_base_hz        rough f0 for the formant analysis (0 = the library estimates it)
"""

from __future__ import annotations

import numpy as np

import _signalsmith

DEFAULTS = {"block_ms": 0.0, "interval_ms": 0.0, "tonality_hz": 0.0, "formant_keep": None, "formant_base_hz": 0.0}


def engine(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**DEFAULTS, **params}
    block = int(round(p["block_ms"] * sr / 1000)) if p["block_ms"] else 0
    interval = int(round(p["interval_ms"] * sr / 1000)) if p["interval_ms"] else 0
    keep = p["formant_keep"]
    ratio = 2.0 ** (semitones / 12.0)
    if keep is None:
        ff, comp = 1.0, False
    else:  # compensation pins the envelope; the factor then lets it move part of the way with the pitch
        ff, comp = ratio ** (1.0 - float(keep)), True
    return _signalsmith.shift(np.ascontiguousarray(x, dtype=np.float32), float(sr), float(semitones), block=block,
                              interval=interval, tonality_hz=float(p["tonality_hz"]), formant_factor=float(ff),
                              formant_compensate=comp, formant_base_hz=float(p["formant_base_hz"]), seed=0)
