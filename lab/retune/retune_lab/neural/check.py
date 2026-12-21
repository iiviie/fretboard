"""Sanity checks for the BigVGAN plumbing (GPU box): output delay and identity-resynthesis ceiling.

    uv run --group neural python -m retune_lab.neural.check [--vocoder bigvgan|discoder] [--items A/idmt_AR_riff/k2 ...]

1. Delay: resynthesise a few corpus inputs and find the lag that maximises the cross-correlation of output and
   input, phase-blind (envelopes above 1 kHz), after the vocoder's `delay` compensation. Should be ~0.
2. Ceiling: metrics of resynth(gt) against gt (what a perfect shift would score after the vocoder) and of
   resynth(x) against x, next to the identity (no vocoder) baseline of 0.
3. Chunking: a long input vocoded in chunks matches one-pass vocoding.
"""

from __future__ import annotations

import argparse
import importlib
import json
import time

import numpy as np

from .. import metrics as M
from .. import paths
from ..audio import SR, apply_chain, load_mono
from . import device


def envelope(x: np.ndarray) -> np.ndarray:
    """Energy envelope above 1 kHz, smoothed over 0.5 ms: phase-blind, so a vocoder that regenerates phase
    still lines up with its input (a waveform cross-correlation would not)."""
    h = apply_chain(x, [("highpass", 1000, 0.707), ("highpass", 1000, 0.707)]).astype(np.float64) ** 2
    k = np.hanning(45)
    return np.convolve(h, k / k.sum(), mode="same")


def lag(y: np.ndarray, x: np.ndarray, search: int = 2048) -> float:
    """Lag of y behind x in samples (positive = y late), from the envelopes' cross-correlation peak."""
    a, b = envelope(y), envelope(x)
    n = min(len(a), len(b))
    a, b = a[:n] - a[:n].mean(), b[:n] - b[:n].mean()
    nfft = 1 << int(np.ceil(np.log2(2 * n)))
    c = np.fft.irfft(np.fft.rfft(a, nfft) * np.conj(np.fft.rfft(b, nfft)), nfft)
    lags = np.r_[np.arange(0, search + 1), np.arange(-search, 0)]
    v = c[lags % nfft]
    i = int(np.argmax(v))
    off = 0.0
    if 0 < i < len(v) - 1 and lags[i - 1] + 1 == lags[i] == lags[i + 1] - 1:
        den = v[i - 1] - 2 * v[i] + v[i + 1]
        off = 0.5 * (v[i - 1] - v[i + 1]) / den if den else 0.0
    return float(lags[i] + off)


def plucks(seconds: float = 6.0, seed: int = 0) -> np.ndarray:
    """Sharp broadband attacks (decaying noise bursts and harmonic plucks) at random times: an unambiguous
    timing reference."""
    rng = np.random.default_rng(seed)
    x = np.zeros(int(seconds * SR))
    for t in np.sort(rng.uniform(0.2, seconds - 0.5, 14)):
        s = int(t * SR)
        n = int(0.3 * SR)
        tt = np.arange(n) / SR
        f0 = rng.uniform(70, 400)
        tone = sum(np.sin(2 * np.pi * f0 * h * tt) / h for h in range(1, 30) if f0 * h < 15000)
        burst = rng.standard_normal(n) * np.exp(-tt * 300)
        x[s : s + n] += (0.3 * tone + burst) * np.exp(-tt * 8)
    return (0.5 * x / np.abs(x).max()).astype(np.float32)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--vocoder", choices=["bigvgan", "discoder"], default="bigvgan")
    ap.add_argument("--items", nargs="*", default=["A/idmt_AR_riff/k2", "A/idmt_ibanez_chords/k4", "B/model_chugs/k2", "D/lap_idmt_LP_power/k2"])
    ap.add_argument("--headroom", action="store_true", help="also compare vocoder headroom of 0, 6 and 12 dB")
    a = ap.parse_args()
    man = json.loads((paths.corpus_dir() / "manifest.json").read_text())
    items = {i["id"]: i for i in man["items"]}
    cd = paths.corpus_dir()
    voc = importlib.import_module(f"{__package__}.{a.vocoder}").get()

    t0 = time.time()
    voc.model
    print(f"{voc.name} loaded on {device()} in {time.time() - t0:.1f} s (delay compensation = {voc.delay} samples)")

    lags = []
    for seed in range(6):
        p = plucks(seed=seed)
        lags.append(lag(voc.resynth(p), p))
    print(json.dumps({"item": "synthetic plucks, 6 seeds", "lag_after_comp": [round(v, 1) for v in lags], "median": round(float(np.median(lags)), 1)}))

    if a.headroom:
        lp = load_mono(cd / items["D/lap_idmt_LP_power/k2"]["input"])
        for hd in (0.0, 6.0, 12.0):
            r = voc.resynth(lp, hd)
            print(json.dumps({"headroom_db": hd, "peak_in": round(float(np.abs(lp).max()), 3), "peak_out": round(float(np.abs(r).max()), 3),
                              "mrstft": round(M.mrstft_db(r, lp), 2), "lufs": round(M.lufs(r) - M.lufs(lp), 2)}))

    for iid in a.items:
        it = items[iid]
        x = load_mono(cd / it["input"])
        g = load_mono(cd / it["gt"]) if it["gt"] else None
        t0 = time.time()
        rx = voc.resynth(x)
        dt = time.time() - t0
        row = {"item": iid, "lag_after_comp": round(lag(rx, x), 1), "rtf": round(dt / (len(x) / SR), 4),
               "peak_in": round(float(np.abs(x).max()), 3), "peak_out": round(float(np.abs(rx).max()), 3)}
        row["x_mrstft"] = round(M.mrstft_db(rx, x), 2)
        row["x_logmel"] = round(M.logmel_db(rx, x), 2)
        row["x_visqol"] = round(M.visqol(rx, x), 3)
        row["x_lufs"] = round(M.lufs(rx) - M.lufs(x), 2)
        if g is not None:
            rg = voc.resynth(g)
            row["gt_mrstft"] = round(M.mrstft_db(rg, g), 2)
            row["gt_visqol"] = round(M.visqol(rg, g), 3)
        print(json.dumps(row))

    # chunked vs one pass on a 30 s input
    x = load_mono(cd / items[a.items[0]]["input"])
    x = np.tile(x, int(np.ceil(30 * SR / len(x))))[: 30 * SR]
    Mx = voc.log_mel(x)
    one = voc.chunk_frames
    voc.chunk_frames = 10**9
    y1 = voc.vocode(Mx, len(x))
    voc.chunk_frames = one
    t0 = time.time()
    y2 = voc.vocode(Mx, len(x))
    dt = time.time() - t0
    d = y1 - y2
    print(json.dumps({"chunked_vs_onepass_db": round(float(10 * np.log10(np.sum(d**2) / np.sum(y1**2) + 1e-20)), 1),
                      "rtf_30s": round(dt / 30, 4)}))


if __name__ == "__main__":
    main()
