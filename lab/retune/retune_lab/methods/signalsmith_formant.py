"""Signalsmith Stretch 1.4.0 with formant compensation, through our own binding (MIT; see _signalsmith14.py).

Envelope kept in place (formant_keep=1.0). The library guesses f0 for its formant analysis when
formant_base_hz is 0, which on polyphonic guitar was worst of the settings tried (log-mel 5.67 dB on 9 items,
against 4.81-5.04 with a fixed base of 150-500 Hz); 220 Hz balanced log-mel and loudness change best."""

import numpy as np

from . import _align, _signalsmith14

NAME = "signalsmith_formant"
DESCRIPTION = "Signalsmith Stretch 1.4.0 (own binding), formants preserved, formant base 220 Hz"
PARAMS = {"formant_keep": 1.0, "formant_base_hz": 220.0, "tonality_hz": 0.0}
VERSION = "1"


def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray:
    return _align.run(NAME, _signalsmith14.engine, x, sr, semitones, {**PARAMS, **params})
