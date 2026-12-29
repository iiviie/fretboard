"""
What the recognisers hear: sound in, how likely each chord is, eleven times a second, out.

Two makers' networks (models.py): ChordMini's `btc` and `two` say one of 170 chords; the ISMIR 2019 one, `lvc`, says the
triad, the bass and the added notes each on its own. Every network hears the song in several keys at once (the
spectrum moved by whole semitones, its answer moved back) and the answers are averaged.
"""
import os
import subprocess
import warnings

import numpy as np

warnings.filterwarnings('ignore')
import librosa  # noqa: E402

SR = 22050
HOP = 2048               # of the answers: 93 ms
FPS = SR / HOP
C1 = 32.70319566257483
LEVEL = -2.228           # the mean of ChordMini's spectra in training
QUALS = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7', 'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4']  # of the 170, in turn for each root; then X, N


def load(path):
    """Mono at 22050, both sides averaged. (ffmpeg's own mono is louder by the root of two, which these networks can tell.)"""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ar', str(SR), '-'], check=True, capture_output=True).stdout
    n = int(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', path], check=True, capture_output=True, text=True).stdout.strip().strip(',') or 1)
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, n).mean(1).copy()


def tuning_of(y):
    """How far the recording is from A = 440, in semitones, −0.5 to 0.5."""
    S = np.abs(librosa.stft(y, n_fft=4096, hop_length=2048))
    p, m = [], []
    for i in range(0, S.shape[1], 200):  # a piece at a time: the whole at once takes ten times the room
        a, b = librosa.piptrack(S=S[:, i:i + 200], sr=SR, n_fft=4096, hop_length=2048, fmin=80, fmax=1600)
        p.append(a[b > 0]), m.append(b[b > 0])
    p, m = np.concatenate(p), np.concatenate(m)
    keep = m > np.median(m) if len(m) else m > 0
    p, m = p[keep], m[keep]
    if not len(p):
        return 0.0
    # The mean angle, not a histogram's peak: it moves smoothly.
    a = 2 * np.pi * (12 * np.log2(p / 440.0))
    w = np.sqrt(m)
    return float(np.angle((w * np.exp(1j * a)).sum()) / (2 * np.pi))


class Ears:
    def __init__(self, folder, threads=2, without=()):
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads, o.inter_op_num_threads = threads, 1
        o.enable_mem_pattern = False  # as fast, and lighter by a fifth
        self.net = {n: ort.InferenceSession(f'{folder}/{n}.onnx', o, providers=['CPUExecutionProvider']) for n in ('btc', 'two', 'lvc', 'beats_small0') if n not in without and (n != 'lvc' or os.path.exists(f'{folder}/lvc.onnx'))}

    def spectrum(self, y, tune, low=3):
        """log |CQT|, 24 bins an octave from `low` semitones under C1; frames first."""
        c = librosa.cqt(y, sr=SR, n_bins=144 + 4 * low, bins_per_octave=24, hop_length=HOP, fmin=C1 * 2 ** ((tune - low) / 12), tuning=0.0)
        return np.log(np.abs(c) + 1e-6).T.astype(np.float32)

    def mini(self, spec, name, shifts=(0,), low=3, stride=54):
        """(frames, 170) mean log-likelihoods over the keys; windows of 108 frames, half over each other."""
        T = len(spec)
        starts = list(range(0, max(1, T - 108 + stride), stride))
        out = np.zeros((T, 170), np.float32)
        for s in shifts:
            x = spec[:, 2 * (low - s):][:, :144]  # everything sounds s semitones higher
            w = np.stack([np.pad(x[a:a + 108], ((0, 108 - len(x[a:a + 108])), (0, 0)), constant_values=np.log(1e-6)) for a in starts])
            y = np.concatenate([self.net[name].run(None, {'x': w[i:i + 4]}, light() if i + 4 >= len(w) else None)[0] for i in range(0, len(w), 4)])
            y = y - np.logaddexp.reduce(y, axis=2, keepdims=True)
            got, times = np.zeros((T, 170), np.float32), np.zeros((T, 1), np.float32)
            # A window knows its middle best.
            hat = np.minimum(np.arange(1, 109), np.arange(108, 0, -1)).astype(np.float32)[:, None]
            for a, p in zip(starts, y):
                n = min(108, T - a)
                got[a:a + n] += hat[:n] * p[:n]
                times[a:a + n] += hat[:n]
            got /= times
            out += np.concatenate([np.roll(got[:, :168].reshape(T, 12, 14), -s, 1).reshape(T, 168), got[:, 168:]], 1)
        return out / len(shifts)

    def wide(self, y, tune):
        c = librosa.hybrid_cqt(y, sr=SR, bins_per_octave=36, n_bins=288, hop_length=512, fmin=librosa.note_to_hz('F#0') * 2 ** (tune / 12), tuning=0.0)
        return np.abs(c).T.astype(np.float32)

    def lvc(self, spec, shifts=(0,), name='lvc', most=1200):
        """(frames at HOP, 73 + 13 + 4 + 4 + 3 + 3): triad (none; major, minor, sus4, sus2, dim, aug of C…B), bass (none; C…B), 7th, 9th, 11th, 13th."""
        T = len(spec)
        out = np.zeros((T, 100), np.float32)
        for s in shifts:
            x = spec[:, 3 * (6 - s):][:, :252]
            n = max(1, round(T / most))
            edge = np.linspace(0, T, n + 1).astype(int)
            got = np.concatenate([self.net[name].run(None, {'x': x[None, max(0, a - 60):b + 60]})[0][a - max(0, a - 60):][:b - a] for a, b in zip(edge[:-1], edge[1:])])
            got = np.log(got + 1e-7)
            got[:, 1:73] = np.roll(got[:, 1:73].reshape(T, 6, 12), -s, 2).reshape(T, 72)
            got[:, 74:86] = np.roll(got[:, 74:86], -s, 1)
            out += got
        out /= len(shifts)
        m = (T + 3) // 4  # four of its frames to one of ours, about the same middle
        pad = np.pad(out, ((2, 6), (0, 0)), mode='edge')
        return np.stack([pad[i:i + 4 * m:4][:m] for i in range(4)]).mean(0)


def chroma_of(wide):
    """(frames at HOP, 12): the twelve notes in a 36-bin spectrum from F#0, each only from its middle bin and the two beside it."""
    x = np.log1p(20 * wide / (np.percentile(wide, 99) + 1e-9))[:, :252]
    x = np.maximum(x - np.stack([np.convolve(r, np.ones(25) / 25, 'same') for r in x]), 0)  # what stands out of its surroundings
    x = np.pad(x, ((0, 0), (1, 0)))[:, :252].reshape(len(x), 7, 12, 3)  # a note's bins: one under, itself, one over
    c = np.roll((x * np.array([0.5, 1, 0.5])).sum(3).sum(1), 6, 1)      # the first is F#
    m = (len(c) + 3) // 4
    pad = np.pad(c, ((2, 6), (0, 0)), mode='edge')
    return np.stack([pad[i:i + 4 * m:4][:m] for i in range(4)]).mean(0).astype(np.float32)


def bass_of(y, tune):
    """(frames at HOP, 12) how strongly each note is the bass's fundamental, C to B, and how loud the bass is."""
    low = C1 * 2 ** ((tune - 5) / 12)  # G0; 60 notes up
    c = np.abs(librosa.cqt(y, sr=SR, n_bins=60, bins_per_octave=12, hop_length=HOP, fmin=low, tuning=0.0)).T
    x = np.sqrt(c)
    s = np.zeros((len(x), 36))
    for up, w in ((0, 1.0), (12, 0.8), (19, 0.6), (24, 0.5)):  # a string's note and what rings above it
        part = x[:, up:up + 36]
        s[:, :part.shape[1]] += w * part
    s -= 0.5 * np.pad(x, ((0, 0), (12, 0)))[:, :36]             # an octave too high: something sounds under it
    s = np.maximum(s, 0)
    note = np.zeros((len(x), 12))
    for i in range(36):
        note[:, (i + 7) % 12] = np.maximum(note[:, (i + 7) % 12], s[:, i])
    return note.astype(np.float32), c.sum(1).astype(np.float32)


def folded(wide, by=2):
    """The 36-bin spectrum at half HOP (46 ms): what the notes' loudness is read from (notes.py)."""
    m = (len(wide) + by - 1) // by
    pad = np.pad(wide, ((0, by), (0, 0)), mode='edge')
    return np.stack([pad[i:i + by * m:by][:m] for i in range(by)]).mean(0)


def lows(y, tune):
    """The bass part's notes on their own, 36 bins an octave from a third of a semitone under E1, at half HOP: what second.py reads beside the rest."""
    x = np.abs(librosa.cqt(y, sr=SR, bins_per_octave=36, n_bins=150, hop_length=HOP // 4, fmin=librosa.midi_to_hz(28 - 1 / 3) * 2 ** (tune / 12), tuning=0.0)).T
    return folded(x)


def light():
    """For a network's last run: it gives its working room back."""
    import onnxruntime as ort
    r = ort.RunOptions()
    r.add_run_config_entry('memory.enable_memory_arena_shrinkage', 'cpu:0')
    return r


def bassline(y, tune, low=26, high=62, stay=1.2):
    """
    (frames of 46 ms, 2): the note the bass part plays at each moment (its MIDI number, 0 where it rests) and how plainly it is heard, 0 to 1.
    Every pitch's own overtones are added up in a short look (0.19 s, a constant-Q look at a low E is five times as long), then one path through them.
    """
    x = librosa.resample(y, orig_sr=SR, target_sr=SR // 4)
    n = len(y) // (HOP // 2) + 1
    x = np.pad(x, (512, 1024))
    hat, hop = np.hanning(1025)[:-1].astype(np.float32), HOP // 8
    n = min(n, (len(x) - 1024) // hop + 1)
    s, loud = np.zeros((n, 2700), np.float32), np.zeros(n)
    for i in range(0, n, 256):  # a piece at a time: the whole at once takes ten times the room
        a = np.abs(np.fft.rfft(np.stack([x[k * hop:k * hop + 1024] for k in range(i, min(n, i + 256))]) * hat, 8192))
        s[i:i + len(a)], loud[i:i + len(a)] = a[:, :2700], np.sqrt((a ** 2).sum(1))
    s = np.sqrt(s / (np.percentile(loud, 95) + 1e-9))
    notes = np.arange(low, high + 1)
    fine = np.array([-0.2, 0.0, 0.2])
    f0 = 440 * 2 ** ((notes[:, None] + fine + tune - 69) / 12)
    at = lambda k: np.clip(np.round(f0 * k * 8192 / (SR // 4)).astype(int), 0, s.shape[1] - 1)
    own = sum(w * s[:, at(k)] for k, w in ((1, 1.0), (2, 0.9), (3, 0.8), (4, 0.6), (5, 0.5), (6, 0.4)))
    under = sum(w * s[:, at(k)] for k, w in ((1.5, 0.5), (2.5, 0.5), (0.5, 0.3)))  # what sounds between its overtones is another note's
    e = (own - under).max(2)
    total = s[:, :int(1200 * 8192 / (SR // 4))].max(1, keepdims=True) * 4.2 + 1e-6
    e = np.maximum(e, 0) / total
    rest = loud < 0.06 * np.percentile(loud, 95)
    E = np.concatenate([np.full((len(e), 1), 0.35), e], 1)
    E[rest] = 0
    E[rest, 0] = 1.0
    E = 6 * E
    best, back = E[0].copy(), np.zeros(E.shape, int)
    for i in range(1, len(E)):
        top = int(best.argmax())
        back[i] = np.where(best >= best[top] - stay, np.arange(E.shape[1]), top)
        best = np.maximum(best, best[top] - stay) + E[i]
    k = int(best.argmax())
    way = np.zeros(len(E), int)
    for i in range(len(E) - 1, -1, -1):
        way[i] = k
        k = back[i, k] if i else k
    note = np.where(way > 0, low + way - 1, 0)
    return np.stack([note, np.clip(e[np.arange(len(e)), np.maximum(way - 1, 0)] * (way > 0), 0, 1)], 1).astype(np.float32)


def logmel(y):
    """The spectrum Beat This! was trained on: 50 frames a second, 128 mel bands."""
    s = np.abs(librosa.stft(y, n_fft=1024, hop_length=441, pad_mode='reflect')) / 32.0
    m = librosa.filters.mel(sr=SR, n_fft=1024, n_mels=128, fmin=30, fmax=11000, htk=False, norm=None)
    return np.log1p(1000 * (m @ s)).T.astype(np.float32)


def beat_logits(net, y, chunk=1500, border=6):
    """(frames at 50 a second, 2): how likely a beat, and a bar's first beat, is at each moment."""
    s = logmel(y)
    T = len(s)
    out = np.full((T, 2), -1000.0, np.float32)
    step = chunk - 2 * border
    starts = list(range(-border, T - border, step))
    if T > step:
        starts[-1] = T - (chunk - border)
    for a in reversed(starts):  # where two overlap the earlier one counts, as its makers do it
        x = np.zeros((1, chunk, 128), np.float32)
        lo, hi = max(a, 0), min(a + chunk, T)
        x[0, lo - a:hi - a] = s[lo:hi]
        p = net.run(None, {'x': x}, light())[0][0]
        lo, hi = max(a + border, 0), min(a + chunk - border, T)
        out[lo:hi] = p[lo - a:hi - a]
    return out


def peaks(logit, near=3):
    """Moments (s) where a logit is above 0 and the highest within 70 ms."""
    pad = np.pad(logit, near, constant_values=-1000)
    top = np.max(np.stack([pad[i:i + len(logit)] for i in range(2 * near + 1)]), 0)
    at = np.where((logit == top) & (logit > 0))[0]
    out = []
    for i in at:
        if not out or i - out[-1] > 1:
            out.append(int(i))
    return np.array(out) / 50.0
