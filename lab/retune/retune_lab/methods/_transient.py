"""Keep pick attacks sharp after a shift: no smear before the attack, and the attack's first ms from the input.

Every STFT shifter spreads an attack over its analysis window, so energy shows up 5-40 ms *before* the pick
(pre-echo: +18-25 dB on tier A for every engine) and the attack itself comes out soft. `restore(y, x, sr)`
repairs the shifted output y using the input x, only around the input's attacks:

1. Attacks: onsets of x (librosa spectral flux), each moved to where the >2 kHz envelope starts its rise, and
   kept only if that envelope jumps at least MIN_JUMP_DB over the 20 ms before (on laptop-mic noise a weak
   "onset" is not an attack).
2. Pre-echo clamp (per band: <400 Hz, 400-2500 Hz, >2500 Hz, split with zero-phase filters that sum back
   exactly): in the PRE_MS before each attack, y's band envelope may not exceed HEADROOM x the input's band
   envelope times the band's normal y/x level ratio (measured 60-160 ms before the attack). Where the input
   is ringing out the previous note, y is left alone (the clamp is ~1); where the input is quiet, the smear
   is pulled down to the input's level. Gain only, smoothed so it never overshoots: no phase change, no click.
3. Attack transplant (optional): for ATTACK_MS after a strong attack, the >2500 Hz band of y is replaced by
   the input's, with raised-cosine fades. The pick's broadband click carries little pitch, so it doesn't need
   shifting; the low and mid bands (where the notes are) always come from the shifter. Only attacks that jump
   MIN_JUMP_DB + 3 dB get it, so a noisy laptop "onset" never pastes unshifted content in.

Gains are applied on top of the aligned shifter output, so timing stays sample-exact.
"""

from __future__ import annotations

import librosa
import numpy as np
from scipy import ndimage, signal

SPLITS = (400.0, 2500.0)
PRE_MS = 45.0
HEADROOM = 1.25  # +2 dB over the input-matched level before the attack is still allowed
ATTACK_MS = 8.0
MIN_JUMP_DB = 9.0
ENV_MS = (10.0, 4.0, 2.0)  # envelope window per band: long enough not to follow a low note's waveform


def _bands(x: np.ndarray, sr: int) -> list[np.ndarray]:
    out, rest = [], x.astype(np.float64)
    for fc in SPLITS:
        sos = signal.butter(4, fc / (sr / 2), "low", output="sos")
        lo = signal.sosfiltfilt(sos, rest)
        out.append(lo)
        rest = rest - lo
    out.append(rest)
    return out  # sums back to x exactly


def _env(b: np.ndarray, sr: int, ms: float, trailing: bool = False) -> np.ndarray:
    """RMS envelope over `ms`; trailing=True looks only backwards, so it can't see an attack coming."""
    n = max(1, int(ms * 1e-3 * sr))
    p = b.astype(np.float64) ** 2
    if trailing:
        c = np.concatenate([[0.0], np.cumsum(p)])
        idx = np.arange(1, len(p) + 1)
        m = (c[idx] - c[np.maximum(idx - n, 0)]) / np.minimum(idx, n)
    else:
        m = ndimage.uniform_filter1d(p, n, mode="nearest")
    return np.sqrt(np.maximum(m, 0.0)) + 1e-9


def _hf_env_db(x: np.ndarray, sr: int) -> np.ndarray:
    sos = signal.butter(4, 2000 / (sr / 2), "high", output="sos")
    h = signal.sosfiltfilt(sos, x.astype(np.float64))
    return 20 * np.log10(_env(h, sr, 1.0))


def attacks(x: np.ndarray, sr: int) -> list[tuple[int, float]]:
    """(sample index of the attack start, jump in dB of the >2 kHz envelope) for each real attack in x."""
    if len(x) < int(0.1 * sr):
        return []
    hop = 128
    env = librosa.onset.onset_strength(y=x.astype(np.float32), sr=sr, hop_length=hop, n_mels=64)
    fr = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=hop, backtrack=False, units="frames", delta=0.03)
    hdb = _hf_env_db(x, sr)
    ms = sr // 1000
    out: list[tuple[int, float]] = []
    for f in fr:
        t = int(f * hop)
        pre = hdb[max(0, t - 45 * ms): max(0, t - 15 * ms)]
        post_a, post_b = max(0, t - 10 * ms), min(len(x), t + 40 * ms)
        if len(pre) < 5 * ms or post_b - post_a < 5 * ms:
            continue
        floor = float(np.median(pre))
        pk = post_a + int(np.argmax(hdb[post_a:post_b]))
        jump = float(hdb[pk]) - floor
        if jump < MIN_JUMP_DB:
            continue
        # a quarter of the way up the rise (in dB), but never more than 30 dB under the peak: out of digital
        # silence the zero-phase filters' pre-ringing would otherwise put the "start" ms early
        thr = max(floor + 0.25 * jump, float(hdb[pk]) - 30.0)
        s0 = max(0, t - 20 * ms)
        above = np.flatnonzero(hdb[s0: pk + 1] > thr)
        i = s0 + int(above[0]) if len(above) else pk
        if out and i - out[-1][0] < 30 * ms:  # a strum: keep the first string's attack
            continue
        out.append((i, jump))
    return out


def _smooth_min(g: np.ndarray, half: int) -> np.ndarray:
    """Smooth a gain without ever exceeding it (min filter, then a kernel no wider than the filter)."""
    g = ndimage.minimum_filter1d(g, 2 * half + 1, mode="nearest")
    k = signal.windows.hann(2 * half + 3)[1:-1]
    return np.convolve(np.pad(g, half, mode="edge"), k / k.sum(), mode="valid")


def _ramp(n: int) -> np.ndarray:
    return 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n)) if n > 0 else np.zeros(0)


def restore(y: np.ndarray, x: np.ndarray, sr: int, pre: bool = True, transplant: bool = True,
            pre_ms: float = PRE_MS, attack_ms: float = ATTACK_MS, headroom: float = HEADROOM) -> np.ndarray:
    n = len(x)
    att = attacks(x, sr)
    if not att:
        return y
    ms = sr // 1000
    xb, yb = _bands(x, sr), _bands(y, sr)
    out_bands = []
    for bi, (xs, ys) in enumerate(zip(xb, yb)):
        g = np.ones(n)
        if pre:
            ex, ey = _env(xs, sr, ENV_MS[bi], trailing=True), _env(ys, sr, ENV_MS[bi], trailing=True)
            raw = np.minimum(1.0, headroom * ex / ey)
            prev_end = 0
            for i, _ in att:
                a = max(prev_end, i - int(pre_ms * ms))
                e = max(a, i - ms // 2)
                prev_end = i + 10 * ms
                if e - a < 2 * ms:
                    continue
                r0, r1 = max(0, i - 160 * ms), max(0, i - 60 * ms)
                ratio = 1.0
                if r1 - r0 > 20 * ms:
                    live = ex[r0:r1] > 10 ** (-60 / 20) * (np.max(np.abs(x)) + 1e-9)
                    if live.sum() > 10 * ms:
                        ratio = float(np.clip(np.median(ey[r0:r1][live] / ex[r0:r1][live]), 0.25, 4.0))
                seg = np.minimum(1.0, raw[a:e] * ratio)
                m = np.ones(e - a)
                fade = min(3 * ms, (e - a) // 2)
                m[:fade] = _ramp(fade)
                g[a:e] = np.minimum(g[a:e], 1.0 - m * (1.0 - seg))
            g = _smooth_min(g, max(1, ms // 2))
        ob = ys * g
        if transplant and bi == len(xb) - 1:
            w = np.zeros(n)
            fi, fo = ms, 6 * ms
            for i, jump in att:
                if jump < MIN_JUMP_DB + 3:
                    continue
                a0, a1 = i - fi, i + int(attack_ms * ms)
                env = np.concatenate([_ramp(fi), np.ones(a1 - i), _ramp(fo)[::-1]])
                s0, s1 = max(0, a0), min(n, a0 + len(env))
                w[s0:s1] = np.maximum(w[s0:s1], env[s0 - a0: s1 - a0])
            ob = (1.0 - w) * ob + w * xs
        out_bands.append(ob)
    return np.sum(out_bands, axis=0).astype(np.float32)
