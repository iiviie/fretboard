"""Signalsmith Stretch through python-stretch, shared by the signalsmith* methods.

Licences: Signalsmith Stretch is MIT; python-stretch (nanobind binding, bundles it) is MIT. The only
high-quality engine here with an official MIT browser build (npm signalsmith-stretch, WASM + AudioWorklet).

python-stretch 0.3.1 exposes presetDefault / presetCheaper, configure(block, interval), setTransposeSemitones
(semitones, tonalityLimit) and a one-shot process(). It does NOT expose setFormantFactor / setFormantBase or
setFreqMap (commented out in its bindings), so formant compensation isn't reachable from Python without our
own binding. process() already feeds inputLatency() samples via seek() and drops outputLatency() samples, so
its output starts aligned: a click train comes back with 0-sample delay for both presets (_align checks it
every run anyway).

Params:
  preset         "default" (block 120 ms, interval 30 ms) | "cheaper" (100 ms, 40 ms) | "custom"
  block_ms, interval_ms   for preset="custom"
  tonality_hz    tonalityLimit: above this frequency the shift stops keeping partials' harmonic spacing tonal
                 (0 = off, the library default)
"""

from __future__ import annotations

import numpy as np
import python_stretch as ps

DEFAULTS = {"preset": "default", "block_ms": 120.0, "interval_ms": 30.0, "tonality_hz": 0.0}


def engine(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**DEFAULTS, **params}
    st = ps.Signalsmith.Stretch()
    if p["preset"] == "custom":
        st.configure(1, int(round(p["block_ms"] * sr / 1000)), int(round(p["interval_ms"] * sr / 1000)))
    else:
        st.preset(1, float(sr), p["preset"] == "cheaper")
    st.setTimeFactor(1.0)
    st.setTransposeSemitones(float(semitones), float(p["tonality_hz"]) / float(sr))
    y = st.process(np.ascontiguousarray(x, dtype=np.float32)[None, :])
    return np.asarray(y[0], dtype=np.float32)
