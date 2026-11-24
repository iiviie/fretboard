"""Polyphonic note tracking with Spotify's basic-pitch model (Bittner et al., ICASSP 2022; Apache-2.0), for masks.

Only the ONNX model is used: it is taken from the pinned basic-pitch 0.4.0 wheel on PyPI (sha256-checked) into
`<retune cache>/pitch/` and run with onnxruntime (`uv sync --group pitch`). The windowing and unwrapping follow
basic_pitch/inference.py (2 s windows at 22.05 kHz, 30 overlapping frames, 86.13 frames/s = the mask STFT's hop
at 44.1 kHz). Note posteriors (88 semitones from A0) are turned into note tracks here: each pitch's run above a
threshold, split at onset peaks, with a fine pitch per frame from the 1/3-semitone contour posterior. The model
was trained on GuitarSet among others, so its scores on the GuitarSet tiers (G, M) are optimistic.

Nothing is synthesised from the notes: they only say which partials belong to which string.
"""

from __future__ import annotations

import hashlib
import io
import urllib.request
import zipfile
from functools import lru_cache
from pathlib import Path

import numpy as np

from ._common import midi_hz
from ._track import MAX_FRET, Track

WHEEL_URL = ("https://files.pythonhosted.org/packages/99/0e/3a36d22562daeb0ae3c78ac78da3f8dba96543c5576ed57d4acb8d"
             "dbab5b/basic_pitch-0.4.0-py2.py3-none-any.whl")
WHEEL_SHA256 = "738adb503aae7fdfc7d1e1511aa0ce35052315f260a19531ef4c356708425db0"
MEMBER = "basic_pitch/saved_models/icassp_2022/nmp.onnx"

SR = 22050
HOP = 256
N_SAMPLES = SR * 2 - HOP
N_OLAP = 30
OLAP_LEN = N_OLAP * HOP
WIN_HOP = N_SAMPLES - OLAP_LEN


def model_path() -> Path:
    from .. import paths

    d = paths.cache_dir() / "pitch"
    p = d / "basic_pitch_0.4.0_nmp.onnx"
    if p.exists():
        return p
    d.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(WHEEL_URL, headers={"User-Agent": "retune-lab/0.1"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    if hashlib.sha256(data).hexdigest() != WHEEL_SHA256:
        raise RuntimeError("basic-pitch wheel checksum mismatch; not using it")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        blob = z.read(MEMBER)
    tmp = p.with_suffix(".part")
    tmp.write_bytes(blob)
    tmp.rename(p)
    return p


@lru_cache(maxsize=1)
def _session():
    try:
        import onnxruntime as ort
    except ImportError as e:  # pragma: no cover
        raise RuntimeError("basic-pitch masks need onnxruntime: `uv sync --group pitch`") from e
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    so.inter_op_num_threads = 1
    return ort.InferenceSession(str(model_path()), sess_options=so, providers=["CPUExecutionProvider"])


def posteriors(x: np.ndarray, sr: int) -> dict[str, np.ndarray]:
    """{"note": frames x 88, "onset": frames x 88, "contour": frames x 264} at 22050/256 frames per second."""
    import soxr

    a = soxr.resample(np.asarray(x, np.float32), sr, SR, quality="HQ").astype(np.float32) if sr != SR else np.asarray(x, np.float32)
    n0 = len(a)
    a = np.concatenate([np.zeros(OLAP_LEN // 2, np.float32), a])
    wins = []
    for i in range(0, len(a), WIN_HOP):
        w = a[i: i + N_SAMPLES]
        if len(w) < N_SAMPLES:
            w = np.pad(w, (0, N_SAMPLES - len(w)))
        wins.append(w)
    sess = _session()
    outs = {"note": [], "onset": [], "contour": []}
    for w in wins:
        c, n, o = sess.run(["StatefulPartitionedCall:0", "StatefulPartitionedCall:1", "StatefulPartitionedCall:2"],
                           {"serving_default_input_2:0": w[None, :, None]})
        outs["contour"].append(c)
        outs["note"].append(n)
        outs["onset"].append(o)
    nf = int(np.floor(n0 * (SR // HOP) / SR))
    res = {}
    for k, v in outs.items():
        v = np.concatenate(v)[:, N_OLAP // 2: -(N_OLAP // 2), :]
        res[k] = v.reshape(-1, v.shape[-1])[:nf]
    return res


def fix_octaves(trs: list[Track], x: np.ndarray, sr: int, hop: int, open_midi: list[int], ratio: float = 0.35) -> list[Track]:
    """A low string's note recorded without its fundamental (a laptop mic has nothing under ~180 Hz) is often
    tracked an octave up. Its true series still has partials at odd multiples of half the tracked f0 (1.5 f,
    2.5 f, 3.5 f: the 3rd, 5th, 7th harmonics of f/2), which a real note at f never has. Where those stand out
    (summed, `ratio` of the integer-multiple partials' level), and the octave below is on the fretboard, the track
    is moved down an octave."""
    import librosa

    n_fft = 1 << int(round(np.log2(sr * 0.186)))
    S = np.abs(librosa.stft(np.asarray(x, np.float32), n_fft=n_fft, hop_length=hop, center=True))
    df = sr / n_fft
    lo = min(open_midi) - 0.5

    def peak(spec, f):
        a, b = int(f * 2 ** (-30 / 1200) / df), int(np.ceil(f * 2 ** (30 / 1200) / df)) + 1
        if b >= len(spec) or a < 1:
            return 0.0, 0.0
        v = float(spec[a:b].max())
        nb = float(np.median(spec[max(0, a - 12): b + 12]))
        return v, nb

    for tr in trs:
        if tr.midi - 12 < lo:
            continue
        a, b = tr.start + 2, min(tr.start + 2 + 25, tr.end, S.shape[1])
        if b - a < 3:
            continue
        spec = S[:, a:b].mean(axis=1)
        f = float(np.median(tr.f0[2: 2 + 25]))
        half = [peak(spec, k * f) for k in (1.5, 2.5, 3.5)]
        full = [peak(spec, k * f) for k in (1, 2, 3)]
        stand = sum(1 for v, nb in half if v > 3 * nb)
        if stand >= 2 and sum(v for v, _ in half) > ratio * sum(v for v, _ in full):
            tr.f0 = [v / 2 for v in tr.f0]
    return trs


def tracks(x: np.ndarray, sr: int, open_midi: list[int], hop: int, note_thr: float = 0.3, onset_thr: float = 0.5,
           min_len: int = 5, octave_fix: bool = False, bass_boost_db: float = 0.0, low_thr: float | None = None) -> list[Track]:
    """Note tracks on the mask STFT's frame grid (hop samples at sr), pitches limited to the fretboard.

    bass_boost_db: a low shelf (below 200 Hz) on the tracker's copy of the input only, to give back what a laptop
    mic took from the low string; octave_fix: fix_octaves(); low_thr: the note threshold for pitches only the
    lowest string can play (short palm-muted notes there are faint and nothing else can explain them)."""
    xin = x
    if bass_boost_db:
        from ..audio import apply_chain

        xin = apply_chain(np.asarray(x, np.float32), [("peak", 110, 0.7, bass_boost_db), ("highpass", 35, 0.707)], sr)
    post = posteriors(xin, sr)
    N, O, C = post["note"], post["onset"], post["contour"]
    scale = (SR / HOP) / (sr / hop)  # basic-pitch frames per mask frame (1.0 at 44.1 kHz, hop 512)
    lo, hi = min(open_midi) - 0.5, max(open_midi) + MAX_FRET + 0.5
    out: list[Track] = []
    for p in range(N.shape[1]):
        midi = 21 + p
        if not (lo <= midi <= hi):
            continue
        thr = low_thr if low_thr is not None and midi < sorted(open_midi)[1] - 0.5 else note_thr
        act = N[:, p] > thr
        if not act.any():
            continue
        on = O[:, p]
        peaks = np.flatnonzero((on > onset_thr) & (on >= np.roll(on, 1)) & (on >= np.roll(on, -1)))
        cuts = np.zeros(len(act), bool)
        cuts[peaks] = True
        t = 0
        while t < len(act):
            if not act[t]:
                t += 1
                continue
            s = t
            t += 1
            while t < len(act) and act[t] and not cuts[t]:
                t += 1
            if t - s >= min_len:
                cb = C[s:t, max(0, 3 * p - 2): 3 * p + 3]
                k = np.arange(max(0, 3 * p - 2), min(C.shape[1], 3 * p + 3)) - 3 * p
                w = np.maximum(cb, 1e-6)
                fine = (w * k[None, : w.shape[1]]).sum(1) / w.sum(1) / 3.0
                f0 = midi_hz(midi + np.clip(fine, -0.5, 0.5))
                a = int(round(s / scale))
                b = max(a + 1, int(round(t / scale)))
                idx = np.minimum(((np.arange(a, b) * scale).astype(int) - s), len(f0) - 1)
                out.append(Track(start=a, f0=list(np.asarray(f0)[np.maximum(idx, 0)]), sal=list(N[s:t, p][np.maximum(idx, 0)] * 100)))
    out.sort(key=lambda tr: tr.start)
    return fix_octaves(out, x, sr, hop, open_midi) if octave_fix else out
