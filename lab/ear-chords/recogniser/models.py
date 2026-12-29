"""
The recognisers, made ready: fetched from their makers' own repositories at a fixed commit, checked by sha256,
and written as ONNX files, so that listening needs no PyTorch.

    uv run --no-project --python 3.11 --with-requirements requirements-models.txt python models.py FOLDER

FOLDER gets btc.onnx, two.onnx (ChordMini's two networks), lvc.onnx (the five ISMIR 2019 networks, averaged) and
beats_small0.onnx (Beat This!, the small one).
None of them is committed. Licences: see README.md here.
"""
import hashlib
import os
import sys
import urllib.request

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MINI = ('ptnghia-j/ChordMini', 'aa6e3a8d7b017f082fd2aaff9329d5c26af49c03')
LVC = ('music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition', '481f4ce703f8822b99f4037e9104ba1760e21ea3')
CODE = ['src/models/btc_model.py', 'src/models/chord_net.py', 'src/models/common/base_transformer.py', 'src/models/common/config.py', 'src/models/common/temporal_smoothing.py', 'src/models/common/transformer_modules.py']
WEIGHTS = {
    'checkpoints/btc_model_best.pth': 'e0a12ca6d881f81e01dfb459b4836ec7dac8d8f87b0170a412b5807256b3a1fc',
    'checkpoints/2e1d_model_best.pth': 'ecc3de5e7b5b4affdd8e903106e11c24440631e5f43cf22d2a5975b3f160229a',
}
FIVE = ['921b42d5d1cf9ce1c0c0e45a74d409b8066e0acec46058ef74e24ee0fb540761', 'bcb75859e0efa256696cf5da396b320093317b9b1d9560c304f46c25fe1f8b17', 'acddf85c3fff29954c4877021177d72e2cba9f729ce80c1010f054c477bf3f61',
        '65d81a3ab73435aaaade586981b4cabdf57b8953d76052703e6968c32ef8421c', '5ff6b0ec85640e17a09a9b3de68c93fdd45adc24488e8fa9be5715c28d561122']


def fetch(repo, path, into, sha=None):
    out = os.path.join(into, path)
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with urllib.request.urlopen(f'https://raw.githubusercontent.com/{repo[0]}/{repo[1]}/{urllib.request.quote(path)}') as r, open(out + '.part', 'wb') as f:
            f.write(r.read())
        os.replace(out + '.part', out)
    if sha and hashlib.sha256(open(out, 'rb').read()).hexdigest() != sha:
        sys.exit(f'{path}: not the file it was')
    return out


# ---------------------------------------------------------------- ChordMini

class Mini(nn.Module):
    """(windows, 108, 144) log-CQT → (windows, 108, 170) logits; the makers' mean and spread inside."""
    def __init__(self, net, mean, std):
        super().__init__()
        self.net, self.mean, self.std = net, float(mean), float(std)

    def forward(self, x):
        y = self.net((x - self.mean) / (self.std + 1e-8))
        return y[0] if isinstance(y, tuple) else y


def mini(folder):
    # The second network's heads aren't written in its file. The makers' own loader takes the largest number that divides (8, 8, 4);
    # 2, 4, 4, the defaults in that same loader, make it surest of itself on five recordings (entropy 1.04 against 1.06 to 1.15).
    d = f'{folder}/fetched/chordmini'
    for f in CODE:
        fetch(MINI, f, d)
    for p in ('src', 'src/models', 'src/models/common'):  # empty: the makers' own pull in their training code
        open(f'{d}/{p}/__init__.py', 'w').close()
    sys.path.insert(0, d)
    from src.models.btc_model import BTC_model
    from src.models.chord_net import ChordNet
    for name, file, make in (('btc', 'checkpoints/btc_model_best.pth', lambda: BTC_model({})), ('two', 'checkpoints/2e1d_model_best.pth', lambda: ChordNet(n_group=2, f_layer=3, f_head=2, t_layer=4, t_head=4, d_layer=3, d_head=4))):
        c = torch.load(fetch(MINI, file, d, WEIGHTS[file]), map_location='cpu', weights_only=True)
        net = make()
        net.load_state_dict(c['model_state_dict'])
        n = c['normalization']
        yield name, Mini(net, n['mean'], n['std']).eval(), torch.randn(2, 108, 144)


# ---------------------------------------------------------------- ISMIR 2019 (Jiang, Chen, Li, Xia), rewritten from its chordnet_ismir_naive.py

class Lvc(nn.Module):
    """(1, frames, 252) CQT → triad 74, bass 13, 7th 4, 9th 4, 11th 3, 13th 3, each a softmax."""
    PARTS = (73, 13, 4, 4, 3, 3)

    def __init__(self):
        super().__init__()
        a = self.audio_feature_block = nn.Module()
        c = [1, 16, 32, 64, 80]
        for i, letters in ((1, 'abc'), (2, 'abc'), (3, 'ab'), (4, 'ab')):
            for l in letters:
                setattr(a, f'conv{i}{l}', nn.Conv2d(c[i - 1] if l == 'a' else c[i], c[i], (3, 3), padding=(1, 0) if i == 4 else (1, 1)))
        self.condition_linear = nn.Linear(240 + 12 + 6 + 12, 128)  # in the files, used by nothing
        self.lstm1 = nn.LSTM(240, 96, num_layers=1, bidirectional=True, batch_first=True)
        self.final_fc1 = nn.Linear(192, sum(self.PARTS))

    def forward(self, x):
        a, y = self.audio_feature_block, x[:, None]
        for i, letters, pool in ((1, 'abc', 3), (2, 'abc', 3), (3, 'ab', 4), (4, 'ab', 0)):
            for l in letters:
                y = getattr(a, f'conv{i}{l}')(y)
                # instance norm, as torch does it: over time and frequency of the whole input
                m = y.mean((2, 3), keepdim=True)
                y = F.selu((y - m) / torch.sqrt(((y - m) ** 2).mean((2, 3), keepdim=True) + 1e-5))
            if pool:
                y = F.max_pool2d(y, (1, pool))
        y = y.transpose(1, 2).flatten(2)
        y = self.final_fc1(self.lstm1(y)[0])[0]
        return torch.cat([F.softmax(p, 1) for p in torch.split(y, self.PARTS, 1)], 1)


class Five(nn.Module):
    def __init__(self, nets):
        super().__init__()
        self.nets = nn.ModuleList(nets)

    def forward(self, x):
        return torch.stack([n(x) for n in self.nets]).mean(0)


def five(folder):
    nets = []
    for i, sha in enumerate(FIVE):
        c = torch.load(fetch(LVC, f'cache_data/joint_chord_net_ismir_naive_v1.0_reweight(0.0,10.0)_s{i}.best.sdict', f'{folder}/fetched/lvc', sha), map_location='cpu', weights_only=True)
        net = Lvc()
        net.load_state_dict(c['net'])
        nets.append(net.eval())
    yield 'lvc', Five(nets).eval(), torch.rand(1, 700, 252)
    yield 'lvc1', Five(nets[:1]).eval(), torch.rand(1, 700, 252)


# ---------------------------------------------------------------- Beat This! (Foscarin, Schlüter, Widmer, ISMIR 2024)

BEATS = {'small0': '6074be2c4d490c5f6101fcc374a1ec72ae93456e23bb6019783b849f5dc7d47b'}


class Beats(nn.Module):
    """(1, 1500, 128) mel spectrum → (1, 1500, 2) logits: a beat, a bar's first beat."""
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, x):
        y = self.net(x)
        return torch.stack([y['beat'], y['downbeat']], -1)


def beats(folder):
    import inspect
    from beat_this.model.beat_tracker import BeatThis
    for name, sha in BEATS.items():
        out = f'{folder}/fetched/beat_this/{name}.ckpt'
        if not os.path.exists(out):
            os.makedirs(os.path.dirname(out), exist_ok=True)
            urllib.request.urlretrieve(f'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/{name}.ckpt', out)
        if hashlib.sha256(open(out, 'rb').read()).hexdigest() != sha:
            sys.exit(f'{name}: not the file it was')
        c = torch.load(out, map_location='cpu', weights_only=True)
        net = BeatThis(**{k: v for k, v in c['hyper_parameters'].items() if k in set(inspect.signature(BeatThis).parameters)})
        net.load_state_dict({k.removeprefix('model.'): v for k, v in c['state_dict'].items()})
        yield f'beats_{name}', Beats(net.eval()).eval(), torch.rand(1, 1500, 128) * 4


def main(folder):
    import onnxruntime
    torch.backends.mha.set_fastpath_enabled(False)  # its fused attention has no ONNX name
    os.makedirs(folder, exist_ok=True)
    for made in (mini, five, beats):
        for name, net, x in made(folder):
            out = f'{folder}/{name}.onnx'
            fixed = name.startswith('beats')
            axis = {0: 'windows'} if x.shape[0] == 2 else {1: 'frames'}
            other = x * 0.9 if fixed else torch.cat([x, x * 0.9], 0 if x.shape[0] == 2 else 1)  # another length than it was traced with
            with torch.no_grad():
                torch.onnx.export(net, (x,), out, input_names=['x'], output_names=['y'], dynamic_axes=None if fixed else {'x': axis, 'y': {0: 'n'}}, opset_version=17, dynamo=False)
                y = net(other)
            z = onnxruntime.InferenceSession(out, providers=['CPUExecutionProvider']).run(None, {'x': other.numpy()})[0]
            print(name, f'{os.path.getsize(out) / 1e6:.1f} MB', 'sha256', hashlib.sha256(open(out, 'rb').read()).hexdigest()[:16], 'off by', float(np.abs(z - y.numpy()).max()))


if __name__ == '__main__':
    main(sys.argv[1])
