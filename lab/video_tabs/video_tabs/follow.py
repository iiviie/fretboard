"""Compiled kernels for neck.py, eye.py and sharp.py. Each gives bit for bit what the plain numpy or OpenCV line it stands for gives (that line is named in its docstring), without the work nobody looks at.
The first run on a machine compiles them; after that they lie ready in __pycache__."""
import cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from llvmlite import ir
from numba import njit, types
from numba.core import cgutils
from numba.extending import intrinsic
FAST = dict(cache=True, nogil=True, error_model="numpy"); f4, i4, u1, u2, i8 = np.float32, np.int32, np.uint8, np.uint16, np.int64; I32, I64, V8 = ir.IntType(32), ir.IntType(64), ir.VectorType(ir.FloatType(), 8)
G0, G1, G2, G3, G4 = (f4(v) for v in cv2.getGaussianKernel(9, 1., cv2.CV_32F).ravel()[4:])


@contextmanager
def calm():
    """OpenCV on one thread: on these small pictures its eight cost up to twice the CPU and win little; where there is much to do, whole frames go to threads of ours instead"""
    n = cv2.getNumThreads(); cv2.setNumThreads(1)
    try: yield
    finally: cv2.setNumThreads(n)


def each(f, items, workers=6):
    """[f(x)], six at a time"""
    with calm(), ThreadPoolExecutor(workers) as ex: return list(ex.map(f, items))


@intrinsic
def fma(tc, a, b, c):
    """a * b + c rounded once, as OpenCV's kernels do it on this processor"""
    return types.float32(types.float32, types.float32, types.float32), lambda cx, bd, sig, args: bd.fma(*args)


@intrinsic
def two(tc, g, i):
    """g[i] and g[i + 1] in one go"""
    def make(cx, bd, sig, args): return bd.load(bd.bitcast(bd.gep(cx.make_array(sig.args[0])(cx, bd, args[0]).data, [args[1]]), ir.IntType(16).as_pointer()), align=1)
    return types.uint16(g, types.int64), make


def eights(term):
    """float32 sums over i:j (a multiple of 8) in eight lanes that are added up in numpy's order"""
    def make(cx, bd, sig, args):
        n = sum(isinstance(t, types.Array) for t in sig.args); P = [cx.make_array(t)(cx, bd, v).data for t, v in zip(sig.args[:n], args)]; i, j = args[n:n + 2]; s = cgutils.alloca_once_value(bd, ir.Constant(V8, [0.] * 8))
        wide = [bd.shuffle_vector(bd.insert_element(ir.Constant(V8, ir.Undefined), v, I32(0)), ir.Constant(V8, ir.Undefined), ir.Constant(ir.VectorType(I32, 8), [0] * 8)) for v in args[n + 2:]]
        with cgutils.for_range(bd, bd.sdiv(bd.sub(j, i), I64(8))) as lp: at = bd.add(i, bd.mul(lp.index, I64(8))); bd.store(bd.fadd(bd.load(s), term(bd, *[bd.load(bd.bitcast(bd.gep(p, [at]), V8.as_pointer()), align=4) for p in P], *wide)), s)
        e = [bd.extract_element(bd.load(s), I32(k)) for k in range(8)]; add = bd.fadd; return add(add(add(e[0], e[1]), add(e[2], e[3])), add(add(e[4], e[5]), add(e[6], e[7])))
    return make


@intrinsic
def eights1(tc, a, i, j): return types.float32(a, types.int64, types.int64), eights(lambda bd, x: x)
@intrinsic
def eights2(tc, a, i, j, m): return types.float32(a, types.int64, types.int64, types.float32), eights(lambda bd, x, m: bd.fmul(bd.fsub(x, m), bd.fsub(x, m)))
@intrinsic
def eights3(tc, a, b, i, j, m, q): return types.float32(a, b, types.int64, types.int64, types.float32, types.float32), eights(lambda bd, x, y, m, q: bd.fmul(bd.fdiv(bd.fsub(x, m), q), y))


@njit(**FAST)
def leaf(how, a, b, i, j, m, q):
    n = j - i; k = j - n % 8 if n >= 8 else i; s = f4(0) if n < 8 else eights1(a, i, k) if how == 1 else eights2(a, i, k, m) if how == 2 else eights3(a, b, i, k, m, q)
    for z in range(k, j): s += a[z] if how == 1 else (a[z] - m) * (a[z] - m) if how == 2 else (a[z] - m) / q * b[z]
    return s


@njit(**FAST)
def total(how, a, b, i, j, m, q):
    """over i:j, as numpy adds float32 (in eights, more than 128 as two halves): a.sum() | ((a - m) ** 2).sum() | ((a - m) / q * b).sum()"""
    if j - i <= 128: return leaf(how, a, b, i, j, m, q)
    pile = np.empty((40, 3)); n = 0                                       # halves begun: where they end, the sum of the first half, whether that is there yet (no recursion: numba's cache breaks on it)
    while True:
        while j - i > 128: k = (j - i) // 2; pile[n] = j, 0, 0; n += 1; j = i + k - k % 8
        s = leaf(how, a, b, i, j, m, q)
        while n and pile[n - 1, 2]: n -= 1; s = f4(pile[n, 1]) + s
        if not n: return s
        i, j = j, int(pile[n - 1, 0]); pile[n - 1, 1] = s; pile[n - 1, 2] = 1


@njit(**FAST)
def level(a):
    """(a.mean(), the sum of squares about it)"""
    m = total(1, a, a, 0, len(a), f4(0), f4(1)) / f4(len(a)); return m, total(2, a, a, 0, len(a), m, f4(1))


@njit(**FAST)
def desk(n): return np.empty((2, n), f4), np.empty(n, i4), np.empty((2, n), u2)       # room for look() to work in


@njit(**FAST)
def look(g, M, X, Y, out, desk):
    """cv2.warpPerspective(g, M, ..., INTER_LINEAR | WARP_INVERSE_MAP) of a grey picture at the points X, Y only"""
    h, w = g.shape; n = len(X); a, b, c, d, e, f, xz, yz, o = f4(M[0, 0]), f4(M[0, 1]), f4(M[0, 2]), f4(M[1, 0]), f4(M[1, 1]), f4(M[1, 2]), f4(M[2, 0]), f4(M[2, 1]), f4(M[2, 2]); sx, sy = desk[0][0, :n], desk[0][1, :n]; off = 0; right, low = f4(w - 1), f4(h - 1)
    for i in range(n): x, y = X[i], Y[i]; z = f4(1) / fma(xz, x, fma(yz, y, o)); sx[i] = fma(a, x, fma(b, y, c)) * z; sy[i] = fma(d, x, fma(e, y, f)) * z      # small steps: each a loop the compiler can do four at a time
    for i in range(n): off += not ((sx[i] >= f4(0)) & (sx[i] < right) & (sy[i] >= f4(0)) & (sy[i] < low))
    l, r = 0, n                                                           # l:r lies wholly inside the picture
    if off:
        inn = lambda i: sx[i] >= f4(0) and sx[i] < right and sy[i] >= f4(0) and sy[i] < low
        while l < n and not inn(l): l += 1
        while r > l and not inn(r - 1): r -= 1
        if r - l != n - off: r = l
    for part in ((0, l), (r, n)):
        for i in range(*part):
            if not (sx[i] >= f4(-1) and sx[i] < f4(w) and sy[i] >= f4(-1) and sy[i] < f4(h)): out[i] = 0; continue      # outside all is black
            u, v = np.floor(sx[i]), np.floor(sy[i]); j, k = int(u), int(v); s = sx[i] - u; A_ = f4(g[k, j]) if j >= 0 and k >= 0 else f4(0); B_ = f4(g[k, j + 1]) if j < w - 1 and k >= 0 else f4(0); C_ = f4(g[k + 1, j]) if j >= 0 and k < h - 1 else f4(0); D_ = f4(g[k + 1, j + 1]) if j < w - 1 and k < h - 1 else f4(0)
            A_ = fma(s, B_ - A_, A_); C_ = fma(s, D_ - C_, C_); out[i] = np.floor(fma(sy[i] - v, C_ - A_, A_) + f4(.5))
    g_ = g.ravel(); at, A, C, sx, sy, out = desk[1][l:r], desk[2][0, l:r], desk[2][1, l:r], sx[l:r], sy[l:r], out[l:r]; n = r - l
    for i in range(n): u, v = i4(sx[i]), i4(sy[i]); at[i] = i4(v * i4(w)) + u; sx[i] -= f4(u); sy[i] -= f4(v)
    for i in range(n): j = i8(at[i]); A[i] = two(g_, j); C[i] = two(g_, j + w)
    for i in range(n): p, q = i4(A[i]), i4(C[i]); s = sx[i]; k, l = f4(i4(p & i4(255))), f4(i4(q & i4(255))); k = fma(s, f4(i4(p >> i4(8))) - k, k); l = fma(s, f4(i4(q >> i4(8))) - l, l); out[i] = np.floor(fma(sy[i], l - k, k) + f4(.5))


@njit(**FAST)
def match(g, M, X, Y, at, B, bb):
    """neck.likeness cell by cell (points at[i]:at[i + 1]): how well g, seen through M, correlates with B there. B: the reference less each cell's mean, bb: its squares"""
    n = np.max(np.diff(at)); a = np.empty(n, f4); s = np.empty(len(bb)); room = desk(n)
    for i in range(len(bb)):
        u, v = at[i], at[i + 1]; w = a[:v - u]; look(g, M, X[u:v], Y[u:v], w, room); m, aa = level(w); s[i] = max(0., float(total(3, w, B[u:v], 0, v - u, m, f4(1)) / (f4(np.sqrt(f4(aa * bb[i]))) + f4(60 * np.sqrt(v - u)))))
    return s


@njit(**FAST)
def four(D, use, p, at, far, share):
    """cv2.BFMatcher().knnMatch(k=4) from the squared distances D [here, there]; then, among each one's look-alikes, only those nearer than far (px) to where it should be (at) count, and the first has
    to be clearly nearer than the second. use: the columns that take part. (which here, which there)"""
    a, b, n, oo = np.empty(len(D), i4), np.empty(len(D), i4), 0, f4(np.inf); d, j = np.empty(4, f4), np.empty(4, i4)
    for i in range(len(D)):
        r = D[i]; d[:] = oo; j[:] = -1; last = oo
        for c in use:
            v = r[c]
            if v < last:
                k = 3
                while k and d[k - 1] > v: d[k] = d[k - 1]; j[k] = j[k - 1]; k -= 1
                d[k] = v; j[k] = c; last = d[3]
        k = 0; first = second = 0.; t = 0
        for z in range(4):
            if j[z] >= 0 and f4(np.sqrt((float(p[j[z], 0]) - at[i, 0]) ** 2 + (float(p[j[z], 1]) - at[i, 1]) ** 2)) < far:
                if k == 0: t = j[z]; first = float(f4(np.sqrt(d[z])))
                elif k == 1: second = float(f4(np.sqrt(d[z])))
                k += 1
        if k and (k < 2 or first < share * second): a[n] = i; b[n] = t; n += 1
    return a[:n], b[:n]


@njit(**FAST)
def middle_(S, open_, pick, out):
    n, m = len(pick), S.shape[1]; B = 4096; v, t, c, o, r, k_ = np.empty(B, u1), np.empty(B, u1), np.empty(B, u1), np.empty(B, u1), np.empty(B, u1), np.empty(B, u1); r[:] = (n - 1) // 2; k_[:] = n
    for x0 in range(0, m, B):
        w = min(B, m - x0); v[:] = 0
        if open_ is not None:
            k_[:] = 0
            for k in pick:
                p = open_[k, x0:x0 + w]
                for x in range(w): k_[x] += p[x]
            for x in range(w): r[x] = (max(k_[x], u1(1)) - u1(1)) >> u1(1)
        for bit in (128, 64, 32, 16, 8, 4, 2, 1):                         # the value with that rank, bit by bit: sixteen pixels at a time, and no sorting
            h = u1(bit); c[:] = 0
            for x in range(w): t[x] = v[x] + h
            for k in pick:
                s = S[k, x0:x0 + w]
                if open_ is None:
                    for x in range(w): c[x] += u1(s[x] < t[x])
                else:
                    p = open_[k, x0:x0 + w]
                    for x in range(w): c[x] += u1(s[x] < t[x]) & p[x]
            for x in range(w): v[x] = t[x] if c[x] <= r[x] else v[x]
        c[:] = 0; o[:] = 255
        for k in pick:                                                    # an even number has two in the middle: the next one up
            s = S[k, x0:x0 + w]
            if open_ is None:
                for x in range(w): c[x] += u1(s[x] <= v[x]); o[x] = s[x] if (s[x] > v[x]) & (s[x] < o[x]) else o[x]
            else:
                p = open_[k, x0:x0 + w]
                for x in range(w): c[x] += u1(s[x] <= v[x]) & p[x]; o[x] = s[x] if (s[x] > v[x]) & (s[x] < o[x]) & (p[x] > 0) else o[x]
        for x in range(w): out[x0 + x] = u2(v[x]) + u2(o[x] if k_[x] % 2 == 0 and c[x] <= r[x] + 1 else v[x])


def middle(S, pick=None, open_=None):
    """np.median(S[pick], 0) of at most 255 uint8 pictures, as float32; open_ (uint8, 1 or 0, shaped like S): only over the pictures that lie open there, where at least one does"""
    pick = np.arange(len(S)) if pick is None else np.asarray(pick); out = np.empty(S[0].size, "uint16"); middle_(S.reshape(len(S), -1), None if open_ is None else open_.reshape(len(S), -1), pick, out); return (out * f4(.5)).reshape(S.shape[1:])


@njit(**FAST)
def soft(e, out):
    """cv2.GaussianBlur(s, (0, 0), 1.) of a float32 picture s [W, L] that lies in e [W + 8, L + 8] with its left and right edge already in place"""
    W, L = out.shape
    for y in range(4, W + 4):
        r = e[y]
        for x in range(L): r[x] = fma(r[x + 8], G4, fma(r[x + 7], G3, fma(r[x + 6], G2, fma(r[x + 5], G1, fma(r[x + 4], G0, fma(r[x + 3], G1, fma(r[x + 2], G2, fma(r[x + 1], G3, r[x] * G4))))))))
    for y in range(4): e[3 - y, :L] = e[5 + y, :L]; e[W + 4 + y, :L] = e[W + 2 - y, :L]
    for y in range(W):
        o = out[y]; r0, r1, r2, r3, r4, r5, r6, r7, r8 = e[y, :L], e[y + 1, :L], e[y + 2, :L], e[y + 3, :L], e[y + 4, :L], e[y + 5, :L], e[y + 6, :L], e[y + 7, :L], e[y + 8, :L]
        for x in range(L): o[x] = fma(r2[x] + r6[x], G2, fma(r3[x] + r5[x], G1, r4[x] * G0))       # two loops: with all nine rows in one the compiler gives up on doing four at a time
        for x in range(L): o[x] = fma(r0[x] + r8[x], G4, fma(r1[x] + r7[x], G3, o[x]))


@njit(**FAST)
def blocks(s, nb):
    """a strip [W, L] in nb blocks along the neck: (each [W * L / nb] less its mean, over its size + 60; the sizes)"""
    W, L = s.shape; k = L // nb; e, s_ = np.empty((W + 8, L + 8), f4), np.empty((W, L), f4); x, sd = np.empty((nb, W * k), f4), np.empty(nb, f4)
    for y in range(W):
        e[y + 4, 4:L + 4] = s[y]
        for i in range(4): e[y + 4, 3 - i] = s[y, 1 + i]; e[y + 4, L + 4 + i] = s[y, L - 2 - i]
    soft(e, s_)
    for i in range(nb):
        b = x[i]
        for y in range(W): b[y * k:y * k + k] = s_[y, i * k:i * k + k]
        m, aa = level(b); sd[i] = np.sqrt(aa); q = sd[i] + f4(60)
        for z in range(len(b)): b[z] = (b[z] - m) / q
    return x, sd


@njit(**FAST)
def alike_(x, y, sy):
    q = np.sort(np.array([total(3, x[i], y[i], 0, x.shape[1], f4(0), f4(1)) for i in range(len(sy)) if sy[i] > f4(90)], dtype=f4)); n = len(q); return total(1, q, q, n // 3, n, f4(0), f4(1)) / f4(n - n // 3) if n > 4 else f4(0)


def alike(x, y, sy):
    """how alike two strips are, block by block: the mean of the best two thirds (a hand hides the rest) of the blocks where the second shows something"""
    return f4(alike_(x, y, sy))


@njit(**FAST)
def fits(g, T, W, L, y, sy, best=-1., step=4):
    """alike(blocks(strip), (y, sy)) of g cut by every T [n, 3, 3] into a strip of W rows of L; -9 where it cannot reach the best so far any more: a strip is cut step blocks at a time, those that show most
    first, and a block not looked at yet can at most be its own size in y"""
    nb = len(sy); k = L // nb; hot = np.flatnonzero(sy > f4(90)); n = len(hot); o = np.zeros(len(T), f4)
    if n <= 4: return o
    most = np.array([np.sqrt(float(total(2, y[i], y[i], 0, y.shape[1], f4(0), f4(1)))) for i in range(nb)]); part = np.arange(0, nb, step); part = part[np.argsort(np.array([-most[a:a + step].sum() for a in part]))]
    wide = step * k + 8; e, s = np.empty((W + 8, wide), f4), np.empty((W, wide - 8), f4); X, Y, b = np.empty(wide, f4), np.empty(wide, f4), np.empty(W * k, f4); room = desk(wide); v = np.empty(nb, f4)
    for t in range(len(T)):
        seen = 0; can = most.copy()
        for a in part:
            x0, x1 = max(0, a * k - 4), min(L, (a + step) * k + 4); m = x1 - x0; lead = 4 - (a * k - x0)             # the blur wants four more on either side; at the ends of the strip they are mirrored
            for x in range(m): X[x] = x0 + x
            for r in range(W):
                Y[:] = r; row = e[r + 4]; look(g, T[t], X[:m], Y[:m], row[lead:lead + m], room)
                if a == 0:
                    for i in range(4): row[3 - i] = row[5 + i]
                if x1 == L:
                    z = lead + m
                    for i in range(4): row[z + i] = row[z - 2 - i]
            soft(e, s)
            for i in range(a, min(nb, a + step)):
                if sy[i] <= f4(90): continue
                for r in range(W): b[r * k:r * k + k] = s[r, (i - a) * k:(i - a + 1) * k]
                m_, aa = level(b); v[i] = total(3, b, y[i], 0, W * k, m_, f4(np.sqrt(aa)) + f4(60)); can[i] = v[i]
            seen += 1
            if seen < len(part) and np.sort(can[hot])[n // 3:].mean() < best - 1e-4: break
        else: q = np.sort(v[hot]); o[t] = total(1, q, q, n // 3, n, f4(0), f4(1)) / f4(n - n // 3); best = max(best, float(o[t])); continue
        o[t] = -9
    return o


LAB = np.float32([.5, 1.6, 1.6])                                         # light counts less than colour


@njit(**FAST)
def unlike(U, back, skin, out):
    """per pixel of a LAB picture U (uint8), in LAB's steps: np.linalg.norm(U - back, axis=2), and where skin (its colour, how wide around it) is given, times .25 + .75 * how much like skin it is"""
    a, b = f4(.5), f4(1.6)
    for y in range(U.shape[0]):
        for x in range(U.shape[1]):
            p, q, r = f4(U[y, x, 0]) * a, f4(U[y, x, 1]) * b, f4(U[y, x, 2]) * b; u, v, w = p - back[y, x, 0], q - back[y, x, 1], r - back[y, x, 2]; d = f4(np.sqrt(f4(f4(u * u + v * v) + w * w)))
            if len(skin): u, v, w = (p - skin[0, 0]) / skin[1, 0], (q - skin[0, 1]) / skin[1, 1], (r - skin[0, 2]) / skin[1, 2]; d *= f4(.25) + f4(.75) * f4(np.exp(f4(-.5) * (f4(u * u + v * v) + w * w)))
            out[y, x] = d


@njit(**FAST)
def through(Q, X, y, mx, my):
    """where the points (X[x], y[r, x]) of a strip lie in the picture: their places through Q, as cv2.remap wants them"""
    for r in range(y.shape[0]):
        for x in range(len(X)): z = Q[2, 0] * X[x] + Q[2, 1] * y[r, x] + Q[2, 2]; mx[r, x] = (Q[0, 0] * X[x] + Q[0, 1] * y[r, x] + Q[0, 2]) / z; my[r, x] = (Q[1, 0] * X[x] + Q[1, 1] * y[r, x] + Q[1, 2]) / z
