"""What every mel vocoder here shares: its log-mel front end, the shift of that mel in Hz, and chunked vocoding
back onto the input's timeline.

The front end is the HiFi-GAN recipe that BigVGAN and DisCoder were both trained on: a Hann STFT with
center=False after reflect padding of (n_fft - hop) / 2 on each side, |X| = sqrt(re^2 + im^2 + 1e-9), librosa's
slaney mel basis, natural log clamped at 1e-5. Frame i then covers input samples [hop i - (n_fft - hop)/2,
hop i + (n_fft + hop)/2), centred on hop i + hop/2, and the vocoder writes samples [hop i, hop i + hop).
"""

from __future__ import annotations

import functools
from fractions import Fraction

import librosa
import numpy as np
from scipy import signal

from . import device, require_torch

LOG_FLOOR = float(np.log(1e-5))  # the vocoders' "silence"


class MelVocoder:
    name = "?"
    sr = 44100
    n_fft = 2048
    hop = 512
    n_mels = 128
    frame_multiple = 1  # the model needs a multiple of this many frames (DisCoder downsamples by 2)
    delay = 0  # output lag in samples (positive = late), removed in vocode()
    chunk_frames = 1024
    context_frames = 48
    xfade = 1024
    # The generators end in tanh; run them this many dB below the input's level (the log-mel lowered by a
    # constant) and raise the output back, so tanh never squashes a peak and the level is unchanged.
    headroom_db = 6.0
    # If set, the model sees the input at this integrated loudness instead (what it was trained on), and the
    # output is brought back by the same gain: the level that comes out is still the input's.
    target_lufs: float | None = None

    # ------------------------------------------------------------------------------------------ model

    @functools.cached_property
    def model(self):
        return self._load()

    def _load(self):  # -> torch module on device()
        raise NotImplementedError

    def _run(self, mel):  # mel tensor (1, n_mels, frames) on device -> audio tensor (frames * hop,)
        raise NotImplementedError

    # ------------------------------------------------------------------------------------------ front end

    @functools.cached_property
    def mel_basis(self) -> np.ndarray:
        return librosa.filters.mel(sr=self.sr, n_fft=self.n_fft, n_mels=self.n_mels, fmin=0, fmax=None).astype(np.float32)

    @functools.cached_property
    def mel_centres(self) -> np.ndarray:
        """Centre frequency (Hz) of each band (librosa's slaney mel scale, as the basis uses)."""
        return librosa.mel_frequencies(n_mels=self.n_mels + 2, fmin=0, fmax=self.sr / 2)[1:-1]

    def n_frames(self, n: int) -> int:
        f = -(-n // self.hop)
        return -(-f // self.frame_multiple) * self.frame_multiple

    def magnitude(self, x: np.ndarray) -> np.ndarray:
        """|STFT| (bins x frames) exactly as the model's mel front end takes it; x is zero-padded at the end to
        n_frames(len(x)) * hop samples."""
        torch = require_torch()
        x = np.asarray(x, np.float32)
        x = np.concatenate([x, np.zeros(self.n_frames(len(x)) * self.hop - len(x), np.float32)])
        y = torch.from_numpy(x)[None]
        pad = (self.n_fft - self.hop) // 2
        y = torch.nn.functional.pad(y[:, None], (pad, pad), mode="reflect")[:, 0]
        spec = torch.stft(y, self.n_fft, hop_length=self.hop, win_length=self.n_fft, window=torch.hann_window(self.n_fft),
                          center=False, normalized=False, onesided=True, return_complex=True)
        return torch.sqrt(spec.real**2 + spec.imag**2 + 1e-9)[0].numpy()

    def magnitude_varispeed(self, x: np.ndarray, semitones: float) -> np.ndarray:
        """|STFT| of x played back slower by r = 2^(-semitones/12) (tape-style resampling: every partial and the
        whole spectrum land exactly r times lower in Hz, with the true shape and level of a lower tone), framed so
        that frame i still sits on the *input's* timeline: frame i is centred on (hop i + hop/2) * r in the slowed
        signal, which is where the input's frame i went. Same window, same bins as magnitude(); only the frame
        positions follow the slowed clock, so the vocoder writes everything back at the original times.

        This is the exact form of "shift the spectrogram in Hz": no interpolation along frequency at all. What it
        changes besides pitch is time resolution inside a frame (an attack is r times longer in the slowed
        signal: 1.12x for -2, 1.26x for -4, against a 46 ms window)."""
        x = np.asarray(x, np.float64)
        q = Fraction(2.0 ** (-semitones / 12.0)).limit_denominator(1000)  # relative error < 1e-6 (< 0.002 cent)
        xs = signal.resample_poly(x, q.numerator, q.denominator)
        r = q.numerator / q.denominator
        T, nf = self.n_frames(len(x)), self.n_fft
        starts = np.round((np.arange(T) * self.hop + self.hop / 2) * r - nf / 2).astype(np.int64)
        # the input's front end reflects at the start and is zero after the end: do the same to the slowed copy
        lead = nf
        xs = np.concatenate([np.pad(xs, (lead, 0), mode="reflect"), np.zeros(max(0, starts[-1] + nf - len(xs)) + nf)])
        frames = xs[(starts + lead)[:, None] + np.arange(nf)[None, :]] * signal.get_window("hann", nf, fftbins=True)[None, :]
        X = np.fft.rfft(frames, axis=1).T
        return np.sqrt(X.real**2 + X.imag**2 + 1e-9).astype(np.float32)

    def keep_envelope(self, M_in: np.ndarray, M_out: np.ndarray, sigma_bands: float = 3.0, max_db: float = 12.0) -> np.ndarray:
        """M_out with the input's long-term spectral envelope put back: a fixed EQ (the same for every frame) equal
        to the difference of the two log-mels' time averages, each smoothed across bands (Gaussian, sigma about
        1/3 octave). A fixed filter is what the guitar body, cab, mic and room are, and they don't move when the
        strings are tuned down; per-note detail (pluck-position combs, which do move) is far finer than the
        smoothing and stays shifted. Bands where either side is near silence get no correction."""
        from scipy.ndimage import gaussian_filter1d

        e = np.exp(M_in).sum(axis=0)
        live = e > e.max() * 1e-4  # frames within 40 dB of the loudest
        if not live.any():
            return M_out
        a = gaussian_filter1d(M_in[:, live].mean(axis=1), sigma_bands, mode="nearest")
        b = gaussian_filter1d(M_out[:, live].mean(axis=1), sigma_bands, mode="nearest")
        lim = max_db * np.log(10) / 20
        d = np.clip(a - b, -lim, lim)
        d[(a < LOG_FLOOR + 2) | (b < LOG_FLOOR + 2)] = 0.0
        return np.maximum(M_out + d[:, None], LOG_FLOOR).astype(np.float32)

    def mag_to_logmel(self, S: np.ndarray) -> np.ndarray:
        return np.log(np.maximum(self.mel_basis @ S, 1e-5)).astype(np.float32)

    def log_mel(self, x: np.ndarray) -> np.ndarray:
        return self.mag_to_logmel(self.magnitude(x))

    # ------------------------------------------------------------------------------------------ shifts

    def shift_mel(self, M: np.ndarray, semitones: float) -> np.ndarray:
        """Move a log-mel down (semitones < 0) or up along frequency, exactly in Hz.

        Band j, centred at f_j, takes what the input had at f_j * 2^(-semitones/12) (higher, for a shift down),
        read off the input's bands by linear interpolation on the mel scale (the axis they are evenly spaced
        on). Bands whose source lies outside the analysed range (above the top band's centre when shifting
        down, below the lowest centre, i.e. towards 0 Hz, when shifting up) are left quiet."""
        r = 2.0 ** (-semitones / 12.0)
        fc = self.mel_centres
        mc = librosa.hz_to_mel(fc)
        ms = librosa.hz_to_mel(fc * r)
        out = np.full_like(M, LOG_FLOOR)
        ok = (ms >= mc[0]) & (ms <= mc[-1])
        lo = np.clip(np.searchsorted(mc, ms[ok]) - 1, 0, len(mc) - 2)
        w = ((ms[ok] - mc[lo]) / (mc[lo + 1] - mc[lo]))[:, None]
        out[ok] = (1 - w) * M[lo] + w * M[lo + 1]
        return out.astype(np.float32)

    @staticmethod
    def shift_lin(S: np.ndarray, semitones: float, tonal_gain: bool = False) -> np.ndarray:
        """Move a linear-frequency magnitude spectrogram (bins x frames) by `semitones`, exactly in Hz.

        Bin f takes the input's magnitude at f * 2^(-semitones/12) (linear interpolation between bins); bins
        whose source is past Nyquist are left at the floor. A sinusoid's main lobe gets r times narrower when the
        axis is squeezed, so its summed magnitude in a mel band drops by r; tonal_gain multiplies by r to keep
        partials at their level (noise then comes out r times louder)."""
        r = 2.0 ** (-semitones / 12.0)
        nb = S.shape[0]
        src = np.arange(nb) * r
        ok = src <= nb - 1
        i0 = np.floor(src[ok]).astype(int)
        i1 = np.minimum(i0 + 1, nb - 1)
        w = (src[ok] - i0)[:, None]
        out = np.full_like(S, 1e-5)
        out[ok] = (1 - w) * S[i0] + w * S[i1]
        if tonal_gain:
            out[ok] *= r
        return out

    # ------------------------------------------------------------------------------------------ synthesis

    def input_gain_db(self, x: np.ndarray, headroom_db: float | None = None) -> float:
        """Gain applied to the input before the model (and undone after it)."""
        if self.target_lufs is not None:
            from ..metrics import lufs

            v = lufs(x, self.sr)
            return float(np.clip(self.target_lufs - v, -30, 30)) if np.isfinite(v) else 0.0
        return -(self.headroom_db if headroom_db is None else headroom_db)

    def vocode(self, M: np.ndarray, n: int, gain_db: float = 0.0) -> np.ndarray:
        """Log-mel (n_mels x n_frames(n)) to n samples on the input's timeline: chunks of chunk_frames with
        context_frames of real context either side and a short crossfade, delay removed. The model hears the mel
        gain_db louder and the output is lowered by gain_db again."""
        torch = require_torch()
        hop, fm = self.hop, self.frame_multiple
        M = np.maximum(M + gain_db * np.log(10) / 20, LOG_FLOOR).astype(np.float32)
        T = M.shape[1]
        assert T % fm == 0, (T, fm)
        cf = self.chunk_frames // fm * fm
        ctx = self.context_frames // fm * fm
        total = T * hop
        out = np.zeros(total, np.float32)
        weight = np.zeros(total, np.float32)
        xf = self.xfade
        model = self.model
        for a in range(0, T, cf):
            b = min(T, a + cf)
            lo, hi = max(0, a - ctx), min(T, b + ctx)
            m = torch.from_numpy(np.ascontiguousarray(M[:, lo:hi]))[None].to(device())
            with torch.inference_mode():
                y = self._run(m).float().cpu().numpy().reshape(-1)
            ka = a * hop - (xf // 2 if a > 0 else 0)
            kb = b * hop + (xf // 2 if b < T else 0)
            seg = y[ka - lo * hop : kb - lo * hop]
            w = np.ones(len(seg), np.float32)
            if a > 0:
                w[:xf] = np.linspace(0, 1, xf, dtype=np.float32)
            if b < T:
                w[-xf:] = np.linspace(1, 0, xf, dtype=np.float32)
            out[ka:kb] += seg * w
            weight[ka:kb] += w
        out = out / np.maximum(weight, 1e-6)
        d = self.delay
        if d > 0:
            out = np.concatenate([out[d:], np.zeros(d, np.float32)])
        elif d < 0:
            out = np.concatenate([np.zeros(-d, np.float32), out[:d]])
        return (out[:n] * 10 ** (-gain_db / 20)).astype(np.float32)

    def resynth(self, x: np.ndarray, headroom_db: float | None = None) -> np.ndarray:
        """Identity: x through the model's mel and back (the ceiling for every method built on this vocoder)."""
        x = np.asarray(x, np.float32)
        return self.vocode(self.log_mel(x), len(x), self.input_gain_db(x, headroom_db))

    def shift(self, x: np.ndarray, sr: int, semitones: float, domain: str = "varispeed", tonal_gain: bool = False,
              envelope: bool = False) -> np.ndarray:
        """x with its spectrogram moved by `semitones` in Hz, re-vocoded.

        domain  "varispeed": the spectrogram of a slowed copy, framed on the input's clock (exact, default)
                "lin": the linear |STFT| interpolated along frequency, then mel
                "mel": the log-mel interpolated along its band centres
        envelope  keep the input's long-term spectral envelope (body, mic, room) in place (keep_envelope)"""
        if sr != self.sr:
            raise ValueError(f"{self.name} works at {self.sr} Hz, got {sr}")
        x = np.asarray(x, np.float32)
        if domain == "mel":
            M = self.shift_mel(self.log_mel(x), semitones)
        elif domain == "lin":
            M = self.mag_to_logmel(self.shift_lin(self.magnitude(x), semitones, tonal_gain))
        elif domain == "varispeed":
            M = self.mag_to_logmel(self.magnitude_varispeed(x, semitones))
        else:
            raise ValueError(domain)
        if envelope:
            M = self.keep_envelope(self.log_mel(x), M)
        return self.vocode(M, len(x), self.input_gain_db(x))
