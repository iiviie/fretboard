"""
Where two chords are told for the same moment, which one do the bass and the notes go with? Neither listener's ears are used, nothing here has
learnt anything.

    python referee.py BASS HARMONIC KEPT.npz ONE.json OTHER.json [--every]     tracks: [[from, to, chord], ...] as they sound

The bass part's pitch comes from pYIN, the twelve notes' strength from a constant-Q look at the part without drums and voice, tuned to the
recording. For a stretch where the two part:
    bass    whose root (or slash bass) the bass plays more of the time, by a quarter of it or more
    notes   whose triad is louder, the mean of its three notes, by a tenth or more; for one root with two thirds, the louder third by a quarter or more
Both must agree, or one be silent; else "can't tell".
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import chords as C  # noqa: E402

FPS = 11025 / 512


def hear(bass, harmonic, kept):
    if os.path.exists(kept):
        d = np.load(kept)
        return d['b'], d['x'], float(d['tune'])
    import librosa
    h, _ = librosa.load(harmonic, sr=22050)
    tune = float(librosa.estimate_tuning(y=h, sr=22050, bins_per_octave=36, resolution=.01)) / 3
    q = np.abs(librosa.cqt(h, sr=22050, hop_length=1024, fmin=librosa.note_to_hz('E2') * 2 ** (tune / 12), n_bins=48, bins_per_octave=12, tuning=0.0))
    x = np.zeros((q.shape[1], 12))
    for i in range(48):
        x[:, (4 + i) % 12] += q[i]
    y, _ = librosa.load(bass, sr=11025)
    f, voiced, p = librosa.pyin(y, sr=11025, fmin=30, fmax=300, hop_length=512, frame_length=2048)
    loud = librosa.feature.rms(y=y, hop_length=512, frame_length=2048)[0][:len(f)]
    ok = voiced & (loud > .08 * np.percentile(loud, 95))
    b = np.where(ok, np.round(69 + 12 * np.log2(np.where(ok, f, 440) / 440) - tune), -1)
    np.savez_compressed(kept, b=b, x=x, tune=tune)
    return b, x, tune


def say(b, x, t0, t1, one, two):
    """(who, why): 1, 2 or 0. Chords as (root, intervals, bass)."""
    i, j = int(t0 * FPS), max(int(t0 * FPS) + 1, int(np.ceil(t1 * FPS)))
    p = b[i:j]
    p = p[p >= 0] % 12
    v = np.median(x[i:j], 0) if j <= len(x) + 1 and len(x[i:j]) else np.zeros(12)
    v = v / (v.sum() + 1e-9)
    low = lambda c: float(np.isin(p, [c[0], c[2]]).mean()) if len(p) >= 4 else 0.0
    bass = notes = 0
    if one[0] != two[0]:
        d = low(one) - low(two)
        bass = 1 if d >= .25 else 2 if d <= -.25 else 0
        fit = lambda c: float(np.mean([v[(c[0] + k) % 12] for k in (0, 3 if C.third(c[1]) == 'm' else 4 if C.third(c[1]) == 'M' else 7, 6 if 6 in c[1] and 7 not in c[1] else 7)]))
        a, o = fit(one), fit(two)
        notes = 1 if a >= 1.1 * o else 2 if o >= 1.1 * a else 0
    else:
        k = lambda c: v[(c[0] + (3 if C.third(c[1]) == 'm' else 4)) % 12]
        if C.third(one[1]) and C.third(two[1]) and C.third(one[1]) != C.third(two[1]):
            notes = 1 if k(one) >= 1.25 * k(two) else 2 if k(two) >= 1.25 * k(one) else 0
    who = bass or notes if not (bass and notes) or bass == notes else 0
    return who, bass, notes, v, p


def parted(one, two, same):
    """Stretches of 0.3 s and more where the two tell different chords: [(from, to, chord, chord)]."""
    edge = sorted({t for a, b, _ in one + two for t in (a, b)})
    out = []
    at = lambda T, t: next((c for a, b, c in T if a <= t < b), None)
    for a, b in zip(edge, edge[1:]):
        m = (a + b) / 2
        p, q = at(one, m), at(two, m)
        if b - a < 1e-3 or p is None or q is None or same(p, q):
            continue
        if out and out[-1][1] == a and out[-1][2:] == (p, q):
            out[-1] = (out[-1][0], b, p, q)
        else:
            out.append((a, b, p, q))
    return [o for o in out if o[1] - o[0] >= .3]


NOTE = C.NAMES


def word(c):
    return NOTE[c[0]] + ('m' if C.third(c[1]) == 'm' else '' if C.third(c[1]) == 'M' else 'sus/5') + ('' if c[2] == c[0] else '/' + NOTE[c[2]])


def judge(b, x, one, two, same, show=False):
    """Seconds: where they part, and of it how much goes with one, with the other, and with neither."""
    total = [0.0, 0.0, 0.0]
    for t0, t1, p, q in parted(one, two, same):
        who, bass, notes, v, low = say(b, x, t0, t1, p, q)
        total[who] += t1 - t0
        if show:
            top = ' '.join(f'{NOTE[i]}{100 * v[i]:.0f}' for i in np.argsort(-v)[:5])
            n = np.bincount(low.astype(int), minlength=12)
            print(f"{t0:6.1f}-{t1:6.1f}  {word(p):8s} {word(q):8s} {('?', 'one', 'other')[who]:6s} bass {' '.join(f'{NOTE[i]}{100 * n[i] / max(1, n.sum()):.0f}' for i in np.argsort(-n)[:3] if n[i]):18s} notes {top}")
    return {'one': total[1], 'other': total[2], 'neither': total[0]}
