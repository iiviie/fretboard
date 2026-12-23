"""Are EGDB's labels whole where several strings are struck? On the clean direct sound, without any listener: a clear fundamental BELOW the lowest
labelled pitch that sounds cannot be an overtone of anything, so a string rang that nobody wrote down.   python exp_strum_labels.py"""
import numpy as np, egdb
from exp_strum_data import PIECES, TUNE
from exp_strum_shapes import strikes
hz = lambda m: 440 * 2 ** ((m - 69) / 12)


def level(y, sr, t, f, a=.03, n=.30):
    i = int((t + a) * sr); x = y[max(0, i):max(0, i) + int(n * sr)]
    if len(x) < sr * .15: return -140.
    x = x * np.hanning(len(x)); k = np.arange(len(x)) / sr; return max(20 * np.log10(abs((x * np.exp(-2j * np.pi * f * 2 ** (c / 1200) * k)).sum()) / len(x) * 4 + 1e-7) for c in (-30, -20, -10, 0, 10, 20, 30))


def missing(i, need=12., under=16.):
    """[(t, pitch)] unlabelled low notes: over both neighbours three semitones off by `need` dB, and at most `under` below the lowest labelled note"""
    y = egdb.sound(i, "DI"); y = y / (np.percentile(np.abs(y), 99.8) + 1e-9); q = egdb.label(i); o = []; n = 0
    for g in strikes(q):
        if len(g) < 3: continue
        t = float(np.median(g[:, 0])); low = int(min([m for a, z, s, m, v in q if a < t + .06 and z > t + .05], default=0)); n += 1; ref = level(y, 44100, t, hz(low))
        L = {m: level(y, 44100, t, hz(m)) for m in range(37, low + 3)}; c = [m for m in range(40, low - 2) if L[m] - max(L[m - 3], L[m + 3]) > need and L[m] > ref - under and L[m] >= max(L[m - 1], L[m + 1])]
        if c: o.append((round(t, 2), max(c, key=lambda m: L[m]), low))
    return n, o


if __name__ == "__main__":
    from collections import Counter
    for i in PIECES:
        n, o = missing(i)
        if n: print(i, "tune " if i in TUNE else "check", "%3d strikes of 3+, an unlabelled lower string rings in %3d (%.2f)"%(n, len(o), len(o) / n), dict(Counter(m for _, m, _ in o).most_common(4)))
