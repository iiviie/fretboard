"""DisCoder (ETH DISCO, 2025; MIT): a 44.1 kHz mel vocoder built for music.

  paper       https://arxiv.org/abs/2502.12759 ("High-Fidelity Music Vocoder using Neural Audio Codecs")
  model card  https://huggingface.co/disco-eth/discoder (trained on Jamendo music and LibriTTS)
  code        https://github.com/ETH-DISCO/discoder

A mel encoder predicts the latent of the Descript Audio Codec (DAC, 44 kHz) and DAC's decoder, fine-tuned with
it, turns that latent into audio. Mel: 1024-point STFT, hop 256, 128 bands, fmin 0, fmax Nyquist; trained on
audio at -24 LUFS. The encoder halves the frame rate, so the frame count must be even.

The encoder's code is fetched from GitHub at a pinned commit (it is torch-only once its `dac` import is
stubbed). DAC's decoder is a small convolution stack that is rebuilt below (layer names as in
descript-audio-codec, MIT) rather than installing `descript-audio-codec`, whose audiotools dependency pulls in a
large tree; its weight-normalised convolutions are folded into plain ones at load (w = g v / |v|).
"""

from __future__ import annotations

import functools
import importlib
import json
import math
import sys
import types

from . import device, github_source, require_torch, snapshot
from .vocoder import MelVocoder

REPO = "disco-eth/discoder"
REVISION = "6505384d8fd5f18338f171dd81dc10c9a0d34fe9"
CODE_SHA = "8aee1ee82008d4ac48cce6df7a85c65f7d157581"


def _dac_decoder(torch, latent: int, channels: int, rates: list[int]):
    nn = torch.nn

    class Snake1d(nn.Module):
        def __init__(self, c):
            super().__init__()
            self.alpha = nn.Parameter(torch.ones(1, c, 1))

        def forward(self, x):
            return x + (self.alpha + 1e-9).reciprocal() * torch.sin(self.alpha * x).pow(2)

    class ResidualUnit(nn.Module):
        def __init__(self, dim, dilation):
            super().__init__()
            self.block = nn.Sequential(Snake1d(dim), nn.Conv1d(dim, dim, 7, dilation=dilation, padding=3 * dilation),
                                       Snake1d(dim), nn.Conv1d(dim, dim, 1))

        def forward(self, x):
            return x + self.block(x)

    class DecoderBlock(nn.Module):
        def __init__(self, i, o, stride):
            super().__init__()
            self.block = nn.Sequential(Snake1d(i), nn.ConvTranspose1d(i, o, 2 * stride, stride, padding=math.ceil(stride / 2)),
                                       ResidualUnit(o, 1), ResidualUnit(o, 3), ResidualUnit(o, 9))

        def forward(self, x):
            return self.block(x)

    class Decoder(nn.Module):
        def __init__(self):
            super().__init__()
            layers = [nn.Conv1d(latent, channels, 7, padding=3)]
            for i, s in enumerate(rates):
                layers.append(DecoderBlock(channels // 2**i, channels // 2 ** (i + 1), s))
            o = channels // 2 ** len(rates)
            layers += [Snake1d(o), nn.Conv1d(o, 1, 7, padding=3), nn.Tanh()]
            self.model = nn.Sequential(*layers)

        def forward(self, x):
            return self.model(x)

    return Decoder()


def _fold_weight_norm(sd: dict) -> dict:
    """{..weight_g, ..weight_v} (torch.nn.utils.weight_norm, dim 0) -> {..weight}; other keys unchanged."""
    out = {}
    for k, v in sd.items():
        if k.endswith("weight_g"):
            base = k[: -len("weight_g")]
            vv = sd[base + "weight_v"]
            norm = vv.flatten(1).norm(dim=1).reshape(-1, *([1] * (vv.dim() - 1)))
            out[base + "weight"] = v * vv / norm
        elif not k.endswith("weight_v"):
            out[k] = v
    return out


class DisCoder(MelVocoder):
    name = "discoder"
    sr, n_fft, hop, n_mels = 44100, 1024, 256, 128
    frame_multiple = 2
    delay = 0  # output lag in samples, measured by `python -m retune_lab.neural.check`
    chunk_frames = 2048  # about 11.9 s per pass
    context_frames = 96
    target_lufs = -24.0

    def _load(self):
        torch = require_torch()
        folder = snapshot(REPO, REVISION, ["config.json", "model.pt", "LICENSE"])
        with open(f"{folder}/config.json") as f:
            cfg = json.load(f)
        mel = cfg["mel"]
        assert (cfg["sample_rate"], mel["n_fft"], mel["hop_length"], mel["n_mels"], mel["f_min"]) == (self.sr, self.n_fft, self.hop, self.n_mels, 0)
        src = github_source("ETH-DISCO", "discoder", CODE_SHA)
        # discoder.models imports `dac` only for a type hint and for from_pretrained; give it a stub.
        stub = types.ModuleType("dac")
        stub.model = types.ModuleType("dac.model")
        stub.model.dac = types.ModuleType("dac.model.dac")
        stub.model.dac.Decoder = object
        saved = {m: sys.modules.get(m) for m in ("dac", "dac.model", "dac.model.dac")}
        sys.modules.update({"dac": stub, "dac.model": stub.model, "dac.model.dac": stub.model.dac})
        sys.path.insert(0, src)
        try:
            models = importlib.import_module("discoder.models")
        finally:
            sys.path.remove(src)
            for m, v in saved.items():
                if v is None:
                    sys.modules.pop(m, None)
                else:
                    sys.modules[m] = v
        m = cfg["model"]
        enc = models.DisCoderEncoder(
            in_channels=mel["n_mels"], initial_out_channels=m["initial_out_channels"], predict_type=m["predict_type"],
            activation=m["activation"], n_resblocks=m["n_resblocks"], resblock_type=m["resblock_type"],
            intermediate_dim=m["intermediate_dim"], n_codebooks=m["n_codebooks"], codebook_size=m["codebook_size"],
            codebook_dim=m["codebook_dim"], resblock_kernel_sizes=m["resblock_kernel_sizes"], resblock_dilations=m["resblock_dilations"])
        state = torch.load(f"{folder}/model.pt", map_location="cpu", weights_only=False)["model_state_dict"]
        state = {k.removeprefix("module."): v for k, v in state.items()}
        enc.load_state_dict({k.removeprefix("encoder."): v for k, v in state.items() if k.startswith("encoder.")})
        dsd = _fold_weight_norm({k.removeprefix("decoder.dac_decoder."): v for k, v in state.items() if k.startswith("decoder.dac_decoder.")})
        latent, channels = dsd["model.0.weight"].shape[1], dsd["model.0.weight"].shape[0]
        n_blocks = len({k.split(".")[1] for k in dsd if k.startswith("model.") and ".block." in k})
        rates = [dsd[f"model.{i + 1}.block.1.weight"].shape[2] // 2 for i in range(n_blocks)]
        dec = _dac_decoder(torch, latent, channels, rates)
        dec.load_state_dict(dsd)
        net = torch.nn.ModuleDict({"encoder": enc, "decoder": dec})
        return net.eval().to(device())

    def _run(self, mel):
        # the released checkpoint fine-tuned DAC's decoder with the encoder's skip connection on (from_pretrained
        # sets frozen_decoder = False), so the decoder hears z plus the pooled first encoder layer
        z, skip = self.model["encoder"](mel)
        return self.model["decoder"](z + skip)[0, 0]


@functools.cache
def get() -> DisCoder:
    return DisCoder()
