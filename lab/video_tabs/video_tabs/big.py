"""The big ear: Kong's high-resolution transcription network (24 M parameters), guitar weights by Riley et al. (MIT), rebuilt here so
that it can be trained on. 16 kHz in, 100 frames a second out: onset, note (frame), for MIDI 21-108."""
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
SR, HOP, FPS = 16000, 160, 100


class Block(nn.Module):
    def __init__(s, a, b):
        super().__init__(); s.conv1 = nn.Conv2d(a, b, 3, padding=1, bias=False); s.conv2 = nn.Conv2d(b, b, 3, padding=1, bias=False); s.bn1 = nn.BatchNorm2d(b); s.bn2 = nn.BatchNorm2d(b)
    def forward(s, x): return F.avg_pool2d(F.relu_(s.bn2(s.conv2(F.relu_(s.bn1(s.conv1(x)))))), (1, 2))


class Tower(nn.Module):
    def __init__(s, n=88):
        super().__init__(); s.conv_block1, s.conv_block2, s.conv_block3, s.conv_block4 = Block(1, 48), Block(48, 64), Block(64, 96), Block(96, 128)
        s.fc5 = nn.Linear(1792, 768, bias=False); s.bn5 = nn.BatchNorm1d(768); s.gru = nn.GRU(768, 256, 2, batch_first=True, bidirectional=True); s.fc = nn.Linear(512, n)
    def forward(s, x):
        for i, b in enumerate((s.conv_block1, s.conv_block2, s.conv_block3, s.conv_block4)): x = F.dropout(b(x), .2, s.training)
        with torch.autocast(x.device.type, enabled=False):  # half precision is for the convolutions only
            x = x.float().transpose(1, 2).flatten(2); x = F.relu(s.bn5(s.fc5(x).transpose(1, 2)).transpose(1, 2)); x, _ = s.gru(F.dropout(x, .5, s.training)); return torch.sigmoid(s.fc(F.dropout(x, .5, s.training)))


class Mel(nn.Module):
    def __init__(s, melW): super().__init__(); s.register_buffer("melW", melW)


class Big(nn.Module):
    def __init__(s, melW=None):
        super().__init__(); s.logmel_extractor = Mel(torch.zeros(1025, 229) if melW is None else melW); s.register_buffer("win", torch.hann_window(2048), persistent=False); s.bn0 = nn.BatchNorm2d(229)
        s.frame_model, s.reg_onset_model, s.reg_offset_model, s.velocity_model = Tower(), Tower(), Tower(), Tower()
        s.reg_onset_gru = nn.GRU(176, 256, 1, batch_first=True, bidirectional=True); s.reg_onset_fc = nn.Linear(512, 88); s.frame_gru = nn.GRU(264, 256, 1, batch_first=True, bidirectional=True); s.frame_fc = nn.Linear(512, 88)
    def mel(s, y):
        S = torch.stft(F.pad(y[:, None], (1024, 1024), mode="reflect")[:, 0], 2048, HOP, window=s.win, center=False, return_complex=True).abs() ** 2; return 10 * torch.log10(torch.clamp(S.transpose(1, 2) @ s.logmel_extractor.melW, min=1e-10))
    def forward(s, y=None, mel=None):
        x = s.mel(y) if mel is None else mel; x = s.bn0(x.transpose(1, 2)[..., None])[..., 0].transpose(1, 2)[:, None]
        f, on, off, v = s.frame_model(x), s.reg_onset_model(x), s.reg_offset_model(x), s.velocity_model(x)
        with torch.autocast(x.device.type, enabled=False):
            z, _ = s.reg_onset_gru(torch.cat([on, ((on + 1e-6) ** .5) * v.detach()], 2)); on = torch.sigmoid(s.reg_onset_fc(F.dropout(z, .3, s.training)))
            z, _ = s.frame_gru(torch.cat([f, on.detach(), off.detach()], 2)); return on, torch.sigmoid(s.frame_fc(F.dropout(z, .3, s.training)))


def load(path, dev="cpu"):
    import numpy._core.multiarray as mu
    torch.serialization.add_safe_globals([(mu._reconstruct, "numpy.core.multiarray._reconstruct"), (mu.scalar, "numpy.core.multiarray.scalar"), (np.ndarray, "numpy.ndarray"), (np.dtype, "numpy.dtype"), *[type(np.dtype(t)) for t in ("float32", "float64", "int64", "int32", "uint32", "bool")]])
    m = torch.load(path, map_location="cpu", weights_only=True); m = m.get("model", m); m = m.get("note_model", m); net = Big(m["logmel_extractor.melW"]); r = net.load_state_dict({k: v for k, v in m.items() if not k.startswith("spectrogram")}, strict=False); assert not [k for k in r.missing_keys], r
    return net.eval().to(dev)


def free(d):
    """graphics memory goes back after every batch: kept, it grew past 5 GB on recordings of 40 s and more"""
    if getattr(d, "type", d) == "mps": torch.mps.empty_cache()


@torch.no_grad()
def posteriors(net, y, sr, sec=10., batch=2):
    """dict(onset, note): [frames, 88] at 100 a second"""
    import librosa
    y = librosa.resample(np.asarray(y, "float32"), orig_sr=sr, target_sr=SR) if sr != SR else np.asarray(y, "float32"); y = y / (np.abs(y).max() + 1e-9); n = int(sec * SR); d = next(net.parameters()).device; T = len(y) // HOP + 1; A, N, W = np.zeros((T, 88), "float32"), np.zeros((T, 88), "float32"), np.zeros((T, 1), "float32") + 1e-9
    w = np.minimum(np.arange(int(sec * FPS) + 1), np.arange(int(sec * FPS) + 1)[::-1])[:, None] / FPS + .02; w = np.minimum(w, 1)
    at = list(range(0, max(1, len(y) - n // 4), n // 2)); X = np.stack([np.pad(y[a:a + n], (0, n - len(y[a:a + n]))) for a in at])
    for b in range(0, len(at), batch):
        on, f = (z.float().cpu().numpy() for z in net(torch.from_numpy(X[b:b + batch]).to(d)))
        free(d)
        for a, o, g in zip(at[b:b + batch], on, f): i = a // HOP; k = min(T - i, len(o)); A[i:i + k] += w[:k] * o[:k]; N[i:i + k] += w[:k] * g[:k]; W[i:i + k] += w[:k]
    return dict(onset=A / W, note=N / W)


def decode(p, on=.3, fr=.1, gap=.05):
    """regressed onsets peak in time: take local maxima, refine between frames as the paper does"""
    O, N = p["onset"], p["note"]; o = []
    for m in range(88):
        x = O[:, m]; c = [t for t in np.flatnonzero(x >= on) if 1 < t < len(x) - 2 and x[t] >= x[t - 1] and x[t] > x[t + 1] and x[t] >= x[max(0, t - 4):t + 5].max()]
        for i, t in enumerate(c):
            a, b, d = x[t - 1], x[t], x[t + 1]; u = (d - a) / (b - min(a, d) + 1e-9) / 2; e = t + 1; z = c[i + 1] if i + 1 < len(c) else len(x)
            while e < z and N[e, m] > fr: e += 1
            o.append(dict(t=(t + u) / FPS, off=max(e, t + 4) / FPS, midi=m + 21, conf=float(b)))
    return sorted(o, key=lambda n: n["t"])
