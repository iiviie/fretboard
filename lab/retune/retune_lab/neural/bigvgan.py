"""BigVGAN v2 (44.1 kHz, 128 mel bands, 512x upsampling), NVIDIA, MIT licence.

  model card  https://huggingface.co/nvidia/bigvgan_v2_44khz_128band_512x
  code        https://github.com/NVIDIA/BigVGAN (the same files ship in the model repo, so both the code and the
              weights are fetched from that one Hugging Face repo at a pinned revision into the retune cache;
              nothing is vendored here)

What this module adds on top of the model:
  - `log_mel(x)`: the exact log-mel BigVGAN was trained on (librosa slaney mel, 2048-point Hann STFT, hop 512,
    reflect padding of (n_fft - hop) / 2, |X| with a 1e-9 floor, natural log clamped at 1e-5).
  - `shift_mel(M, k)` / `shift_lin`: the same spectrogram moved down k semitones, exactly in Hz.
  - `vocode(M, n)`: mel back to n samples on the input's timeline (delay measured and removed, long inputs
    processed in overlapping chunks).
"""

from __future__ import annotations

import functools
import importlib
import json
import sys

import librosa
import numpy as np

from . import device, require_torch, snapshot

REPO = "nvidia/bigvgan_v2_44khz_128band_512x"
REVISION = "95a9d1dcb12906c03edd938d77b9333d6ded7dfb"
CODE = ["bigvgan.py", "activations.py", "env.py", "utils.py", "meldataset.py", "alias_free_activation/torch/*.py", "LICENSE"]
WEIGHTS = ["config.json", "bigvgan_generator.pt"]

SR = 44100
N_FFT = 2048
HOP = 512
N_MELS = 128
LOG_FLOOR = float(np.log(1e-5))  # the model's "silence"

# Output lag of BigVGAN's resynthesis against its input, in samples (positive = output late), removed in vocode().
# `python -m retune_lab.neural.check` measures it phase-blind (envelope above 1 kHz) on synthetic plucks: +5 to
# +15 samples over six seeds, median 6.6 (0.15 ms), before this compensation. Frame i covers input samples
# [512 i - 768, 512 i + 1280) and the generator writes [512 i, 512 i + 512), so no structural delay is expected;
# what is left is the vocoder placing attacks a hair late within a frame.
DELAY = 7

CHUNK_FRAMES = 1024  # about 11.9 s per vocoder pass
CONTEXT_FRAMES = 48  # frames of real context on each side of a chunk (far beyond the stack's receptive field)
XFADE = 1024  # samples of crossfade where chunks meet
# The generator ends in tanh, and regenerated phase can raise the peak well above the input's (0.69 -> 0.99
# measured on a laptop-mic power chord), so the vocoder runs this many dB below the input's level (the log-mel
# lowered by a constant) and the output is raised back by the same amount: no tanh squashing, no level change.
HEADROOM_DB = 6.0


@functools.cache
def _model():
    torch = require_torch()
    folder = snapshot(REPO, REVISION, CODE + WEIGHTS)
    # BigVGAN's code imports its siblings as top-level modules (activations, utils, env, ...). Import it from the
    # snapshot folder, then take those generic names back out of sys.modules so they can't shadow anything else.
    generic = ["bigvgan", "activations", "utils", "env", "meldataset", "alias_free_activation"]
    saved = {m: sys.modules.pop(m) for m in list(sys.modules) if m.split(".")[0] in generic}
    sys.path.insert(0, folder)
    try:
        mod = importlib.import_module("bigvgan")
    finally:
        sys.path.remove(folder)
        for m in list(sys.modules):
            if m.split(".")[0] in generic:
                sys.modules.pop(m)
        sys.modules.update(saved)
    h = mod.AttrDict(json.loads(open(f"{folder}/config.json").read()))
    assert (h.sampling_rate, h.n_fft, h.hop_size, h.num_mels, h.fmin) == (SR, N_FFT, HOP, N_MELS, 0), "unexpected BigVGAN config"
    model = mod.BigVGAN(h, use_cuda_kernel=False)
    state = torch.load(f"{folder}/bigvgan_generator.pt", map_location="cpu", weights_only=False)
    model.load_state_dict(state["generator"])
    model.remove_weight_norm()
    return model.eval().to(device())


@functools.cache
def mel_basis() -> np.ndarray:
    return librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=N_MELS, fmin=0, fmax=None).astype(np.float32)


@functools.cache
def mel_centres() -> np.ndarray:
    """Centre frequency (Hz) of each of the 128 bands (librosa's slaney mel scale, as the basis uses)."""
    return librosa.mel_frequencies(n_mels=N_MELS + 2, fmin=0, fmax=SR / 2)[1:-1]


def _pad_len(n: int) -> int:
    return -n % HOP


def magnitude(x: np.ndarray) -> np.ndarray:
    """|STFT| exactly as BigVGAN's mel front end takes it (bins x frames), one frame per HOP input samples.

    x is zero-padded at the end to a multiple of HOP; frame i is centred on sample i*HOP + HOP/2."""
    torch = require_torch()
    x = np.asarray(x, np.float32)
    x = np.concatenate([x, np.zeros(_pad_len(len(x)), np.float32)])
    y = torch.from_numpy(x)[None]
    pad = (N_FFT - HOP) // 2
    y = torch.nn.functional.pad(y[:, None], (pad, pad), mode="reflect")[:, 0]
    spec = torch.stft(y, N_FFT, hop_length=HOP, win_length=N_FFT, window=torch.hann_window(N_FFT), center=False,
                      pad_mode="reflect", normalized=False, onesided=True, return_complex=True)
    return torch.sqrt(spec.real**2 + spec.imag**2 + 1e-9)[0].numpy()


def mag_to_logmel(S: np.ndarray) -> np.ndarray:
    return np.log(np.maximum(mel_basis() @ S, 1e-5)).astype(np.float32)


def log_mel(x: np.ndarray) -> np.ndarray:
    return mag_to_logmel(magnitude(x))


def shift_mel(M: np.ndarray, semitones: float) -> np.ndarray:
    """Move a log-mel down (semitones < 0) or up along frequency, exactly in Hz.

    Band j, centred at f_j, takes what the input had at f_j * 2^(-semitones/12), read off the input's bands by
    linear interpolation on the mel scale (the axis the bands are evenly spaced on). Output bands whose source
    would lie outside the analysed range (above the top band's centre when shifting down, below 0 Hz when
    shifting up) are left quiet (the model's log floor)."""
    r = 2.0 ** (-semitones / 12.0)
    fc = mel_centres()
    src = fc * r
    mc = librosa.hz_to_mel(fc)
    ms = librosa.hz_to_mel(src)
    out = np.full_like(M, LOG_FLOOR)
    ok = (src >= fc[0]) & (src <= fc[-1])
    lo = np.clip(np.searchsorted(mc, ms[ok]) - 1, 0, len(mc) - 2)
    w = ((ms[ok] - mc[lo]) / (mc[lo + 1] - mc[lo]))[:, None]
    out[ok] = (1 - w) * M[lo] + w * M[lo + 1]
    # bands below the lowest centre when shifting up get the lowest band's value scaled to nothing: leave quiet
    return out.astype(np.float32)


def shift_lin(S: np.ndarray, semitones: float, tonal_gain: bool = False) -> np.ndarray:
    """Move a linear-frequency magnitude spectrogram (bins x frames) by `semitones`, exactly in Hz.

    Bin f takes the input's magnitude at f * 2^(-semitones/12) (linear interpolation between bins); bins whose
    source is above Nyquist or below 0 Hz are left at the floor. A sinusoid's main lobe gets r times narrower
    when the axis is squeezed, so its summed magnitude in a mel band drops by r; tonal_gain multiplies by r to
    keep partials at their level (noise then comes out r times louder)."""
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


def vocode(M: np.ndarray, n: int, headroom_db: float | None = None) -> np.ndarray:
    """BigVGAN from a log-mel (128 x frames, frames = ceil(n / HOP)) to n samples on the input's timeline."""
    torch = require_torch()
    hd = HEADROOM_DB if headroom_db is None else headroom_db
    M = np.maximum(M - hd * np.log(10) / 20, LOG_FLOOR).astype(np.float32)
    model = _model()
    dev = device()
    T = M.shape[1]
    total = T * HOP
    out = np.zeros(total + 2 * HOP, np.float32)
    weight = np.zeros_like(out)
    starts = list(range(0, T, CHUNK_FRAMES)) or [0]
    for a in starts:
        b = min(T, a + CHUNK_FRAMES)
        lo, hi = max(0, a - CONTEXT_FRAMES), min(T, b + CONTEXT_FRAMES)
        m = torch.from_numpy(np.ascontiguousarray(M[:, lo:hi]))[None].to(dev)
        with torch.inference_mode():
            y = model(m)[0, 0].float().cpu().numpy()
        # keep [a, b) frames plus half a crossfade either side where there is a neighbour
        ka = a * HOP - (XFADE // 2 if a > 0 else 0)
        kb = b * HOP + (XFADE // 2 if b < T else 0)
        seg = y[ka - lo * HOP : kb - lo * HOP]
        w = np.ones(len(seg), np.float32)
        if a > 0:
            w[:XFADE] = np.linspace(0, 1, XFADE, dtype=np.float32)
        if b < T:
            w[-XFADE:] = np.linspace(1, 0, XFADE, dtype=np.float32)
        out[ka:kb] += seg * w
        weight[ka:kb] += w
    out = out[:total] / np.maximum(weight[:total], 1e-6)
    if DELAY > 0:
        out = np.concatenate([out[DELAY:], np.zeros(DELAY, np.float32)])
    elif DELAY < 0:
        out = np.concatenate([np.zeros(-DELAY, np.float32), out[:DELAY]])
    return (out[:n] * 10 ** (hd / 20)).astype(np.float32)


def resynth(x: np.ndarray, headroom_db: float | None = None) -> np.ndarray:
    """Identity: x through BigVGAN's mel and back (the ceiling for every BigVGAN method)."""
    return vocode(log_mel(x), len(x), headroom_db)
