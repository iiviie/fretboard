"""The inner loops of the search for fret wires, compiled (numba; some 15 s once after every change of this file, then kept in __pycache__). Each says bit for
bit what the numpy and OpenCV lines it replaced said (OpenCV 5.1 on Apple silicon; another build may round another way): old experiments were judged by those
numbers, and a search that keeps the best of thousands turns on the last digit. So the odd orders of adding up are there on purpose.
What makes them fast is less work, not other work: most columns can be ruled out by counting, before anything is sorted or averaged exactly."""
from functools import lru_cache
import numpy as np
from numba import njit
f4 = np.float32; HOW = dict(cache=True, nogil=True, error_model="numpy"); fast = njit(**HOW)
fused = njit(**HOW, fastmath={"contract"})                                # a * b + c rounded once, as OpenCV does it here
loose = njit(**HOW, fastmath={"reassoc"})                                 # sums that come out exactly in any order: a few hundred short numbers in a long one


def once(f):
    """f(picture, ...) that knows its last few answers: one strip is asked about by every step that needs its wires, and again for every way to number it. The answers are shared: read them only"""
    known = lru_cache(8)(lambda data, shape, kind, *a: f(np.frombuffer(data, kind).reshape(shape), *a)); return lambda pic, *a: known(pic.tobytes(), pic.shape, pic.dtype.str, *a)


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


@loose
def height(w):
    """np.abs(w).sum() in float64"""
    s = 0.
    for i in range(len(w)): s += np.float64(abs(w[i]))
    return s


@fused
def mix(s, a, b, X, by, f_):
    """a row moved sideways, rounded once as OpenCV does"""
    for x in range(len(s)): s[x] = a[x] + ((X[x] + by) - (X[x] + f_)) * (b[x] - a[x])


@fast
def slants(g, lo, hi, S, light, dark, floor):
    """(how clearly a bar crosses rows lo..hi of g at each column, by the best of the slants S; that slant). g: float32 [H, L].
    Per slant: every row moved sideways (cv2.warpAffine), a line's height over what lies 3 px to its sides, the lower quarter of it over the rows, divided by how
    busy the 41 px around are. A column whose lower quarter cannot beat the best slant so far, or `floor`, is known by counting rows; the few others are done exactly."""
    H, L = g.shape; n = hi - lo; P = int(np.abs(S).max() * H) + 4; G = np.zeros((n, L + 2 * P), f4); G[:, P:P + L] = g[lo:hi]; X = np.arange(L).astype(f4); need = n - int(np.ceil(f4(.25) * f4(n - 1)))
    best, at, s, busy, bar, col = np.zeros(L, f4), np.zeros(L), np.empty(L, f4), np.empty(L, f4), np.empty(L, f4), np.empty(n, f4); D = np.empty((n, L), f4); up, dn = np.empty(L, np.int32), np.empty(L, np.int32)
    for sh in S:
        busy[:] = 0
        for r in range(n):
            by = f4(np.float64(f4(sh)) * (r + lo) + np.float64(f4(-sh * H / 2))); f = int(np.floor(by)); a, b = G[r, P + f:P + f + L], G[r, P + f + 1:P + f + 1 + L]; f_ = f4(f)
            mix(s, a, b, X, by, f_)
            for x in range(L // 8 * 8, L):                               # OpenCV adds up the last few in another order
                q = (X[x] + f4(sh) * f4(r + lo)) + f4(-sh * H / 2); i = int(np.floor(q)); s[x] = G[r, P + i] + (q - f4(i)) * (G[r, P + i + 1] - G[r, P + i])
            o = D[r]; a, b, c, d = s[:L - 6], s[3:L - 3], s[6:], o[3:L - 3]
            for x in range(L - 6): d[x] = f4(2) * b[x] - a[x] - c[x]
            for x in range(3): o[x] = f4(2) * s[x] - s[x - 3 + L] - s[x + 3]; o[L - 3 + x] = f4(2) * s[L - 3 + x] - s[L - 6 + x] - s[x]
            for x in range(L): busy[x] += abs(o[x])
        run = 0.
        for x in range(-20, 21): run += busy[abs(x)]
        for x in range(L):                                               # the bar to beat, a hair too low: this sum is rounded in another order than the exact one below
            bar[x] = max(best[x], f4(floor)) * (f4(4) + f4(1.2) * f4(run / (41 * n))) * f4(1 - 1e-5); up[x] = dn[x] = 0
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
                if 20 <= x < L - 20: q = height(o[x - 20:x + 21])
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
    T = v.dtype.type; s = T(0); m = 0
    if n >= 8:
        a, b, c, d, e, f, g, h = v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]; m = n - n % 8
        for i in range(8, m, 8): a += v[i]; b += v[i + 1]; c += v[i + 2]; d += v[i + 3]; e += v[i + 4]; f += v[i + 5]; g += v[i + 6]; h += v[i + 7]
        s = T(((a + b) + (c + d)) + ((e + f) + (g + h)))
    for i in range(m, n): s = T(s + v[i])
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


# --- thousands of strips cut from one picture, each asked for its ladder ---------------------------------------------

RIM = 4


@fast
def packed(g):
    """every pixel of g (uint8) in one number with its right, lower and lower right neighbour, black for RIM px around: a point between pixels then costs one look instead of four"""
    h, w = g.shape; Q = np.zeros((h + 2 * RIM, w + 2 * RIM), np.uint32)
    for y in range(h):
        for x in range(w): v = np.uint32(g[y, x]); Q[y + RIM, x + RIM] |= v; Q[y + RIM, x + RIM - 1] |= v << 8; Q[y + RIM - 1, x + RIM] |= v << 16; Q[y + RIM - 1, x + RIM - 1] |= v << 24
    return Q


@fused
def cut(Q, A, s):
    """s = cv2.warpAffine(g, A, .., INTER_LINEAR | WARP_INVERSE_MAP) for Q = packed(g), in whole numbers but kept as float32. Returns the columns from which and up to which the picture reaches: the rest is black"""
    W, L = s.shape; h, w = Q.shape[0] - 2 * RIM, Q.shape[1] - 2 * RIM; F = Q.ravel(); (a, b, c), (d, e, f) = A; X = np.arange(L).astype(f4); at, look, u, v = np.empty(L, np.uint32), np.empty(L, np.uint32), np.empty(L, f4), np.empty(L, f4); low = np.uint32(255); st, first = f4(Q.shape[1]), f4(RIM * Q.shape[1] + RIM); left, right = L, 0
    for y in range(W):
        p, q = b * f4(y) + c, e * f4(y) + f; o = s[y]; lo, hi = 0., np.float64(L)
        for m, k, end in ((a, np.float64(p), w), (d, np.float64(q), h)):   # the stretch of this row that lies in the picture; the rim forgives a pixel or two
            if m == 0: hi = hi if -1 <= k < end else -9.
            else: r, t = (-1 - k) / m, (end - k) / m; lo = max(lo, min(r, t, 1e9)); hi = min(hi, max(r, t, -1e9))
        i, j = max(0, int(np.floor(lo)) - 1), min(L, int(np.ceil(hi)) + 1)
        if j <= i: o[:] = 0; continue
        n = j - i; left = min(left, i); right = max(right, j); o[:i] = 0; o[j:] = 0; Xi, O = X[i:j], o[i:j]
        for x in range(n): sx, sy = a * Xi[x] + p, d * Xi[x] + q; ix, iy = np.floor(sx), np.floor(sy); u[x] = sx - ix; v[x] = sy - iy; at[x] = np.uint32(np.int32(iy * st + ix + first))      # the place of a pixel: exact up to 16 million of them
        for x in range(max(L // 8 * 8 - i, 0), n):                       # OpenCV adds up the last few in another order
            z = np.float64(Xi[x]); sx = f4(f4(np.float64(a) * z + np.float64(f4(np.float64(b) * y))) + np.float64(c)); sy = f4(f4(np.float64(d) * z + np.float64(f4(np.float64(e) * y))) + np.float64(f))
            ix, iy = np.floor(sx), np.floor(sy); u[x] = sx - ix; v[x] = sy - iy; at[x] = np.uint32(np.int32(iy * st + ix + first))
        for x in range(n): look[x] = F[at[x]]
        for x in range(n):
            z = look[x]; g0, g1, g2, g3 = f4(np.int32(z & low)), f4(np.int32((z >> np.uint32(8)) & low)), f4(np.int32((z >> np.uint32(16)) & low)), f4(np.int32(z >> np.uint32(24)))
            t = g0 + u[x] * (g1 - g0); r = g2 + u[x] * (g3 - g2); O[x] = np.rint(t + v[x] * (r - t))
    return left, right


@fast
def mean31(p, o):
    """o = cv2.blur(row, (31, 1)) of the row at p[15:-15], whose ends this fills in. Four stretches run at once: in a running sum every step waits for the last"""
    L = len(o); M = L // 4; z = 1 / 31.
    for x in range(1, 16): p[15 - x] = p[15 + x]; p[14 + L + x] = p[14 + L - x]
    a, b, c, d = p[:M + 31], p[M:2 * M + 31], p[2 * M:3 * M + 31], p[3 * M:]; oa, ob, oc, od = o[:M], o[M:2 * M], o[2 * M:3 * M], o[3 * M:]; s = t = u = v = 0.
    for i in range(30): s += a[i]; t += b[i]; u += c[i]; v += d[i]
    for i in range(M):
        s += a[i + 30]; t += b[i + 30]; u += c[i + 30]; v += d[i + 30]
        oa[i] = f4(s * z); ob[i] = f4(t * z); oc[i] = f4(u * z); od[i] = f4(v * z)
        s -= a[i]; t -= b[i]; u -= c[i]; v -= d[i]
    for i in range(M, L - 3 * M): v += d[i + 30]; od[i] = f4(v * z); v -= d[i]


@fast
def crossed(s, i, j, best):
    """how strongly each of the columns i..j of s (all others are black) is a line that crosses the whole strip: a ridge's height over how busy the row is around it, in all but the worst .3 of every third row (rows are blurred: every third says it all)"""
    best[:] = 0; i, j = max(0, i - 34), min(s.shape[1], j + 34); W, L = len(s), j - i; k = int(.3 * (len(range(1, W, 3)) - 1)); low = np.full((k + 1, L), np.inf, f4); p, g, r = np.empty(L + 30, f4), np.empty(L, f4), np.empty(L, f4); m = p[15:15 + L]
    for y in range(1, W, 3):
        A, B, C, D, E = s[abs(y - 2)][i:j], s[y - 1][i:j], s[y][i:j], s[y + 1 if y + 1 < W else 2 * W - 3 - y][i:j], s[y + 2 if y + 2 < W else 2 * W - 4 - y][i:j]
        for x in range(L): m[x] = (A[x] + E[x] + f4(4) * (B[x] + D[x]) + f4(6) * C[x]) * f4(1 / 16)
        a, b, c, o = m[:L - 6], m[3:L - 3], m[6:], r[3:L - 3]
        for x in range(L - 6): o[x] = abs(f4(2) * b[x] - a[x] - c[x])
        for x in range(3): r[x] = abs(f4(2) * m[x] - m[x - 3 + L] - m[x + 3]); r[L - 3 + x] = abs(f4(2) * m[L - 3 + x] - m[L - 6 + x] - m[x])
        mean31(p, g)
        for x in range(L): m[x] = abs(m[x] - g[x])
        mean31(p, g)
        for x in range(L): r[x] /= f4(12) + g[x] * f4(2)
        for q in range(k + 1):                                           # the k + 1 smallest so far, in order
            o = low[q]
            for x in range(L): u, v = o[x], r[x]; f = u < v; o[x] = u if f else v; r[x] = v if f else u
    best[i:j] = low[k]
    if i > 0: best[i:i + 3] = 0                                         # a ridge at one end looks at the other end, which is not black
    if j < s.shape[1]: best[j - 3:j] = 0


@fast
def hunt(g, C, co, si, wide, offs, shears, half, L, W):
    """neck.search: the best ladder over every centre, angle, half width, offset (in half widths) and slant: (score, which of each, whether the score is a float32, its bars). The first of equals wins."""
    Q = packed(g); s, b = np.empty((W, L), f4), np.empty(L, f4); A = np.empty((2, 3), f4); out = np.empty(48, np.int64); best = 0.; at = (0, 0, 0, 0, 0); one = False; bars = out[:0].copy()
    for ic in range(len(C)):
        for ia in range(len(co)):
            u0, u1 = co[ia], si[ia]
            for iw in range(len(wide)):
                hw = wide[iw]
                for io in range(len(offs)):
                    c0, c1 = C[ic, 0] + -u1 * offs[io] * hw, C[ic, 1] + u0 * offs[io] * hw
                    for ih in range(len(shears)):
                        n0, n1 = -u1 + shears[ih] * u0, u0 + shears[ih] * u1
                        A[0, 0], A[0, 1], A[0, 2], A[1, 0], A[1, 1], A[1, 2] = u0, n0 * 2 * hw / W, c0 - u0 * half - n0 * hw, u1, n1 * 2 * hw / W, c1 - u1 * half - n1 * hw
                        i, j = cut(Q, A, s)
                        if j <= i: continue
                        crossed(s, i, j, b); K = peaks(b)
                        if len(K) > 45:
                            v = b[K]; v = kth(v, len(K), len(K) - 45); more = 45 - (b[K] > v).sum(); n = 0
                            for k in K:
                                if b[k] > v or b[k] == v and more > 0: more -= b[k] == v; K[n] = k; n += 1
                            K = K[:n]
                        v, n, f = rungs(b, K, 5, 150, best, out)
                        if v > best: best = v; at = (ic, ia, iw, io, ih); one = f; bars = out[:n][::-1].copy()
    return best, at, one, bars


# --- the law of the frets, tried on a profile (count.py) --------------------------------------------------------------

@fast
def gridded(x0, d, k, f, L, dense):
    """count.guesses for one perspective: per ladder x0 + d * k (k: wires and the places halfway between them, in turn) what f says at the wires less what it says between them, over the root of how many wires are inside; f[L] is for
    all that lies outside. From the first two wires on that stand closer than `dense`, nothing counts any more."""
    N = len(k); n = N // 2; out = np.zeros(len(x0)); x, at, a, b = np.empty(N, f4), np.empty(N, np.int32), np.zeros(n, f4), np.zeros(n, f4); dense, far = f4(dense), f4(L); out_ = np.int32(L)
    for i in range(len(x0)):
        x0_, d_ = x0[i], d[i]
        for j in range(N): x[j] = x0_ + d_ * k[j]
        see = 0
        while see < n - 1 and abs(x[2 * see + 2] - x[2 * see]) > dense: see += 1
        if see == n - 1: see = n                                         # the last wire goes with the one before it
        if see <= 6: continue
        for j in range(N): y = x[j]; at[j] = np.int32(y) if (y >= 0) & (y < far) else out_
        inn = 0
        for j in range(see): inn += at[2 * j] < out_; a[j] = f[at[2 * j]]; b[j] = f[at[2 * j + 1]]
        a[see:] = 0; b[see:] = 0; out[i] = np.float64(tidy_sum(a, n) - tidy_sum(b, n)) / np.sqrt(np.float64(max(inn, 9)))
    return out


@fast
def ruled(x0, x12, c, S, x):
    """x = count.law at the numbers whose 1 - R ** n are in S; 1e6 where the law has no place for them"""
    for i in range(len(S)): d = 1 + c * S[i]; x[i] = x0 + (x12 - x0) * S[i] * (1 + c * .5) / (.5 * max(d, .02)) if d > .02 else 1e6


@fused
def between(raw, x):
    """np.interp(x, np.arange(len(raw)), raw)"""
    n = len(raw) - 1
    if not x >= 0: return raw[0]
    if x >= n: return raw[n]
    j = int(x); return (raw[j + 1] - raw[j]) * (x - j) + raw[j]


@fast
def summed(v, n):
    """v[:n].sum() as numpy adds up, however many"""
    if n <= 128: return tidy_sum(v, n)
    m = n // 2; m -= m % 8; return summed(v[:m], m) + summed(v[m:], n - m)


@fast
def fits(x0, x12, c, raw, pk, w, S, H, first, dense):
    """count.rungs' worth: (how well this ladder fits, the first and the last of its rungs that are there). S and H: 1 - R ** n for the numbers from `first` on, and halfway between them."""
    L, n = len(raw), len(S); x, m, g = np.empty(n), np.empty(n - 1), np.empty(n); ruled(x0, x12, c, S, x); inside = 0
    for i in range(n):
        s = x[1] - x[0] if i == 0 else x[n - 1] - x[n - 2] if i == n - 1 else (x[i + 1] - x[i - 1]) / 2.; on = x[i] > 2 and x[i] < L - 3 and abs(s) > dense; inside += on
        g[i] = 0. if not on else 1. if min(max(between(raw, x[i] - 1), between(raw, x[i]), between(raw, x[i] + 1)), 1.) > .25 else -1.2
    if inside < 6: return -9., 0, 0
    best = run = 0.; lo = hi = s0 = 0                                     # the longest run of rungs that are there: beyond the neck's end there are none, and that is no fault of the ladder
    for i in range(n):
        if run <= 0: run = 0.; s0 = i
        run += g[i]
        if run > best: best, lo, hi = run, s0, i
    a, b = min(x[lo], x[hi]) - 3, max(x[lo], x[hi]) + 3; u, v = np.empty(len(pk)), np.empty(len(pk), f4); q = 0
    for i in range(len(pk)):
        if not a < pk[i] < b: continue
        near = np.inf
        for j in range(n): near = min(near, abs(pk[i] - x[j]))
        u[q] = np.float64(w[i]) * min(max(1.6 - near / 2.5, 0.), 1.); v[q] = w[i]; q += 1
    told = summed(u, q) / np.float64(max(summed(v, q), f4(1e-6))) if q else 0.; mids = 1.
    if hi > lo:
        ruled(x0, x12, c, H, m)
        for i in range(lo, hi): g[i - lo] = min(between(raw, m[i]), 1.)
        mids = tidy_sum(g, hi - lo) / (hi - lo)
    return (best / 14) ** .5 * told - mids, first + lo, first + hi


@fast
def settled(p, raw, pk, w, S, H, first, dense, its):
    """p moved until the ladder fits best: scipy's Nelder-Mead step for step, from a simplex of 5 px, 5 px and .1, to .05 and 1e-4 or `its` rounds"""
    P = np.empty((4, 3)); F = np.empty(4); T, G = np.empty((4, 3)), np.empty(4); mid, r, e = np.empty(3), np.empty(3), np.empty(3)
    def bad(q): return -fits(q[0], q[1], q[2], raw, pk, w, S, H, first, dense)[0]
    def ordered():
        o = np.argsort(F, kind="mergesort"); T[:] = P; G[:] = F
        for i in range(4): P[i] = T[o[i]]; F[i] = G[o[i]]
    for i in range(4): P[i] = p
    P[1, 0] += 5; P[2, 1] += 5; P[3, 2] += .1
    for i in range(4): F[i] = bad(P[i])
    ordered()
    for _ in range(its - 1):
        if np.abs(P[1:] - P[0]).max() <= .05 and np.abs(F[0] - F[1:]).max() <= 1e-4: break
        mid[:] = (P[0] + P[1] + P[2]) / 3; r[:] = 2 * mid - P[3]; fr = bad(r); shrink = False
        if fr < F[0]:
            e[:] = 3 * mid - 2 * P[3]; fe = bad(e)
            if fe < fr: P[3] = e; F[3] = fe
            else: P[3] = r; F[3] = fr
        elif fr < F[2]: P[3] = r; F[3] = fr
        elif fr < F[3]:
            e[:] = 1.5 * mid - .5 * P[3]; fe = bad(e)
            if fe <= fr: P[3] = e; F[3] = fe
            else: shrink = True
        else:
            e[:] = .5 * mid + .5 * P[3]; fe = bad(e)
            if fe < F[3]: P[3] = e; F[3] = fe
            else: shrink = True
        if shrink:
            for i in range(1, 4): P[i] = P[0] + .5 * (P[i] - P[0]); F[i] = bad(P[i])
        ordered()
    return P[0].copy()


# --- the hand on the neck (finger.py) ---------------------------------------------------------------------------------

@fast
def reaches(P, S, F, heard, seen, loose, reach, high):
    """[hands, ways]: what it costs a hand at P to play each way. S, F [ways, notes]: string and fret, -1 where a note is left out; heard [notes, 6]: what the strings' sound takes off; seen [6, frets]: what the camera adds, or empty"""
    C = np.zeros((len(P), len(S)))
    for j in range(len(S)):
        low, top, n = 1 << 30, -1, 0
        for i in range(S.shape[1]):
            s, f = S[j, i], F[j, i]
            if s < 0:
                for p in range(len(P)): C[p, j] += 5
                continue
            low = min(low, s); top = max(top, s); n += 1
            for p in range(len(P)):
                c = C[p, j] - heard[i, s]
                if f == 0: c += loose
                else: c += reach * (max(P[p] - f, 0) + max(f - (P[p] + 3), 0)) + high * f + .05 * (f - P[p] == 3)
                C[p, j] = c + seen[s, f] if len(seen) else c
        if n > 1:
            for p in range(len(P)): C[p, j] += .3 * (top - low + 1 - n)   # strings skipped in between
    return C


@fast
def moved(D, Sa, Sb, mv, hop, slur, C):
    """one step of finger.assign: from D [hands, ways before] to the cheapest [hands, ways now], and from where. Sa, Sb: the strings of each way (-1: left out); mv: moving the hand; hop: per string to the nearest one played before, and `slur` on top if it is another"""
    n, A, B = len(D), len(Sa), len(Sb); H = np.zeros((A, B)); q, qa = np.empty((n, B)), np.empty((n, B), np.int64); N, pa = np.empty((n, B)), np.empty((n, B), np.int64)
    for a in range(A):
        for b in range(B):
            h = 1 << 30
            for x in Sa[a]:
                for y in Sb[b]:
                    if x >= 0 and y >= 0: h = min(h, abs(x - y))
            if h < 1 << 30: H[a, b] = hop * h + (slur if h else 0.)
    for p in range(n):
        for b in range(B): q[p, b] = D[p, 0] + H[0, b]; qa[p, b] = 0
        for a in range(1, A):
            for b in range(B):
                v = D[p, a] + H[a, b]
                if v < q[p, b]: q[p, b] = v; qa[p, b] = a
    for p in range(n):
        for b in range(B): N[p, b] = q[0, b] + mv[0, p]; pa[p, b] = 0
        for o in range(1, n):
            for b in range(B):
                v = q[o, b] + mv[o, p]
                if v < N[p, b]: N[p, b] = v; pa[p, b] = o
        for b in range(B): N[p, b] += C[p, b]
    return N, pa, qa


@fast
def middle(v, n):
    """np.median(v[:n]); sorts v"""
    if n == 0: return v.dtype.type(np.nan)
    w = v[:n]; w.sort(); m = n // 2                                      # numbers that are none go last
    return w[-1] if np.isnan(w[-1]) else w[m] if n % 2 else v.dtype.type((w[m - 1] + w[m]) / v.dtype.type(2))


@fast
def medians(v, at):
    """np.median of every stretch v[at[i]:at[i + 1]]"""
    out = np.empty(len(at) - 1, v.dtype)
    for i in range(len(out)): out[i] = middle(v[at[i]:at[i + 1]].copy(), at[i + 1] - at[i])
    return out


@fast
def spans(x, ok, at):
    """np.percentile(.., [15, 85]) of the numbers that are ok in every stretch; nan where there are fewer than three"""
    out = np.full((len(at) - 1, 2), np.nan)
    for i in range(len(out)):
        v = x[at[i]:at[i + 1]][ok[at[i]:at[i + 1]]]; n = len(v)
        if n < 3: continue
        v.sort()
        for j, q in ((0, 15 / 100), (1, 85 / 100)): z = (n - 1) * q; k = int(z); t = z - k; a, b = v[k], v[min(k + 1, n - 1)]; out[i, j] = a + (b - a) * t if t < .5 else b - (b - a) * (1 - t)
    return out


@fast
def steadiest(C, frame, n, near, share):
    """which of the hands C [hands, 2] (low and high fret, in the order of their frames) to believe in each of n frames, -1 for none: the lowest one, among those that are also there in the frames around: a thumb or a sleeve is taken for a hand now and then"""
    best = np.full(n, -1); at = np.searchsorted(frame, np.arange(n + 1)); m = (C[:, 0] + C[:, 1]) / 2; s = np.zeros(len(C))
    for i in range(n):
        for v in range(at[i], at[i + 1]):
            for j in range(max(0, i - near), min(n, i + near + 1)):
                if j == i or at[j] == at[j + 1]: continue
                top = -1.
                for u in range(at[j], at[j + 1]): top = max(top, np.exp(-((m[v] - m[u]) / 1.2) ** 2))
                s[v] += top
        if at[i] < at[i + 1]:
            most = s[at[i]:at[i + 1]].max()
            for v in range(at[i], at[i + 1]):
                if s[v] >= share * most and (best[i] < 0 or m[v] < m[best[i]]): best[i] = v
    return best


@fast
def covered(c, fr, step, hot):
    """(low, high fret) of what lies over the neck: c [places] how covered, fr their frets, step how far apart those are; nan where it is too little or too wide for a hand"""
    n = len(c); w, u = np.empty(n), np.empty(n); many = 0
    for i in range(n): f = c[i] > hot; many += f; w[i] = np.float64(c[i]) * step[i] if f else 0. * step[i]
    if many <= 6: return np.nan, np.nan
    for i in range(n): u[i] = w[i] * fr[i]
    all_ = summed(w, n); m = summed(u, n) / all_
    for i in range(n): d = fr[i] - m; u[i] = w[i] * (d * d)
    s = np.sqrt(summed(u, n) / all_); return (m - min(s, 1.5), m + min(s, 1.5)) if s < 3.5 else (np.nan, np.nan)


@fast
def unblinked(v):
    """[frames, 2]: the median over five frames, of what is known in them"""
    n = len(v); out = v.copy(); w = np.empty(5)
    for j in range(v.shape[1]):
        for i in range(n):
            k = 0
            for h in range(max(0, i - 2), min(n, i + 3)):
                if not np.isnan(v[h, j]): w[k] = v[h, j]; k += 1
            if k: out[i, j] = middle(w, k)
    return out


# --- counting by the dots (count.start) -------------------------------------------------------------------------------

@fast
def spoken(one, two, k, lo, hi, stray, on1, on2, off):
    """what every cell says for being a fret with one dot, with two, with none; in the precision of k"""
    T = k.dtype.type if hasattr(k, "dtype") else type(k); lo_, span = T(lo), T(hi - lo)
    for i in range(len(one)):
        a, p = min(max((T(one[i]) * k - lo_) / span, T(0)), T(1)), min(max((T(two[i]) * k - lo_) / span, T(0)), T(1))
        on1[i] = T(2) * a - T(1) - T(.5) * max(p - T(.5), T(0)); on2[i] = T(1.7) * (T(2) * p - T(1)) - T(.7) * max(a - T(.4), T(0)); off[i] = .5 - 1.5 * max(np.float64(max(a, T(.8) * p)), stray[i])


@fast
def counted(wide, stray, f, see, n, lines, sides, kind, lo, hi):
    """every way to count the cells n (their places f along the ladder, 0..1; how much each can be trusted: see) by dots on a line: per shift from -n[0] on the best score, and (light or dark, line, distance of a pair) that gave it.
    wide [2, cells, rows]: how dot-like, light and dark; stray [2, cells]: a clear dot beside the line; kind: how many dots each fret wears"""
    m, H = len(n), wide.shape[2]; Q = 28 - n[-1] + n[0]; best = np.full(max(Q, 0), -np.inf); at = np.zeros((max(Q, 0), 3), np.int64); one, two, both = np.empty(m, f4), np.empty(m, f4), np.empty(m, f4); on1, on2, off, v = np.empty(m), np.empty(m), np.empty(m), np.empty(m); root = summed(see, m) ** .5
    row = lambda y: min(max(int(y * H), 0), H - 1)
    for s in range(2):
        for l in range(len(lines)):
            y0, y1 = lines[l]
            for i in range(m): one[i] = wide[s, i, row(y0 + (y1 - y0) * f[i])]
            for j in range(len(sides)):
                for i in range(m): c = y0 + (y1 - y0) * f[i]; two[i] = min(wide[s, i, row(c - sides[j])], wide[s, i, row(c + sides[j])]); both[i] = max(one[i], two[i])
                top = kth(both, m, m - 3)
                if top < f4(.3): spoken(one, two, 1.6, lo, hi, stray[s], on1, on2, off)
                else: spoken(one, two, min(max(f4(.68) / top, f4(1)), f4(1.6)), lo, hi, stray[s], on1, on2, off)
                for q in range(Q):
                    for i in range(m): z = n[i] - n[0] + q; v[i] = see[i] * (-.4 if z < 1 or z > 24 else on1[i] if kind[z] == 1 else on2[i] if kind[z] == 2 else off[i])
                    z = summed(v, m) / root
                    if z > best[q]: best[q] = z; at[q] = (s, l, j)
    return best, at
