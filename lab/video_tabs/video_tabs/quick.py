"""The inner loops of the search for fret wires, compiled (numba). Each says bit for bit what the numpy and OpenCV lines it replaced said: exp and test
scripts were judged by those numbers, and a search that keeps the best of thousands turns on the last digit.
What makes them fast is less work, not other work: most columns can be ruled out by counting, before anything is sorted or averaged exactly."""
import numpy as np
from numba import njit
f4 = np.float32; fast = njit(cache=True, nogil=True, error_model="numpy")


@fast
def kth(v, n, k):
    """the k-th smallest (from 0) of v[:n], which it shuffles"""
    lo, hi = 0, n - 1
    while lo < hi:
        p = v[(lo + hi) >> 1]; i, j = lo, hi
        while i <= j:
            while v[i] < p: i += 1
            while v[j] > p: j -= 1
            if i <= j: v[i], v[j] = v[j], v[i]; i += 1; j -= 1
        if k <= j: hi = j
        elif k >= i: lo = i
        else: break
    return v[k]


@fast
def quarter(v, n):
    """np.percentile(v[:n], 25) of float32 numbers; shuffles v"""
    q = f4(.25) * f4(n - 1); k = int(q); t = q - f4(k); a = kth(v, n, k)
    if t == 0: return a
    b = v[k + 1]
    for i in range(k + 2, n): b = min(b, v[i])
    return a + (b - a) * t if t < .5 else b - (b - a) * (f4(1) - t)


@fast
def slants(g, lo, hi, S, light, dark):
    """(how clearly a bar crosses rows lo..hi of g at each column, by the best of the slants S; that slant). g: float32 [H, L].
    Per slant: every row moved sideways (cv2.warpAffine), a line's height over what lies 3 px to its sides, the lower quarter of it over the rows, divided by how
    busy the 41 px around are. A column whose lower quarter cannot beat the best slant so far is known by counting rows; the few others are done exactly."""
    H, L = g.shape; n = hi - lo; P = int(np.abs(S).max() * H) + 4; G = np.zeros((n, L + 2 * P), f4); G[:, P:P + L] = g[lo:hi]; X = np.arange(L).astype(f4); need = n - int(np.ceil(f4(.25) * f4(n - 1)))
    best, at, s, busy, bar, col = np.zeros(L, f4), np.zeros(L), np.empty(L, f4), np.empty(L, f4), np.empty(L, f4), np.empty(n, f4); D = np.empty((n, L), f4); up, dn = np.empty(L, np.int32), np.empty(L, np.int32)
    for sh in S:
        busy[:] = 0
        for r in range(n):
            by = f4(np.float64(f4(sh)) * (r + lo) + np.float64(f4(-sh * H / 2))); f = int(np.floor(by)); a, b = G[r, P + f:P + f + L], G[r, P + f + 1:P + f + 1 + L]; f_ = f4(f)
            for x in range(L): s[x] = a[x] + ((X[x] + by) - (X[x] + f_)) * (b[x] - a[x])
            for x in range(L // 8 * 8, L):                               # OpenCV adds up the last few in another order
                q = (X[x] + f4(sh) * f4(r + lo)) + f4(-sh * H / 2); i = int(np.floor(q)); s[x] = G[r, P + i] + (q - f4(i)) * (G[r, P + i + 1] - G[r, P + i])
            o = D[r]; a, b, c, d = s[:L - 6], s[3:L - 3], s[6:], o[3:L - 3]
            for x in range(L - 6): d[x] = f4(2) * b[x] - a[x] - c[x]
            for x in range(3): o[x] = f4(2) * s[x] - s[x - 3 + L] - s[x + 3]; o[L - 3 + x] = f4(2) * s[L - 3 + x] - s[L - 6 + x] - s[x]
            for x in range(L): busy[x] += abs(o[x])
        run = 0.
        for x in range(-20, 21): run += busy[abs(x)]
        for x in range(L):                                               # the bar to beat, a hair too low: this sum is rounded in another order than the exact one below
            bar[x] = best[x] * (f4(4) + f4(1.2) * f4(run / (41 * n))) * f4(1 - 1e-5); up[x] = dn[x] = 0
            i = x + 21; run += np.float64(busy[i if i < L else 2 * L - 2 - i]) - np.float64(busy[abs(x - 20)])
        for r in range(n):
            o = D[r]
            for x in range(L): up[x] += o[x] > bar[x]
            for x in range(L): dn[x] += -o[x] > bar[x]
        for x in range(L):
            v = f4(0)
            if light and up[x] >= need:
                for r in range(n): col[r] = D[r, x]
                v = quarter(col, n)
            if dark and dn[x] >= need:
                for r in range(n): col[r] = -D[r, x]
                v = max(v, quarter(col, n))
            if v <= 0: continue
            e = f4(0)
            for r in range(n):
                q = 0.; o = D[r]
                if 20 <= x < L - 20:
                    w = o[x - 20:x + 21]
                    for i in range(41): q += abs(w[i])
                else:
                    for i in range(x - 20, x + 21): i = abs(i); q += abs(o[i if i < L else 2 * L - 2 - i])
                e += f4(q * (1 / 41.))
            v /= f4(4) + f4(1.2) * (e / f4(n))
            if v > best[x]: best[x] = v; at[x] = sh
    return best, at


# --- the ladder: a run of bars whose spacing changes slowly ----------------------------------------------------------

@fast
def tidy_sum(v, n):
    """v[:n].sum() as numpy adds up at most 128 numbers, in the precision of v"""
    if n < 8:
        s = v[0] * 0
        for i in range(n): s += v[i]
        return s
    r = v[:8].copy(); m = n - n % 8
    for i in range(8, m, 8):
        for q in range(8): r[q] += v[i + q]
    s = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]))
    for i in range(m, n): s += v[i]
    return s


@fast
def peaks(b):
    """where b stands above .22 and above the three places on either side"""
    K = np.empty(len(b) // 2 + 1, np.int64); m = 0
    for x in range(6, len(b) - 5):
        v = b[x]
        if v > b.dtype.type(.22) and v >= b[x - 1] and v > b[x + 1] and v >= f4(v) and v >= f4(b[x - 1]) and v >= f4(b[x + 1]) and v >= f4(b[x - 2]) and v >= f4(b[x + 2]) and v >= f4(b[x - 3]) and v >= f4(b[x + 3]): K[m] = x; m += 1
    return K[:m]


@fast
def rungs(b, K, lo, hi, beat, out):
    """neck.ladder among the bars at K: (score, how many of them, whether the score has the precision of b); their places go to `out`, the last one first"""
    T = b.dtype.type; cap = T(.8); m = len(K)
    if m < 5: return 0., 0, False
    w = np.empty(m, b.dtype)
    for i in range(m): w[i] = min(b[K[i]], cap)
    if tidy_sum(w, m) <= beat: return 0., 0, False                       # even using every bar it couldn't win
    full = np.empty(m, np.bool_); e = np.empty(m)                       # .8 itself has the precision of a Python number, a weaker bar that of b
    for i in range(m): full[i] = b[K[i]] > cap; e[i] = .8 if full[i] else np.float64(b[K[i]])
    V, back = np.zeros((m, m)), np.full((m, m), -1); best = 0.; bi = bj = -1
    for j in range(m):
        for i in range(j):
            d = K[j] - K[i]
            if not lo <= d <= hi: continue
            v = 1.6 if full[i] and full[j] else np.float64(T(e[i]) + T(e[j])); p = -2
            for h in range(i):
                if back[h, i] == -1: continue
                r = d / (K[i] - K[h])
                if .8 < r < 1.22:
                    q = V[h, i] + e[j] * (1 - 3 * abs(np.log(r)))
                    if q > v: v = q; p = h
            V[i, j] = v; back[i, j] = p
            if v > best: best = v; bi = i; bj = j
    if bi < 0: return 0., 0, False
    out[0] = K[bj]; out[1] = K[bi]; n = 2; one = back[bi, bj] == -2
    while back[bi, bj] >= 0: bi, bj = back[bi, bj], bi; out[n] = K[bi]; n += 1
    return best, n, one
