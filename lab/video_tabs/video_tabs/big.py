"""The big ear: Kong's high-resolution transcription network (24 M parameters), guitar weights by Riley et al. (MIT), rebuilt here so
that it can be trained on. 16 kHz in, 100 frames a second out: onset, note (frame), for MIDI 21-108."""
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from functools import lru_cache
from .ear import resample
SR, HOP, FPS = 16000, 160, 100


class Block(nn.Module):
    def __init__(s, a, b):
        super().__init__(); s.conv1 = nn.Conv2d(a, b, 3, padding=1, bias=False); s.conv2 = nn.Conv2d(b, b, 3, padding=1, bias=False); s.bn1 = nn.BatchNorm2d(b); s.bn2 = nn.BatchNorm2d(b)
    def forward(s, x): return F.avg_pool2d(F.relu_(s.bn2(s.conv2(F.relu_(s.bn1(s.conv1(x)))))), (1, 2))


STEP = """
#include <metal_stdlib>
using namespace metal;
// w: for every direction [H, H] times three numbers (forget, keep, new), so that neighbouring threads read neighbouring numbers. x: what the input adds [directions, M, T, 3 H]
kernel void gru(device float* o [[buffer(0)]], device const float* x [[buffer(1)]], device const packed_float3* w [[buffer(2)]], device const float* b [[buffer(3)]], constant int& T [[buffer(4)]],
                uint g [[threadgroup_position_in_grid]], uint i [[thread_index_in_threadgroup]]) {
  threadgroup float h[2][H][M]; for (int n = 0; n < M; n++) h[0][i][n] = 0;
  threadgroup_barrier(mem_flags::mem_threadgroup);
  w += g * H * H + i; b += g * 3 * H + i; float3 B = float3(b[0], b[H], b[2 * H]);
  for (int s = 0; s < T; s++) {
    int t = g & 1 ? T - 1 - s : s; threadgroup float (*p)[M] = h[s & 1]; threadgroup float (*q)[M] = h[1 - (s & 1)]; float3 a[M]; for (int n = 0; n < M; n++) a[n] = B;
    for (int k = 0; k < H; k++) { float3 v = w[k * H]; for (int n = 0; n < M; n++) a[n] += v * p[k][n]; }
    for (int n = 0; n < M; n++) {
      device const float* X = x + ((g * M + n) * T + t) * 3 * H + i; float r = 1 / (1 + exp(-X[0] - a[n].x)), z = 1 / (1 + exp(-X[H] - a[n].y)), u = (1 - z) * tanh(X[2 * H] + r * a[n].z) + z * p[i][n];
      q[i][n] = u; o[((g * M + n) * T + t) * H + i] = u; }
    threadgroup_barrier(mem_flags::mem_threadgroup);
  }
}"""


@lru_cache
def step(H, M): return torch.mps.compile_shader(f"constant int H = {H}, M = {M};" + STEP).gru


def grus(G, X):
    """[g(x)[0] for g, x in zip(G, X)] for two-way GRUs of one size. PyTorch sends a Mac's GPU every step of every direction on its own, two thousand a layer and window: two thirds of all hearing.
    Here one kernel walks through the time by itself, all of them and all windows side by side. The same to 1e-5, as PyTorch's own two ways are to each other"""
    if X[0].device.type != "mps" or torch.is_grad_enabled(): return [g(x)[0] for g, x in zip(G, X)]
    N, T, _ = X[0].shape; H = G[0].hidden_size; x = torch.empty(2 * len(G), N, T, 3 * H, device=X[0].device); o = torch.empty(2 * len(G), N, T, H, device=x.device)
    for l in range(G[0].num_layers):
        q = lambda k: [getattr(g, f"{k}_l{l}{d}") for g in G for d in ("", "_reverse")]; w = torch.stack(q("weight_hh")).view(-1, 3, H, H).permute(0, 3, 2, 1).contiguous()
        for i, (a, b) in enumerate(zip(q("weight_ih"), q("bias_ih"))): x[i] = F.linear(X[i // 2], a, b)
        step(H, N)(o, x, w, torch.stack(q("bias_hh")), T, threads=len(w) * H, group_size=H); X = [torch.cat([o[i], o[i + 1]], -1) for i in range(0, len(o), 2)]
    return X


class Tower(nn.Module):
    def __init__(s, n=88):
        super().__init__(); s.conv_block1, s.conv_block2, s.conv_block3, s.conv_block4 = Block(1, 48), Block(48, 64), Block(64, 96), Block(96, 128)
        s.fc5 = nn.Linear(1792, 768, bias=False); s.bn5 = nn.BatchNorm1d(768); s.gru = nn.GRU(768, 256, 2, batch_first=True, bidirectional=True); s.fc = nn.Linear(512, n)
    def look(s, x):
        """what the convolutions see: [N, T, 768]"""
        for i, b in enumerate((s.conv_block1, s.conv_block2, s.conv_block3, s.conv_block4)): x = F.dropout(b(x), .2, s.training)
        with torch.autocast(x.device.type, enabled=False):  # half precision is for the convolutions only
            x = x.float().transpose(1, 2).flatten(2); return F.dropout(F.relu(s.bn5(s.fc5(x).transpose(1, 2)).transpose(1, 2)), .5, s.training)
    def say(s, x): return torch.sigmoid(s.fc(F.dropout(x, .5, s.training)))


def once(look, x, half, reach=8, edge=15):
    """look(x) for overlapping windows. Away from its ends a window sees what its neighbour saw: eight convolutions reach 8 frames, and the sound mirrored at the ends 7 more, together `edge`.
    So every window looks only at its last part and at its first few frames; the pieces are as long as each other, for every new size costs a quarter of a second to prepare"""
    T = x.shape[2]; own = T - edge - half; n = T - own + reach; a = look(x[:1, :, :n]); P = [look(x[i:i + 1, :, -n:])[:, reach:] for i in range(len(x))]; E = look(x[1:, :, :edge + reach]) if len(x) > 1 else None
    return torch.cat([torch.cat([a[:, :own], P[0]], 1)] + [torch.cat([E[i - 1:i, :edge], P[i - 1][:, edge + half - own:half], P[i]], 1) for i in range(1, len(x))])


class Mel(nn.Module):
    def __init__(s, melW): super().__init__(); s.register_buffer("melW", melW)


class Big(nn.Module):
    def __init__(s, melW=None):
        super().__init__(); s.logmel_extractor = Mel(torch.zeros(1025, 229) if melW is None else melW); s.register_buffer("win", torch.hann_window(2048), persistent=False); s.bn0 = nn.BatchNorm2d(229)
        s.frame_model, s.reg_onset_model, s.reg_offset_model, s.velocity_model = Tower(), Tower(), Tower(), Tower()
        s.reg_onset_gru = nn.GRU(176, 256, 1, batch_first=True, bidirectional=True); s.reg_onset_fc = nn.Linear(512, 88); s.frame_gru = nn.GRU(264, 256, 1, batch_first=True, bidirectional=True); s.frame_fc = nn.Linear(512, 88)
    def mel(s, y):
        S = torch.stft(F.pad(y[:, None], (1024, 1024), mode="reflect")[:, 0], 2048, HOP, window=s.win, center=False, return_complex=True).abs() ** 2; return 10 * torch.log10(torch.clamp(S.transpose(1, 2) @ s.logmel_extractor.melW, min=1e-10))
    def towers(s): return s.frame_model, s.reg_onset_model, s.reg_offset_model, s.velocity_model
    def forward(s, y=None, mel=None): return together([s], y, mel)[0]


def together(nets, y=None, mel=None, half=None):
    """[(onset, note)] of several big ears for the same windows [N, .]: their GRUs run side by side. half: the windows are one stretch of sound, each starting that many frames after the one before;
    what they share is looked at once"""
    X = []; t = nets[0].training
    for s in nets: x = s.mel(y) if mel is None else mel; x = s.bn0(x.transpose(1, 2)[..., None])[..., 0].transpose(1, 2)[:, None]; X += [w.look(x) if half is None else once(w.look, x, half) for w in s.towers()]
    with torch.autocast(x.device.type, enabled=False):
        Z = [w.say(z) for w, z in zip([w for s in nets for w in s.towers()], grus([w.gru for s in nets for w in s.towers()], X))]; Z = [Z[i:i + 4] for i in range(0, len(Z), 4)]                       # of each: note, onset, end, loudness
        A = grus([s.reg_onset_gru for s in nets], [torch.cat([on, ((on + 1e-6) ** .5) * v.detach()], 2) for _, on, _, v in Z]); A = [torch.sigmoid(s.reg_onset_fc(F.dropout(a, .3, t))) for s, a in zip(nets, A)]
        B = grus([s.frame_gru for s in nets], [torch.cat([f, a.detach(), off.detach()], 2) for a, (f, _, off, _) in zip(A, Z)]); return [(a, torch.sigmoid(s.frame_fc(F.dropout(b, .3, t)))) for s, a, b in zip(nets, A, B)]


def load(path, dev="cpu"):
    import numpy._core.multiarray as mu
    torch.serialization.add_safe_globals([(mu._reconstruct, "numpy.core.multiarray._reconstruct"), (mu.scalar, "numpy.core.multiarray.scalar"), (np.ndarray, "numpy.ndarray"), (np.dtype, "numpy.dtype"), *[type(np.dtype(t)) for t in ("float32", "float64", "int64", "int32", "uint32", "bool")]])
    m = torch.load(path, map_location="cpu", weights_only=True); m = m.get("model", m); m = m.get("note_model", m); net = Big(m["logmel_extractor.melW"]); r = net.load_state_dict({k: v for k, v in m.items() if not k.startswith("spectrogram")}, strict=False); assert not [k for k in r.missing_keys], r
    return net.eval().to(dev)


def free(d):
    """graphics memory goes back when a listener is done. Not after every batch: getting the gigabyte again costs a tenth of a second of the processor, and with batches of one size it does not grow"""
    if getattr(d, "type", d) == "mps": torch.mps.empty_cache()


@torch.no_grad()
def posteriors(net, y, sr, sec=10., batch=4):
    """dict(onset, note): [frames, 88] at 100 a second; of several networks (a list): their mean. More than four windows at once need a second gigabyte and win half a second a minute of sound"""
    nets = net if isinstance(net, list) else [net]; y = resample(y, sr, SR); y = y / (np.abs(y).max() + 1e-9); n = int(sec * SR); d = next(nets[0].parameters()).device; T = len(y) // HOP + 1; P, W = np.zeros((len(nets), 2, T, 88), "float32"), np.zeros((T, 1), "float32") + 1e-9
    w = np.minimum(np.arange(int(sec * FPS) + 1), np.arange(int(sec * FPS) + 1)[::-1])[:, None] / FPS + .02; w = np.minimum(w, 1)
    at = list(range(0, max(1, len(y) - n // 4), n // 2)); X = np.stack([np.pad(y[a:a + n], (0, n - len(y[a:a + n]))) for a in at])
    for b in range(0, len(at), batch):
        R = torch.stack([torch.stack(r) for r in together(nets, torch.from_numpy(X[b:b + batch]).to(d), half=n // 2 // HOP)]).float().cpu().numpy()
        for j, a in enumerate(at[b:b + batch]): i = a // HOP; k = min(T - i, R.shape[3]); P[:, :, i:i + k] += w[:k] * R[:, :, j, :k]; W[i:i + k] += w[:k]
    free(d); return dict(zip(("onset", "note"), np.mean(P / W, 0)))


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
