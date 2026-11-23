"""BigVGAN v2 (44.1 kHz, 128 mel bands, 512x upsampling), NVIDIA, MIT licence.

  model card  https://huggingface.co/nvidia/bigvgan_v2_44khz_128band_512x
  code        https://github.com/NVIDIA/BigVGAN. The same files ship in the model repo, so the code and the weights
              are both fetched from that one Hugging Face repo at a pinned revision into the retune cache; nothing
              is vendored here.

Trained on speech, environmental sound and instruments. Mel: 2048-point STFT, hop 512, fmin 0, fmax Nyquist.
"""

from __future__ import annotations

import functools
import importlib
import json
import sys

from . import device, require_torch, snapshot
from .vocoder import MelVocoder

REPO = "nvidia/bigvgan_v2_44khz_128band_512x"
REVISION = "95a9d1dcb12906c03edd938d77b9333d6ded7dfb"
CODE = ["bigvgan.py", "activations.py", "env.py", "utils.py", "meldataset.py", "alias_free_activation/torch/*.py", "LICENSE"]
WEIGHTS = ["config.json", "bigvgan_generator.pt"]


class BigVGAN(MelVocoder):
    name = "bigvgan"
    sr, n_fft, hop, n_mels = 44100, 2048, 512, 128
    # `python -m retune_lab.neural.check` measures the lag phase-blind (envelope above 1 kHz) on synthetic plucks:
    # +5 to +15 samples over six seeds, median 6.6 (0.15 ms). The framing implies no structural delay; what is
    # left is the vocoder placing attacks a hair late within a frame.
    delay = 7
    chunk_frames = 1024  # about 11.9 s per pass
    context_frames = 48

    def _load(self):
        torch = require_torch()
        folder = snapshot(REPO, REVISION, CODE + WEIGHTS)
        # BigVGAN's code imports its siblings as top-level modules (activations, utils, env, ...). Import it from
        # the snapshot folder, then take those generic names back out of sys.modules so they shadow nothing.
        generic = {"bigvgan", "activations", "utils", "env", "meldataset", "alias_free_activation"}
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
        with open(f"{folder}/config.json") as f:
            h = mod.AttrDict(json.load(f))
        assert (h.sampling_rate, h.n_fft, h.hop_size, h.num_mels, h.fmin) == (self.sr, self.n_fft, self.hop, self.n_mels, 0)
        model = mod.BigVGAN(h, use_cuda_kernel=False)
        state = torch.load(f"{folder}/bigvgan_generator.pt", map_location="cpu", weights_only=False)
        model.load_state_dict(state["generator"])
        model.remove_weight_norm()
        return model.eval().to(device())

    def _run(self, mel):
        return self.model(mel)[0, 0]


@functools.cache
def get() -> BigVGAN:
    return BigVGAN()
