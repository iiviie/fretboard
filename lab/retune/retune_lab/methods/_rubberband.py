"""Rubber Band Library (offline mode) through pylibrb, shared by the rb_* methods.

Licences: Rubber Band Library is GPL-2.0-or-later (commercial licence from Breakfast Quay); pylibrb, the
nanobind binding that bundles it, is GPL-2.0. Fine for this lab; shipping it in the product needs a decision.

Why pylibrb and not pedalboard.time_stretch: pedalboard (0.9.26, Rubber Band 3.3.0) feeds the whole input to
process() in blocks of getProcessSizeLimit() = 524288 samples. With the R3 engine and blocks of 16384 or more,
the output's timeline drifts linearly: at -2 semitones clicks land +25 samples late at 0.3 s and +342 at 7.7 s
(about 1 ms per second of audio, so ~60 ms late after a minute; at -1 it drifts the other way). Feeding the
same Rubber Band build 1024-sample blocks keeps every click within about ±30 samples (see rb_r3_pedalboard,
kept to show this). Offline mode, so study() sees the whole input first, as pedalboard does.

Options are always passed in full (Rubber Band's defaults differ between engines and bindings):
  engine     "finer" (R3) | "faster" (R2)
  formants   False: the spectral envelope moves down with the pitch (FORMANT_SHIFTED)
             True:  the envelope stays put (FORMANT_PRESERVED); formant_scale (R3 only) overrides how far it moves
  formant_keep  (R3, formants=True) share of the envelope kept in place: 1.0 = fully preserved (same as the
             automatic formant_scale 1/ratio), 0.0 = moves fully with the pitch (formant_scale 1). Between, the
             envelope moves by ratio**(1-keep): formant_scale = ratio**(-keep). Checked to interpolate smoothly:
             the cepstral-envelope distance to the two ends splits ~linearly with keep
  window     "standard" | "short" | "long"  (R3 honours "short": shorter windows, crisper, less LF resolution)
  transients "crisp" | "mixed" | "smooth"   (R2 only; R3 ignores it)
  detector   "compound" | "percussive" | "soft" (R2 only)
  phase      "laminar" | "independent"     (R2 only)
  smoothing  bool                           (R2 only)
R2 has a constant delay of ~70 samples per semitone down in offline mode (its resampler's latency is not
taken off); _align measures and removes it, as it does R3's ~+17-sample residual.
"""

from __future__ import annotations

import numpy as np
from pylibrb import Option, RubberBandStretcher

BLOCK = 1024

_ENGINE = {"finer": Option.ENGINE_FINER, "faster": Option.ENGINE_FASTER}
_WINDOW = {"standard": Option.WINDOW_STANDARD, "short": Option.WINDOW_SHORT, "long": Option.WINDOW_LONG}
_TRANS = {"crisp": Option.TRANSIENTS_CRISP, "mixed": Option.TRANSIENTS_MIXED, "smooth": Option.TRANSIENTS_SMOOTH}
_DET = {"compound": Option.DETECTOR_COMPOUND, "percussive": Option.DETECTOR_PERCUSSIVE, "soft": Option.DETECTOR_SOFT}
_PHASE = {"laminar": Option.PHASE_LAMINAR, "independent": Option.PHASE_INDEPENDENT}

DEFAULTS = {
    "engine": "finer",
    "formants": False,
    "formant_scale": 0.0,  # 0 = automatic (1 / pitch scale when formants are preserved)
    "formant_keep": None,  # overrides formant_scale when set (see above)
    "window": "standard",
    "transients": "crisp",
    "detector": "compound",
    "phase": "laminar",
    "smoothing": False,
}


def options(p: dict) -> int:
    o = (Option.PROCESS_OFFLINE | Option.THREADING_NEVER | Option.CHANNELS_TOGETHER | _ENGINE[p["engine"]]
         | _WINDOW[p["window"]] | _TRANS[p["transients"]] | _DET[p["detector"]] | _PHASE[p["phase"]]
         | (Option.SMOOTHING_ON if p["smoothing"] else Option.SMOOTHING_OFF)
         | (Option.FORMANT_PRESERVED if p["formants"] else Option.FORMANT_SHIFTED))
    return int(o)


def engine(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    p = {**DEFAULTS, **params}
    st = RubberBandStretcher(sample_rate=int(sr), channels=1, options=options(p), initial_time_ratio=1.0,
                             initial_pitch_scale=float(2.0 ** (semitones / 12.0)))
    ratio = float(2.0 ** (semitones / 12.0))
    if p["formants"] and p["formant_keep"] is not None:
        st.formant_scale = ratio ** (-float(p["formant_keep"]))
    elif p["formants"] and p["formant_scale"]:
        st.formant_scale = float(p["formant_scale"])
    n = len(x)
    st.set_expected_input_duration(n)
    st.set_max_process_size(BLOCK)
    a = np.ascontiguousarray(x, dtype=np.float32)[None, :]
    for i in range(0, n, BLOCK):
        st.study(a[:, i:i + BLOCK], final=i + BLOCK >= n)
    out = []
    for i in range(0, n, BLOCK):
        st.process(a[:, i:i + BLOCK], final=i + BLOCK >= n)
        if st.available():
            out.append(st.retrieve_available())
    for _ in range(100000):  # offline + no threads: everything is ready after the final block; guard anyway
        if st.is_done():
            break
        if st.available():
            out.append(st.retrieve_available())
    if not out:
        return np.zeros(n, np.float32)
    return np.concatenate(out, axis=1)[0].astype(np.float32)
