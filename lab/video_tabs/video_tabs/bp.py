"""basic-pitch (Apache-2.0, 230 KB ONNX): onset / note / contour posteriors for a recording."""
import numpy as np, librosa, onnxruntime as ort
from .notes import DATA

SR, HOP, WIN = 22050, 256, 43844
FPS = SR / HOP
_s = None


def posteriors(y, sr):
    """y: mono. Returns dict(note [T,88], onset [T,88], contour [T,264]); row 0 = MIDI 21."""
    global _s
    if _s is None:
        o = ort.SessionOptions(); o.intra_op_num_threads = 3
        _s = ort.InferenceSession(str(DATA / "nmp.onnx"), o, providers=["CPUExecutionProvider"])
    if sr != SR: y = librosa.resample(y, orig_sr=sr, target_sr=SR)
    n = len(y); ov = 30 * HOP; step = WIN - ov
    x = np.concatenate([np.zeros(ov // 2, "float32"), y.astype("float32")])
    out = [[], [], []]
    names = [o.name for o in _s.get_outputs()]
    for i in range(0, len(x), step):
        w = x[i:i + WIN]; w = np.pad(w, (0, WIN - len(w)))
        for k, r in enumerate(_s.run(names, {_s.get_inputs()[0].name: w[None, :, None]})): out[k].append(r[0, 15:-15])
    T = int(n / HOP)
    res = {}
    arr = [np.concatenate(o)[:T] for o in out]
    con = next(a for a in arr if a.shape[1] == 264)
    n88 = [a for a in arr if a.shape[1] == 88]
    # output order is note, onset (the note map is the denser of the two)
    n88.sort(key=lambda a: -a.mean())
    return dict(note=n88[0], onset=n88[1], contour=con, fps=T / (n / SR))
