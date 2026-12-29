"""
What is heard before anything is decided: how loud every note is, moment by moment, in the parts that carry the harmony and in the
bass alone; where things are struck; how far the recording is off concert pitch. Nothing here knows about chords.
"""
import os
import shutil
import subprocess
import warnings

import numpy as np

warnings.filterwarnings('ignore')
import librosa  # noqa: E402

SR = 22050
HOP = 512
LOW = 28          # the lowest note looked at: E1, a bass's open string
NOTES = 84        # seven octaves
FINE = 3          # bins a semitone
FPS = SR / HOP


def load(path):
    """The two sides' mean, 22,050 a second."""
    ffmpeg = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
    raw = subprocess.run([ffmpeg, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def spectrum(y):
    """Loudness by pitch: three bins a semitone from a third below E1, (252, frames)."""
    fmin = 440.0 * 2 ** ((LOW - 69 - 1 / FINE) / 12)
    return np.abs(librosa.cqt(y=y, sr=SR, hop_length=HOP, fmin=fmin, n_bins=NOTES * FINE, bins_per_octave=12 * FINE)).astype(np.float32)


def cents_off(C):
    """How far the notes lie from concert pitch, in cents (-50 to 50), and how sure (0 to 1): where the peaks' tops are, by the loudness."""
    X = C[FINE * 12:]                     # from E2 up, where a semitone is well apart
    a, b, c = X[:-2], X[1:-1], X[2:]
    top = (b > a) & (b >= c) & (b > 0.1 * X.max(0, keepdims=True)) & (b > 0.02 * np.percentile(X.max(0), 95))
    la, lb, lc = np.log(a[top] + 1e-9), np.log(b[top] + 1e-9), np.log(c[top] + 1e-9)
    shift = np.clip(0.5 * (la - lc) / (la - 2 * lb + lc - 1e-9), -0.5, 0.5)
    at = np.nonzero(top)[0] + 1 + shift   # in bins; bin 1 of every three is concert pitch
    turn = np.exp(2j * np.pi * (at - 1) / FINE)
    z = (turn * np.sqrt(b[top])).sum() / (np.sqrt(b[top]).sum() + 1e-9) if top.any() else 0
    return float(np.angle(z) / (2 * np.pi) * 100), float(np.abs(z))


def tuned(C, cents):
    """The same with the recording's own pitch in the middle bin of every three."""
    move = cents / 100 * FINE
    at = np.clip(np.arange(C.shape[0]) + move, 0, C.shape[0] - 1)
    lo = np.floor(at).astype(int)
    hi = np.minimum(lo + 1, C.shape[0] - 1)
    w = (at - lo)[:, None].astype(np.float32)
    return C[lo] * (1 - w) + C[hi] * w


def semitones(T):
    """One number a semitone: the middle bin and half of what is on either side."""
    return 0.5 * T[0::3] + T[1::3] + 0.5 * T[2::3]


def struck(y):
    """How much is struck at every frame: rises of the spectrum over a mel scale (librosa's measure)."""
    return librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP).astype(np.float32)


def fit(x, n):
    return np.pad(x, [(0, 0)] * (x.ndim - 1) + [(0, max(0, n - x.shape[-1]))])[..., :n]


def hear(song):
    """
    song: {'audio': path, 'parts': {'harmonic', 'bass', 'drums', 'guitar', ...: path}} -> everything the rest needs, by the frame.
    Without parts the whole recording stands in for them.
    """
    y = load(song['audio'])
    parts = song.get('parts') or {}
    n = len(y) // HOP + 1
    out = {'seconds': len(y) / SR, 'has': np.array([k in parts for k in ('harmonic', 'bass', 'drums')])}
    if 'harmonic' in parts:
        h = fit(load(parts['harmonic']), len(y))
    elif 'drums' in parts and 'vocals' in parts:
        h = y - fit(load(parts['drums']), len(y)) - fit(load(parts['vocals']), len(y))
    else:
        h = y
    C = spectrum(h)
    cents, sure = cents_off(C)
    out['cents'], out['cents_sure'] = cents, sure
    T = tuned(C, cents)
    out['full'] = semitones(T)[:, :n]
    if 'bass' in parts:
        b = fit(load(parts['bass']), len(y))
        out['bass'] = semitones(tuned(spectrum(b), cents))[:48, :n]
        out['bass_loud'] = librosa.feature.rms(y=b, hop_length=HOP)[0][:n]
    if 'drums' in parts:
        d = fit(load(parts['drums']), len(y))
        out['drums'] = struck(d)[:n]
        S = np.abs(librosa.stft(d, n_fft=1024, hop_length=HOP))[:, :n]
        f = np.fft.rfftfreq(1024, 1 / SR)
        band = lambda a, b: np.maximum(0, np.diff(np.log1p(100 * S[(f >= a) & (f < b)].sum(0)), prepend=0))
        out['kick'], out['snare'] = band(20, 130), band(1200, 6000)
        out['drums_loud'] = librosa.feature.rms(y=d, hop_length=HOP)[0][:n]
    out['mix'] = struck(y)[:n]
    out['struck'] = struck(h)[:n] if h is not y else out['mix']
    out['loud'] = librosa.feature.rms(y=y, hop_length=HOP)[0][:n]
    out['harm_loud'] = librosa.feature.rms(y=h, hop_length=HOP)[0][:n]
    return {k: (v.astype(np.float32) if isinstance(v, np.ndarray) and v.dtype == np.float64 else v) for k, v in out.items()}
