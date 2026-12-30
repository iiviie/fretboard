"""
The reader: small networks of our own (reader-*.onnx, taught by teach_reader.py) that say at every moment which chord sounds: root and kind (none played
beyond root and fifth, minor, major, sus, diminished) or none at all; its seventh, its lowest note, and whether the chord changes there.

It is given everything there is: the spectra of the recording, of the same without voice and drums, and of the bass part; what the recognisers say (ears.py),
what the second opinion says (second.py), the bass's line, and where beats are. It learnt on songs whose played notes are known, so it knows a power chord
from a chord whose third is played softly, which the recognisers were never taught.
"""
import glob
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FPS = 22050 / 2048
KINDS, NONE = 6, 72   # as the networks count: bare 0, minor 1, major 2, sus4 3, dim 4, sus2 5; times twelve, plus the root. 72: no chord


def semitones(x, first, n):
    """[time, bins], three bins a semitone → [3, n, time]; `first`: the lowest note's middle bin."""
    y, a = np.zeros((len(x), 3 * n), np.float32), first - 1
    m, lo = min(3 * n, x.shape[1] - a), max(0, -a)
    y[:, lo:m] = x[:, a + lo:a + m]
    return y.reshape(len(x), n, 3).transpose(2, 1, 0)


def level(x):
    """Each spectrum against the song's own loud moments, on a log scale."""
    return np.log1p(30 * x / (np.percentile(x.max(1), 95) + 1e-9)) / 3.4


def fit(x, m):
    return x[:m] if len(x) >= m else np.pad(x, ((0, m - len(x)), *[(0, 0)] * (x.ndim - 1)))


def inputs(d):
    """
    What was heard (listen.hear) as the networks take it: spectra [9, 84 notes from E1, 2 T], what is known of each of the twelve notes [66, 12, T], what is known
    of a moment as a whole [14, T]. What a song lacks is nought there, and they were taught to do without.
    """
    g = lambda k: np.asarray(d[k], np.float32)
    n = len(d['btc_w_n'])
    spec, has = np.zeros((9, 84, 2 * n), np.float32), {}
    for i, (k, first, notes) in enumerate((('wide', 30, 84), ('wide_w', 30, 84), ('lows', 1, 49))):
        has[k] = k in d
        if has[k]:
            spec[3 * i:3 * i + 3, :notes] = semitones(level(fit(g(k), 2 * n)), first, notes)
    notes, whole = [], []
    for k in ('btc_h_n', 'two_h_n', 'btc_w_n', 'two_w_n'):
        x = g(k if k in d else k.replace('_h_', '_w_'))
        x = np.maximum(x - np.logaddexp.reduce(x, 1, keepdims=True), -12) / 4
        notes.append(x[:, :168].reshape(n, 12, 14).transpose(2, 1, 0))
        whole.append(x[:, 168:].T)
    x = fit(g('ear_c'), n).reshape(n, 5, 12)
    notes.append(np.maximum(x - x.max((1, 2), keepdims=True), -10).transpose(1, 2, 0) / 4)
    for k in ('chroma_h', 'chroma_w'):
        x = g(k if k in d else 'chroma_w')
        notes.append(fit(x / (np.linalg.norm(x, axis=1, keepdims=True) + 1e-6), n).T[None])
    x = g('bass' if 'bass' in d else 'bass_w')
    notes.append(np.clip(fit(x / (np.percentile(x.max(1), 95) + 1e-6), n), 0, 2).T[None])
    line = np.zeros((2, 12, n), np.float32)
    if 'line' in d:
        x = fit(g('line'), 2 * n)
        on = np.where(x[:, 0] > 0)[0]
        line[on % 2, x[on, 0].astype(int) % 12, on // 2] = np.clip(x[on, 1] / 0.4, 0, 1)
    notes.append(line)
    b = np.maximum(g('beat'), -12)
    at = np.clip((np.arange(n) / FPS * 50).astype(int)[:, None] + np.arange(-2, 3), 0, len(b) - 1)
    whole.append(b[at].max(1).T / 6)
    r = g('rms')
    r = r / (np.percentile(r, 90) + 1e-9)
    whole.append(np.clip(r[np.clip(4 * np.arange(n), 0, len(r) - 1)], 0, 2)[None])
    x = g('bassloud') if 'bassloud' in d else np.zeros(n, np.float32)
    whole.append(np.clip(fit(x / (np.percentile(x, 90) + 1e-9), n), 0, 2)[None])
    whole.append(np.repeat(np.array([['btc_h_n' in d], [has['lows']]], np.float32), n, 1))
    return spec, np.concatenate(notes), np.concatenate(whole)


def moved(x, k):
    """The same song `k` semitones higher, as far as the networks can tell."""
    spec, notes, whole = x
    spec = np.roll(spec, k, 1)
    if k:
        spec[:, :k if k > 0 else None][:, k if k < 0 else 0:] = 0
    return spec, np.roll(notes, k, 1), whole


SHIFTS = (0, -2, 3)  # the song is read as it is and moved by so many semitones, and the answers are joined


class Reader:
    def __init__(self, threads=2):
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads, o.inter_op_num_threads = threads, 1
        o.enable_mem_pattern = o.enable_cpu_mem_arena = False
        self.nets = [ort.InferenceSession(f, o, providers=['CPUExecutionProvider']) for f in sorted(glob.glob(f'{HERE}/reader-*.onnx'))]

    def __call__(self, d, shifts=SHIFTS):
        """
        → {'say': how likely each kind of chord on each root and none is [T, 73], log; 'seven': none, minor, major seventh over each root [T, 12, 3], log;
        'low': the lowest note [T, 12], log; 'turn': how likely a change is [T]; 'apart': how far the networks are from one another [T]}
        """
        x = inputs(d)
        n = x[1].shape[2]
        got = []
        for k in shifts:
            y = moved(x, k) if k else x
            y = [np.pad(v, [(0, 0)] * (v.ndim - 1) + [(0, -n % 64 * (2 if i == 0 else 1))])[None] for i, v in enumerate(y)]
            for net in self.nets:
                say, seven, low, turn = net.run(None, {'spec': y[0], 'notes': y[1], 'whole': y[2]})
                say, seven, low, turn = say[0, :, :n], seven[0, :, :, :n], low[0, :, :n], turn[0, :n]
                say = np.concatenate([np.roll(say[:NONE].reshape(KINDS, 12, n), -k, 1).reshape(NONE, n), say[NONE:]])
                norm = lambda v: v - np.logaddexp.reduce(v, 0, keepdims=True)
                got.append((norm(say), norm(np.roll(seven, -k, 1)), norm(np.roll(low, -k, 0)), 1 / (1 + np.exp(-turn))))
        say, seven, low, turn = (np.stack([g[i] for g in got]) for i in range(4))
        p = np.exp(say)
        mean = p.mean(0)
        apart = -(mean * np.log(mean + 1e-9)).sum(0) + (p * say).sum(1).mean(0)
        return {'say': say.mean(0).T, 'seven': seven.mean(0).transpose(2, 1, 0), 'low': low.mean(0).T, 'turn': turn.mean(0), 'apart': np.maximum(apart, 0)}
