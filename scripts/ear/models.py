"""
The recognisers, made ready: fetched from their makers' own repositories at a fixed commit, checked by sha256,
and written as ONNX files, so that listening needs no PyTorch.

    uv run --no-project --python 3.11 --with-requirements scripts/ear/requirements-models.txt python scripts/ear/models.py FOLDER

FOLDER gets btc.onnx, two.onnx (ChordMini's two networks), beats_small0.onnx (Beat This!, the small one) and notes.onnx (basic-pitch, as its
makers publish it): 33 MB. --notes: only the last, which needs no PyTorch.
None of them is committed. Licences: licences/README.md.
"""
import hashlib
import os
import sys
import urllib.request

NOTES_ONLY = __name__ == '__main__' and '--notes' in sys.argv
if not NOTES_ONLY:
    import numpy as np
    import torch
    import torch.nn as nn
else:
    class nn:
        Module = object

MINI = ('ptnghia-j/ChordMini', 'aa6e3a8d7b017f082fd2aaff9329d5c26af49c03')
CODE = {
    'src/models/btc_model.py': '734d5618966f394b541ff5907d8fbfb12eb58159f0049700ac1094d1d1cc2d78',
    'src/models/chord_net.py': '7c05a97c523c542154a6a39de461180f39e3623accf2f2e71c325a8a30ff8d59',
    'src/models/common/base_transformer.py': '10f1c15db0e9572c9d47e2746a0b2f99dfee663be69c73683f3ce8ea881402ad',
    'src/models/common/config.py': 'd14dfb6330f1c1a0cc159bd6c0ed5b2de4b77f04137d08088e0d25b793b3db4e',
    'src/models/common/temporal_smoothing.py': '9706db254b809109ff88de2561dc1a6c1c01bacdaa5a9c013f5848029b8c253f',
    'src/models/common/transformer_modules.py': '1aa87e18e4463a2f3b8b0e0ffcac49f68dea54c8e64304a1e690605d01a66ada',
}
WEIGHTS = {
    'checkpoints/btc_model_best.pth': 'e0a12ca6d881f81e01dfb459b4836ec7dac8d8f87b0170a412b5807256b3a1fc',
    'checkpoints/2e1d_model_best.pth': 'ecc3de5e7b5b4affdd8e903106e11c24440631e5f43cf22d2a5975b3f160229a',
}

PITCH = ('spotify/basic-pitch', 'fa5997af0a8210982619003269994a1be25eddf3')
NOTES = ('basic_pitch/saved_models/icassp_2022/nmp.onnx', '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec')

LIKE = 1e-3  # how far an ONNX file's answer may be from its network's, on made-up numbers


def fetch(repo, path, into, sha):
    out = os.path.join(into, path)
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with urllib.request.urlopen(f'https://raw.githubusercontent.com/{repo[0]}/{repo[1]}/{urllib.request.quote(path)}') as r, open(out + '.part', 'wb') as f:
            f.write(r.read())
        os.replace(out + '.part', out)
    if hashlib.sha256(open(out, 'rb').read()).hexdigest() != sha:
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
    for f, sha in CODE.items():
        fetch(MINI, f, d, sha)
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


def notes(folder):
    """An ONNX file already: fetched, checked, and put where the others are"""
    import shutil
    shutil.copyfile(fetch(PITCH, NOTES[0], f'{folder}/fetched/basic_pitch', NOTES[1]), f'{folder}/notes.onnx')
    print('notes', f'{os.path.getsize(folder + "/notes.onnx") / 1e6:.1f} MB', 'sha256', NOTES[1][:16])


def main(folder):
    import onnxruntime
    torch.backends.mha.set_fastpath_enabled(False)  # its fused attention has no ONNX name
    os.makedirs(folder, exist_ok=True)
    notes(folder)
    for made in (mini, beats):
        for name, net, x in made(folder):
            out = f'{folder}/{name}.onnx'
            fixed = name.startswith('beats')
            axis = {0: 'windows'}
            other = x * 0.9 if fixed else torch.cat([x, x * 0.9])  # another length than it was traced with
            with torch.no_grad():
                torch.onnx.export(net, (x,), out, input_names=['x'], output_names=['y'], dynamic_axes=None if fixed else {'x': axis, 'y': {0: 'n'}}, opset_version=17, dynamo=False)
                y = net(other)
            z = onnxruntime.InferenceSession(out, providers=['CPUExecutionProvider']).run(None, {'x': other.numpy()})[0]
            off = float(np.abs(z - y.numpy()).max())
            if off > LIKE:
                sys.exit(f'{name}: what was written down answers otherwise than the network ({off})')
            print(name, f'{os.path.getsize(out) / 1e6:.1f} MB', 'sha256', hashlib.sha256(open(out, 'rb').read()).hexdigest()[:16], 'off by', off)


if __name__ == '__main__':
    (notes if NOTES_ONLY else main)(next(a for a in sys.argv[1:] if not a.startswith('--')))
