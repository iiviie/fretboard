"""basic-pitch (Apache-2.0, 230 KB ONNX): onset / note / contour posteriors for a recording."""
import numpy as np, onnxruntime as ort
from pathlib import Path
from .ear import resample

SR, HOP, WIN = 22050, 256, 43844
FPS = SR / HOP
_s = None


def posteriors(y, sr):
    """y: mono. Returns dict(note [T,88], onset [T,88], contour [T,264]); row 0 = MIDI 21."""
    global _s
    if _s is None:
        o = ort.SessionOptions(); o.intra_op_num_threads = 1                        # it runs beside the networks on the graphics chip: more threads only cost more
        _s = ort.InferenceSession(str(Path(__file__).parents[1] / "models/basic-pitch.onnx"), o, providers=["CPUExecutionProvider"])
    y = resample(y, sr, SR); n = len(y); ov = 30 * HOP; step = WIN - ov
    x = np.concatenate([np.zeros(ov // 2, "float32"), y])
    out = [[], [], []]
    names = [o.name for o in _s.get_outputs()]
    for i in range(0, len(x), step):
        w = x[i:i + WIN]; w = np.pad(w, (0, WIN - len(w)))
        for k, r in enumerate(_s.run(names, {_s.get_inputs()[0].name: w[None, :, None]})): out[k].append(r[0, 15:-15])
    # A window gives 142 frames but moves on by only 141.27 hops, so stitched frames drift (~8 ms per window, 150 ms by
    # the end of a 30 s clip). Put every frame back at its own time on an even grid.
    T = int(n / HOP); K = len(out[0]); per = out[0][0].shape[0]
    at = (np.arange(K)[:, None] * step + (np.arange(per) + 15) * HOP - ov // 2).ravel()
    idx = np.clip(np.searchsorted(at, np.arange(T) * HOP - HOP / 2), 0, len(at) - 1)
    arr = [np.concatenate(o)[idx] for o in out]
    # by name: 0 contour, 1 note, 2 onset. (Telling the last two apart by density swapped them on dense, sustained takes.)
    by = {n[-1]: a for n, a in zip(names, arr)}
    return dict(note=by["1"], onset=by["2"], contour=by["0"], fps=FPS)
