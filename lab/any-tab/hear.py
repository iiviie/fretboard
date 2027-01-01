"""
What each listener hears in the recordings of mixes.py: its maps, kept, so that score.py can read notes off them again and again.

    python hear.py MIX SPLIT OUT

MIX: mixes.py's folder. SPLIT/NAME/guitar.flac: the guitar that the site's separator took out of NAME's mixture (htdemucs-rs, mega5 --fast, as in the
songs' container). OUT/{clean,split}/NAME.npz: onset and note [frames, 88] of each listener from MIDI 21, tab's string map, and seconds of processor used.

The listeners are not in this repository. ANYTAB_KIT: the folder with the clear kit's Python package `clearkit` (private); ANYTAB_TAB, ANYTAB_SMALL: its
networks; ANYTAB_BASIC: basic-pitch's ONNX file (Apache-2.0).
"""
import os
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

sys.path.insert(0, os.environ['ANYTAB_KIT'])
from clearkit import ear, small, tabnet  # noqa: E402

torch.set_num_threads(2)  # as the separator in the container
FPS = tabnet.FPS  # 86.13: all three have the same clock


def wide(x, low):
    """[frames, pitches from `low`] as [frames, 88 from MIDI 21]"""
    return np.pad(x, ((0, 0), (low - 21, 88 - x.shape[1] - low + 21)))


class Small:
    def __init__(self, f):
        m = torch.load(f, map_location='cpu', weights_only=True)
        state = m.get('net', m)
        self.net = small.Ear()
        self.net.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in state.items()})
        self.net.eval()

    @torch.no_grad()
    def __call__(self, y, sr):
        x = ear.stack(ear.spectra(ear.level(ear.resample(y, sr, ear.SR))))
        T, W, E = x.shape[1], 1024, 64
        out = np.zeros((6, T, ear.NOTES), 'float32')
        for a in range(0, max(1, T - 2 * E), W - 2 * E):
            part = x[:, a:a + W]
            n = part.shape[1]
            said = self.net(torch.from_numpy(np.pad(part, ((0, 0), (0, W - n), (0, 0)), constant_values=-2.5)[None]))
            skip = E if a else 0
            for k, o in enumerate(said):
                if k != 3:  # (the contour has another size)
                    out[k, a + skip:a + n] = o.sigmoid()[0, skip:n].numpy()
        return dict(onset=wide(np.maximum(out[1], out[2]), ear.LOW), note=wide(out[0], ear.LOW))


class Basic:
    WIN, HOP = 43844, 256

    def __init__(self, f):
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads = 2
        self.s = ort.InferenceSession(f, o, providers=['CPUExecutionProvider'])

    def __call__(self, y, sr):
        y = ear.resample(y, sr, 22050)
        ov = 30 * self.HOP
        step = self.WIN - ov
        x = np.concatenate([np.zeros(ov // 2, 'float32'), y / (np.abs(y).max() + 1e-9)])
        names = [o.name[-1] for o in self.s.get_outputs()]
        got = [dict(zip(names, self.s.run(None, {self.s.get_inputs()[0].name: np.pad(x[i:i + self.WIN], (0, max(0, i + self.WIN - len(x))))[None, :, None]})))
               for i in range(0, len(x), step)]
        per = got[0]['1'].shape[1] - 30
        at = (np.arange(len(got))[:, None] * step + (np.arange(per) + 15) * self.HOP - ov // 2).ravel()  # a window gives 142 frames but moves on by 141.27
        idx = np.clip(np.searchsorted(at, np.arange(len(y) // self.HOP + 1) * self.HOP - self.HOP / 2), 0, len(at) - 1)
        return {k: np.concatenate([g[n][0, 15:-15] for g in got])[idx] for k, n in (('note', '1'), ('onset', '2'))}


def main(mix, split, out):
    tab = tabnet.load(os.environ['ANYTAB_TAB'])
    ears = dict(tab=lambda y, sr: tabnet.posteriors(tab, y, sr), small=Small(os.environ['ANYTAB_SMALL']), basic=Basic(os.environ['ANYTAB_BASIC']))
    for d in sorted(mix.iterdir()):
        for kind, f in (('clean', d / 'guitar.wav'), ('split', split / d.name / 'guitar.flac')):
            to = out / kind / f'{d.name}.npz'
            if to.exists() or not f.exists():
                continue
            to.parent.mkdir(parents=True, exist_ok=True)
            y, sr = sf.read(f, dtype='float32', always_2d=True)
            y = y.mean(1)
            keep = {'seconds': len(y) / sr, 'loud': np.sqrt(np.convolve(y ** 2, np.ones(4410) / 4410, 'same')[::441]).astype('float16')}
            for n, hear in ears.items():
                c = time.process_time()
                for k, v in hear(y, sr).items():
                    keep[f'{n}_{k}'] = v.astype('float16')
                keep[f'{n}_cpu'] = time.process_time() - c
            np.savez_compressed(to, **keep)
            print(kind, d.name, {n: round(keep[f'{n}_cpu'] / keep['seconds'], 2) for n in ears}, flush=True)


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:4]))
