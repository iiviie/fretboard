"""Metrics for a pitch-shifted guitar recording.

With ground truth (the same passage really played k semitones lower), compare output y to ground truth g:
  mrstft_db        multi-resolution STFT log-magnitude distance (mean |dB difference|, 80 dB floor)   lower better
  logmel_db        log-mel distance (80 mels, mean |dB difference|)                                    lower better
  envelope_db      cepstrally smoothed spectral envelope distance (body/formant shape), RMS dB         lower better
  pitch_gt_cents   global pitch offset of y against g (log-frequency spectrum cross-correlation)       0 is right
  note_cents       per-note median |f0 error| from pYIN (monophonic items), against g's own f0          lower better
  onset_corr       correlation of onset-strength envelopes                                             higher better
  preecho_db       energy 5-40 ms before true onsets relative to 0-35 ms after, minus the same for g   lower better
  visqol           ViSQOL v3 audio mode MOS-LQO (1-5), y against g                                     higher better
  lufs_delta       loudness of y minus loudness of g (LU)                                              0 is right

Without ground truth (compare to the input x and the requested shift):
  shift_err_cents  measured shift (y vs x, log-frequency xcorr) minus the requested -100k cents       0 is right
  onset_ms         median |time error| of y's onsets against x's (or g's) onsets, same detector; + miss rate lower better
  preecho_db       as above, relative to x
  note_cents       per-note error against x's own pYIN f0 moved by -k semitones (monophonic items)
  roundtrip_*      shift -k then +k, compare with x (reported, not ranked: identity round-trips perfectly)
  lufs_delta       loudness of y minus loudness of x
"""

from __future__ import annotations

import warnings
from functools import lru_cache

import librosa
import numpy as np
from scipy import ndimage, signal

from .audio import SR, apply_chain, resample

EPS = 1e-10


# ------------------------------------------------------------------------------------------- spectra


def _stft_db(x: np.ndarray, n_fft: int, hop: int) -> np.ndarray:
    S = np.abs(librosa.stft(x, n_fft=n_fft, hop_length=hop, window="hann", center=True))
    return 20 * np.log10(S + EPS)


def _active_l1(a: np.ndarray, b: np.ndarray, ref_max: float, rng_db: float = 70.0) -> float:
    """Mean |dB difference| over the bins where either signal is within rng_db of the reference's peak.

    Bins where both are below that floor (silence, between partials) are left out, otherwise they dilute
    every difference toward 0 and a wrongly pitched output can look almost perfect."""
    fl = ref_max - rng_db
    a, b = np.maximum(a, fl), np.maximum(b, fl)
    act = (a > fl) | (b > fl)
    if not act.any():
        return 0.0
    return float(np.mean(np.abs(a - b)[act]))


def mrstft_db(y: np.ndarray, ref: np.ndarray, sizes=(512, 1024, 2048)) -> float:
    """Mean |dB difference| over active STFT bins (70 dB range), averaged over three resolutions."""
    out = []
    for n in sizes:
        Y, R = _stft_db(y, n, n // 4), _stft_db(ref, n, n // 4)
        out.append(_active_l1(Y, R, R.max()))
    return float(np.mean(out))


@lru_cache(maxsize=4)
def _mel_fb(sr: int, n_fft: int, n_mels: int) -> np.ndarray:
    return librosa.filters.mel(sr=sr, n_fft=n_fft, n_mels=n_mels, fmin=30, fmax=sr / 2)


def logmel_db(y: np.ndarray, ref: np.ndarray, sr: int = SR, n_mels: int = 80) -> float:
    fb = _mel_fb(sr, 2048, n_mels)

    def m(x):
        S = np.abs(librosa.stft(x, n_fft=2048, hop_length=512)) ** 2
        return 10 * np.log10(fb @ S + EPS)

    Y, R = m(y), m(ref)
    return _active_l1(Y, R, R.max())


def _cep_envelope(x: np.ndarray, n_fft: int = 2048, hop: int = 512, lifter: int = 40) -> tuple[np.ndarray, np.ndarray]:
    S = np.abs(librosa.stft(x, n_fft=n_fft, hop_length=hop)) + 1e-7
    logS = np.log(S)
    c = np.fft.irfft(logS, axis=0)
    c[lifter:-lifter] = 0
    env = np.fft.rfft(c, axis=0).real
    energy = np.sum(S**2, axis=0)
    return env * (20 / np.log(10)), energy


def envelope_db(y: np.ndarray, ref: np.ndarray, sr: int = SR, fmin: float = 100, fmax: float = 8000) -> float:
    """RMS dB difference of cepstrally smoothed envelopes (lifter 40 = ~0.9 ms), over frames where ref plays."""
    Ey, _ = _cep_envelope(y)
    Er, en = _cep_envelope(ref)
    freqs = np.fft.rfftfreq(2048, 1 / sr)
    band = (freqs >= fmin) & (freqs <= fmax)
    active = en > en.max() * 10 ** (-40 / 10)
    if not active.any():
        return float("nan")
    Ey, Er = Ey[band][:, active], Er[band][:, active]
    # per frame, only where the reference's envelope is within 50 dB of its own peak
    live = Er > Er.max(axis=0, keepdims=True) - 50
    d = (Ey - Er)[live]
    return float(np.sqrt(np.mean(d**2)))


# ------------------------------------------------------------------------------------------- pitch

_LF_STEP = 5.0  # cents per log-frequency bin
_LF_FMIN, _LF_FMAX = 90.0, 5000.0


def logfreq_frames(x: np.ndarray, sr: int = SR) -> np.ndarray:
    """Per-frame spectral peaks on a 5-cent log-frequency grid (frames x bins), with everything that does not
    move with the playing removed:
      - a 45 dB range below the loudest bin (hiss and hum can't vote),
      - the per-bin mean over time (a fixed filter: body, cab, mic, a room's comb ripple, stationary noise),
      - each frame's +-1/4-octave moving average (the envelope), keeping only peaks > 6 dB above it.
    What is left is the partials of the notes as they change, which is what a pitch shift moves."""
    n_fft, hop = 8192, 2048
    S = np.abs(librosa.stft(np.asarray(x, np.float32), n_fft=n_fft, hop_length=hop))
    freqs = np.fft.rfftfreq(n_fft, 1 / sr)
    n = int(1200 * np.log2(_LF_FMAX / _LF_FMIN) / _LF_STEP)
    grid = _LF_FMIN * 2 ** (np.arange(n) * _LF_STEP / 1200)
    # linear interpolation of each frame onto the log grid
    idx = np.searchsorted(freqs, grid) - 1
    frac = (grid - freqs[idx]) / (freqs[1] - freqs[0])
    G = S[idx] * (1 - frac)[:, None] + S[idx + 1] * frac[:, None]  # bins x frames
    floor = 10 ** (-45 / 20) * (G.max() + EPS)
    L = np.log(np.maximum(G, floor))
    L = L - L.mean(axis=1, keepdims=True)
    w = int(300 / _LF_STEP)
    ker = np.ones(2 * w + 1) / (2 * w + 1)
    env = signal.fftconvolve(L, ker[:, None], mode="same", axes=0)
    P = np.maximum(L - env - np.log(2.0), 0)
    return P.T  # frames x bins


def pitch_offset_cents(y: np.ndarray, ref: np.ndarray, expected: float = 0.0, search: float = 450.0, sr: int = SR) -> float:
    """Global pitch offset of y relative to ref in cents (negative = y is lower), searched within expected +- search.

    Frame by frame (y and ref are time-aligned) cross-correlation of log-frequency peak spectra, summed over
    frames, peak refined by parabolic interpolation."""
    n = min(len(y), len(ref))
    A, B = logfreq_frames(y[:n], sr), logfreq_frames(ref[:n], sr)
    if A.max() <= 0 or B.max() <= 0:
        return float("nan")
    nb = A.shape[1]
    nfft = 1 << int(np.ceil(np.log2(2 * nb)))
    # c[L] = sum_t sum_i A[t, i + L] B[t, i]
    X = np.fft.rfft(A, nfft, axis=1) * np.conj(np.fft.rfft(B, nfft, axis=1))
    c = np.fft.irfft(X.sum(axis=0), nfft)
    lags = np.arange(int((expected - search) / _LF_STEP), int((expected + search) / _LF_STEP) + 1)
    # normalise by the overlap so large lags aren't favoured or punished for their shorter overlap
    ea = np.cumsum((A**2).sum(axis=0))
    eb = np.cumsum((B**2).sum(axis=0))
    vals = []
    for L in lags:
        ov_a = ea[-1] - (ea[L - 1] if L > 0 else 0) if L >= 0 else ea[nb + L - 1]
        ov_b = eb[nb - L - 1] if L >= 0 else eb[-1] - eb[-L - 1]
        vals.append(c[L % nfft] / np.sqrt(ov_a * ov_b + EPS))
    vals = np.array(vals)
    i = int(np.argmax(vals))
    off = 0.0
    if 0 < i < len(vals) - 1:
        y0, y1, y2 = vals[i - 1], vals[i], vals[i + 1]
        den = y0 - 2 * y1 + y2
        off = 0.5 * (y0 - y2) / den if den != 0 else 0.0
    return float((lags[i] + off) * _LF_STEP)


def pyin_track(x: np.ndarray, sr: int = SR) -> tuple[np.ndarray, np.ndarray]:
    """(times, f0 with NaN where unvoiced) at 22.05 kHz, 11.6 ms hop."""
    sr2 = 22050
    x2 = resample(x, sr, sr2)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        f0, vflag, _ = librosa.pyin(x2, fmin=45.0, fmax=1400.0, sr=sr2, frame_length=2048, hop_length=256, center=True)  # 10-cent pitch states
    f0 = np.where(vflag, f0, np.nan)
    t = librosa.frames_to_time(np.arange(len(f0)), sr=sr2, hop_length=256)
    return t, f0


def note_medians(track: tuple[np.ndarray, np.ndarray], notes: list[dict]) -> list[float]:
    t, f0 = track
    out = []
    for n in notes:
        if not n.get("steady", True) or n.get("mute", False):
            out.append(np.nan)
            continue
        a = n["onset"] + 0.04
        b = min(n["offset"], n["onset"] + 0.5) - 0.01
        if b - a < 0.05:
            out.append(np.nan)
            continue
        sel = (t >= a) & (t <= b)
        v = f0[sel]
        v = v[np.isfinite(v)]
        out.append(float(np.median(v)) if len(v) >= 3 else np.nan)
    return out


def note_errors(y_med: list[float], ref_med: list[float], ref_shift_semitones: float = 0.0) -> dict:
    """Per-note pitch error stats. ref_med is moved by ref_shift_semitones first (for the no-ground-truth case)."""
    errs, missing, n_ref = [], 0, 0
    for a, r in zip(y_med, ref_med):
        if not np.isfinite(r):
            continue
        n_ref += 1
        if not np.isfinite(a):
            missing += 1
            continue
        e = 1200 * np.log2(a / (r * 2 ** (ref_shift_semitones / 12)))
        e = (e + 600) % 1200 - 600 if abs(e) > 600 else e  # an octave error reads as 1200, fold it to show the rest
        errs.append(e)
    if n_ref == 0:
        return {}
    errs = np.abs(np.array(errs)) if errs else np.array([])
    return {
        "note_cents": float(np.median(errs)) if len(errs) else float("nan"),
        "note_within25": float(np.mean(errs <= 25)) * (len(errs) / n_ref) if len(errs) else 0.0,
        "note_missing": missing / n_ref,
        "n_notes_scored": n_ref,
    }


# ------------------------------------------------------------------------------------------- timing

HOP_ON = 256


def onset_env(x: np.ndarray, sr: int = SR) -> np.ndarray:
    return librosa.onset.onset_strength(y=x, sr=sr, hop_length=HOP_ON, n_mels=64)


def onset_corr(y: np.ndarray, ref: np.ndarray, sr: int = SR) -> float:
    a, b = onset_env(y, sr), onset_env(ref, sr)
    n = min(len(a), len(b))
    a, b = a[:n], b[:n]
    if a.std() < EPS or b.std() < EPS:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


def detect_onsets(x: np.ndarray, sr: int = SR) -> np.ndarray:
    env = onset_env(x, sr)
    fr = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=HOP_ON, backtrack=False, units="frames", delta=0.1)
    return librosa.frames_to_time(fr, sr=sr, hop_length=HOP_ON)


def onset_timing(y: np.ndarray, x_onsets: np.ndarray, sr: int = SR, tol: float = 0.07) -> dict:
    """Onsets of y against the input's onsets (same detector): median |error| in ms and the share not found."""
    yo = detect_onsets(y, sr)
    if len(x_onsets) == 0:
        return {}
    errs, miss = [], 0
    for t in x_onsets:
        if len(yo) == 0:
            miss += 1
            continue
        j = int(np.argmin(np.abs(yo - t)))
        d = abs(yo[j] - t)
        if d <= tol:
            errs.append(d * 1000)
        else:
            miss += 1
    return {
        "onset_ms": float(np.median(errs)) if errs else float("nan"),
        "onset_miss": miss / len(x_onsets),
    }


def clean_onsets(onsets: list[float] | np.ndarray, min_gap: float = 0.06) -> np.ndarray:
    """First onset of each cluster (a strum's strings land within a few ms), and only those after a gap."""
    out = []
    last = -1.0
    for t in sorted(onsets):
        if t - last >= min_gap:
            out.append(t)
        last = t
    return np.array(out)


# Pre-attack energy more than 60 dB under the attack is inaudible (and far below any laptop take's noise
# floor), so ratios are floored there: a reference that is digital silence before each attack must not make
# -80 dB of residue in an output count as +35 dB of pre-echo.
PREECHO_FLOOR_DB = -60.0


def _preecho_ratios(x: np.ndarray, onsets: np.ndarray, sr: int = SR) -> np.ndarray:
    h = apply_chain(x, [("highpass", 1000, 0.707), ("highpass", 1000, 0.707)], sr).astype(np.float64)
    out = []
    for t in onsets:
        a, b = int((t - 0.040) * sr), int((t - 0.005) * sr)
        c, d = int(t * sr), int((t + 0.035) * sr)
        if a < 0 or d > len(h):
            out.append(np.nan)
            continue
        pre = np.mean(h[a:b] ** 2) + 1e-14
        post = np.mean(h[c:d] ** 2) + 1e-14
        out.append(max(10 * np.log10(pre / post), PREECHO_FLOOR_DB))
    return np.array(out)


def preecho_db(y: np.ndarray, ref: np.ndarray, onsets: np.ndarray, sr: int = SR) -> dict:
    """Pre-echo of y in excess of the reference's, at onsets where the reference is clean before the attack."""
    if len(onsets) == 0:
        return {}
    ry = _preecho_ratios(y, onsets, sr)
    rr = _preecho_ratios(ref, onsets, sr)
    ok = np.isfinite(ry) & np.isfinite(rr)
    clean = ok & (rr < -12)
    use = clean if clean.sum() >= 3 else ok
    if not use.any():
        return {}
    return {"preecho_db": float(np.median(ry[use] - rr[use])), "preecho_abs_db": float(np.median(ry[use])), "n_onsets": int(use.sum())}


# ------------------------------------------------------------------------------------------- loudness, perceptual


def lufs(x: np.ndarray, sr: int = SR) -> float:
    import pyloudnorm

    meter = pyloudnorm.Meter(sr)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        v = meter.integrated_loudness(np.asarray(x, dtype=np.float64))
    return float(v) if np.isfinite(v) else float("nan")


_VISQOL = None


def visqol(y: np.ndarray, ref: np.ndarray, sr: int = SR) -> float:
    """ViSQOL v3 audio mode MOS-LQO (visqol-python, a pure-Python port of google/visqol), at 48 kHz."""
    global _VISQOL
    try:
        if _VISQOL is None:
            from visqol import VisqolApi

            api = VisqolApi()
            api.create(mode="audio")
            _VISQOL = api
        r = _VISQOL.measure_from_arrays(resample(ref, sr, 48000).astype(np.float64), resample(y, sr, 48000).astype(np.float64), 48000)
        return float(r.moslqo)
    except Exception as e:  # never let the perceptual metric take the run down
        warnings.warn(f"visqol failed: {e}")
        return float("nan")


# ------------------------------------------------------------------------------------------- bundles


def reference_analysis(x: np.ndarray, gt: np.ndarray | None, notes: list[dict], mono: bool, sr: int = SR) -> dict:
    """Everything about the input/ground truth that every method's scoring reuses (computed once per item)."""
    ref = {
        "x_onsets": detect_onsets(x, sr),
        "lufs_x": lufs(x, sr),
    }
    true_on = [n["onset"] for n in notes] if notes else list(ref["x_onsets"])
    ref["true_onsets"] = clean_onsets(true_on)
    if mono and notes:
        ref["x_notes"] = note_medians(pyin_track(x, sr), notes)
        if gt is not None:
            ref["gt_notes"] = note_medians(pyin_track(gt, sr), notes)
    if gt is not None:
        ref["lufs_gt"] = lufs(gt, sr)
        ref["gt_onsets"] = detect_onsets(gt, sr)
    return ref


def score(y: np.ndarray, x: np.ndarray, gt: np.ndarray | None, k: int, notes: list[dict], mono: bool, ref: dict,
          sr: int = SR, with_visqol: bool = True) -> dict:
    """All metrics for one output y of input x shifted down k semitones."""
    m: dict = {}
    m["shift_err_cents"] = pitch_offset_cents(y, x, expected=-100 * k, sr=sr) + 100 * k
    # onsets against the same detector run on the ground truth (or the input when there is none), so a detector
    # quirk on the input is never held against a method
    m.update(onset_timing(y, ref["gt_onsets"] if gt is not None else ref["x_onsets"], sr))
    m["lufs_delta"] = lufs(y, sr) - (ref["lufs_gt"] if gt is not None else ref["lufs_x"])
    target = gt if gt is not None else x
    pe = preecho_db(y, target, ref["true_onsets"], sr)
    m.update(pe)
    if mono and notes:
        if gt is not None and "gt_notes" in ref:
            m.update(note_errors(note_medians(pyin_track(y, sr), notes), ref["gt_notes"]))
        else:
            m.update(note_errors(note_medians(pyin_track(y, sr), notes), ref["x_notes"], ref_shift_semitones=-k))
    if gt is not None:
        m["mrstft_db"] = mrstft_db(y, gt)
        m["logmel_db"] = logmel_db(y, gt, sr)
        m["envelope_db"] = envelope_db(y, gt, sr)
        m["pitch_gt_cents"] = pitch_offset_cents(y, gt, expected=0.0, sr=sr)
        m["onset_corr"] = onset_corr(y, gt, sr)
        if with_visqol:
            m["visqol"] = visqol(y, gt, sr)
    else:
        m["onset_corr"] = onset_corr(y, x, sr)
    return m


def roundtrip(rt: np.ndarray, x: np.ndarray, sr: int = SR) -> dict:
    return {"roundtrip_mrstft_db": mrstft_db(rt, x), "roundtrip_logmel_db": logmel_db(rt, x, sr)}


# ------------------------------------------------------------------------------------------- per-string pitch

# Per note of a polyphonic take: is it where its own string's shift puts it, rather than where another string's
# shift (or no shift) would have put it? For each annotated note, the harmonic salience of the output's spectral
# peaks is averaged over the note's steady part (onset+40 ms to at most 500 ms) and read at the note's target
# pitch T (source pitch + its own string's offset) and at its alternatives T + d, d = (another string's offset or
# 0) - its own offset, each as the peak within +-30 cents. The note lands if T beats every alternative. A note is
# scored only where the reference makes the same call clearly (the ground truth at T vs T + d, or without ground
# truth the input at its source pitch vs source + d, by a margin of 15% of the salience): chord tones that sit
# on another note's harmonics in the reference itself are left out rather than guessed.


def _str_profiles(x: np.ndarray, notes: list[dict], centres: list[float], span: float, sr: int = SR) -> list:
    from .strings._track import HARM_FMAX, STEP, _grid, _harm_windows, peak_spectrum

    n_fft = 1 << int(round(np.log2(sr * 0.186)))
    hop = n_fft // 16
    P = peak_spectrum(np.asarray(x, np.float32), sr, hop, n_fft)
    grid = _grid()
    wins = _harm_windows(P.shape[1])
    gm = 69 + 12 * np.log2(grid / 440.0)
    w = int(round(span / STEP))
    out = []
    for nt, c in zip(notes, centres):
        a = nt["onset"] + 0.04
        b = min(nt["offset"], nt["onset"] + 0.5) - 0.01
        if b - a < 0.06 or not nt.get("steady", True) or nt.get("mute", False):
            out.append(None)
            continue
        fa, fb = int(a * sr / hop), int(b * sr / hop) + 1
        if fb <= fa or fa >= P.shape[0]:
            out.append(None)
            continue
        p = P[fa:fb].mean(axis=0)
        j0 = int(np.argmin(np.abs(gm - c)))
        cand = np.arange(j0 - w, j0 + w + 1)
        sal = np.zeros(len(cand))
        cc = np.clip(cand, 0, len(grid) - 1)
        for h, off, lo, up in wins:
            L = lo + up + 1
            M = ndimage.maximum_filter1d(p, size=L, mode="constant")  # M[i] = max p[i - L//2 ...]
            idx = cand + off - lo + L // 2
            ok = (cand >= 0) & (idx < len(p)) & (grid[cc] * h <= HARM_FMAX)
            sal[ok] += h ** -0.5 * M[idx[ok]]
        out.append(sal if sal.max() > 0 else None)
    return out


def _alts(note: dict, offsets: list[int]) -> list[int]:
    o = offsets[int(note.get("string", 0))]
    return sorted(({o2 - o for o2 in offsets} | ({-o} if o else set())) - {0})


def _span(notes: list[dict], offsets: list[int]) -> float:
    m = max([abs(d) for n in notes for d in _alts(n, offsets)] or [0])
    return max(100.0 * m + 60.0, 250.0)


def _margins(profiles: list, notes: list[dict], offsets: list[int], span: float) -> list[tuple[float, float, float]]:
    """(salience at the centre, the best alternative's, cents of the local peak within +-50 c) per note."""
    out = []
    w = int(round(span / 10.0))
    for sal, n in zip(profiles, notes):
        alts = _alts(n, offsets)
        if sal is None or not alts:
            out.append((float("nan"),) * 3)
            continue

        def at(c):
            i = w + int(round(c / 10.0))
            return float(sal[max(0, i - 3): i + 4].max())

        loc = sal[w - 5: w + 6]
        out.append((at(0.0), max(at(100.0 * d) for d in alts), float((int(np.argmax(loc)) - 5) * 10.0)))
    return out


def string_targets(notes: list[dict], offsets: list[int]) -> tuple[list[float], list[float], float]:
    tgt = [n["midi"] + offsets[int(n.get("string", 0))] for n in notes]
    src = [float(n["midi"]) for n in notes]
    span = 100.0 * (max(abs(o) for o in offsets) + 1) + 50.0
    return tgt, src, max(span, 250.0)


def string_reference(x: np.ndarray, gt: np.ndarray | None, notes: list[dict], offsets: list[int], sr: int = SR) -> dict:
    """Which notes can be scored (computed once per item): the reference makes the call clearly."""
    if not notes or "string" not in notes[0]:
        return {}
    tgt, src, _ = string_targets(notes, offsets)
    span = _span(notes, offsets)
    ref, centres = (gt, tgt) if gt is not None else (x, src)
    m = _margins(_str_profiles(ref, notes, centres, span, sr), notes, offsets, span)
    return {"str_scoreable": [bool(np.isfinite(c) and c - a > 0.15 * c) for c, a, _ in m]}


def string_pitch(y: np.ndarray, notes: list[dict], offsets: list[int], ref: dict, sr: int = SR) -> dict:
    """string_ok: the mean of the landing rates of notes on moved strings and on strings left alone (each class
    counted where present), so getting only the majority class right (e.g. not shifting at all) scores 0.5."""
    sc = ref.get("str_scoreable")
    if not sc or not any(sc):
        return {}
    tgt, _, _ = string_targets(notes, offsets)
    span = _span(notes, offsets)
    m = _margins(_str_profiles(y, notes, tgt, span, sr), notes, offsets, span)
    land = [bool(np.isfinite(c) and c > a) for c, a, _ in m]
    moved = [offsets[int(n.get("string", 0))] != 0 for n in notes]
    res: dict = {}
    rates = []
    for label, want in (("moved", True), ("still", False)):
        v = [ld for ld, ok, mv in zip(land, sc, moved) if ok and mv == want]
        if v:
            res[f"string_land_{label}"] = float(np.mean(v))
            res[f"n_str_{label}"] = len(v)
            rates.append(float(np.mean(v)))
    res["string_land"] = float(np.mean([ld for ld, ok in zip(land, sc) if ok]))
    cents = [abs(ce) for (c, a, ce), ok, ld in zip(m, sc, land) if ok and ld]
    res["string_cents"] = float(np.median(cents)) if cents else float("nan")
    res["string_ok"] = float(np.mean(rates))
    return res
