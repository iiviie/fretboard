"""
Fast vocal-stem lyric alignment and cover reconciliation using htdemucs-rs `vocals.flac`.

Takes ONLY `[start, end]` intervals from LRCLIB (never lyric text) plus `vocals.flac`,
computes a 50 ms vocal RMS activity mask, and runs a 2D search over `(scale, offsetSec)`:
  - `scale = 1.0` + `offsetSec in [-10s, +10s]` catches extra/trimmed intros on YouTube/SoundCloud.
  - `scale in [0.86, 1.14]` + `offsetSec in [-12s, +12s]` reconciles covers / live cuts played
    at a different tempo (only preferred when F1 beats scale=1.0 by >= 0.06).

Outputs JSON on stdout:
    {
      "durationSec": 278.6,
      "vocalDuty": 0.44,
      "offsetSec": 0.0,
      "scale": 1.0,
      "overlap": 0.87,
      "precision": 0.81,
      "f1": 0.84,
      "lift": 0.43,
      "zeroOverlap": 0.87
    }
"""
import json
import shutil
import subprocess
import sys

import numpy as np

SR = 8000
DT = 0.05  # 50 ms frames


def load_vocal_mask(vocals_path):
    ffmpeg = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
    raw = subprocess.run(
        [ffmpeg, '-v', 'error', '-i', vocals_path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
        check=True,
        capture_output=True,
    ).stdout
    y = np.frombuffer(raw, dtype=np.float32)
    hop = int(round(SR * DT))
    n_f = len(y) // hop
    if n_f < 20:
        return None, 0.0
    frames = y[:n_f * hop].reshape(n_f, hop)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    p85 = float(np.percentile(rms, 85))
    thr = max(0.012, p85 * 0.22)
    mask = (rms > thr).astype(np.float32)
    return mask, float(n_f * DT)


def score_alignment(v_act, lines, scale, offset):
    n_f = len(v_act)
    lrc = np.zeros(n_f, dtype=np.float32)
    for ln in lines:
        t0 = ln['start'] * scale + offset
        t1 = ln['end'] * scale + offset
        if t1 <= 0.0 or t0 >= n_f * DT:
            continue
        a = max(0, int(round(t0 / DT)))
        b = min(n_f, max(a + 1, int(round(t1 / DT))))
        lrc[a:b] = 1.0
    lrc_sum = float(lrc.sum())
    if lrc_sum < 4.0:
        return 0.0, 0.0, 0.0
    v_sum = float(v_act.sum()) + 1e-9
    inter = float(np.dot(lrc, v_act))
    overlap = inter / lrc_sum        # share of LRCLIB sung time that has real vocals
    precision = inter / v_sum        # share of real vocals covered by LRCLIB
    f1 = (2.0 * overlap * precision) / (overlap + precision + 1e-9)
    return overlap, precision, f1


def main():
    req = json.load(sys.stdin)
    vocals = req['vocals']
    lines = req.get('lines') or []
    if not lines:
        print(json.dumps({'error': 'no lines'}))
        return

    v_act, dur = load_vocal_mask(vocals)
    if v_act is None:
        print(json.dumps({'error': 'short vocal stem'}))
        return

    duty = float(v_act.mean())
    z_ov, z_pr, z_f1 = score_alignment(v_act, lines, 1.0, 0.0)

    # Stage 1: pure intro-offset sweep at scale=1.0 (-10s..+10s, 0.1s step)
    best_fixed = (z_f1, z_ov, z_pr, 1.0, 0.0)
    for step in range(-100, 101):
        off = step * 0.1
        ov, pr, f1 = score_alignment(v_act, lines, 1.0, off)
        # Mild preference for small offsets to prevent jitter on already-aligned studio audio
        adj = f1 - 0.0008 * abs(off)
        best_adj = best_fixed[0] - 0.0008 * abs(best_fixed[4])
        if adj > best_adj:
            best_fixed = (f1, ov, pr, 1.0, off)

    # Keep offset=0 unless the shift genuinely improves F1 by >= 0.025
    if best_fixed[0] < z_f1 + 0.025:
        best_fixed = (z_f1, z_ov, z_pr, 1.0, 0.0)

    # Stage 2: cover tempo + offset sweep (0.86x..1.14x)
    best = best_fixed
    if duty >= 0.06:
        best_cover = best_fixed
        for s_int in range(86, 115, 2):
            if s_int == 100:
                continue
            sc = s_int / 100.0
            for step in range(-60, 61):
                off = step * 0.2
                ov, pr, f1 = score_alignment(v_act, lines, sc, off)
                if f1 > best_cover[0]:
                    best_cover = (f1, ov, pr, sc, off)
        # Local refinement around best cover scale/offset
        if best_cover[3] != 1.0 and best_cover[0] >= best_fixed[0] + 0.05:
            c_sc, c_off = best_cover[3], best_cover[4]
            for d_sc in (-0.01, -0.005, 0.0, 0.005, 0.01):
                for d_off in (-0.2, -0.1, 0.0, 0.1, 0.2):
                    ov, pr, f1 = score_alignment(v_act, lines, c_sc + d_sc, c_off + d_off)
                    if f1 > best_cover[0]:
                        best_cover = (f1, ov, pr, c_sc + d_sc, c_off + d_off)
        # Adopt cover scale ONLY when it meaningfully outperforms scale=1.0 (+0.06 F1)
        if best_cover[0] >= best_fixed[0] + 0.06:
            best = best_cover

    f1, ov, pr, sc, off = best
    print(json.dumps({
        'durationSec': round(dur, 2),
        'vocalDuty': round(duty, 3),
        'offsetSec': round(off, 2),
        'scale': round(sc, 3),
        'overlap': round(ov, 3),
        'precision': round(pr, 3),
        'f1': round(f1, 3),
        'lift': round(ov - duty, 3),
        'zeroOverlap': round(z_ov, 3),
    }))


if __name__ == '__main__':
    main()
