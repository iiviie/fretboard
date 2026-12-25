"""Compiled kernels for neck.py, eye.py and sharp.py. Each gives bit for bit what the plain numpy or OpenCV line it stands for gives (that line is named in its docstring), without the work nobody looks at.
The first run on a machine compiles them; after that they lie ready in __pycache__."""
import cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from llvmlite import ir
from numba import njit, types
from numba.core import cgutils
from numba.extending import intrinsic
FAST = dict(cache=True, nogil=True, error_model="numpy"); f4, f8, i4, u1, u2, i8 = np.float32, np.float64, np.int32, np.uint8, np.uint16, np.int64; I32, I64, V4, V8 = ir.IntType(32), ir.IntType(64), ir.VectorType(ir.FloatType(), 4), ir.VectorType(ir.FloatType(), 8)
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
    return a(a, a, a), lambda cx, bd, sig, args: bd.fma(*args)


@intrinsic
def away(tc, a):
    """the nearest whole number; from half way, the one further from 0"""
    return types.float32(types.float32), lambda cx, bd, sig, args: bd.call(bd.module.declare_intrinsic("llvm.round", [ir.FloatType()]), args)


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
            if j[z] >= 0 and f4(np.sqrt((f8(p[j[z], 0]) - at[i, 0]) ** 2 + (f8(p[j[z], 1]) - at[i, 1]) ** 2)) < far:
                if k == 0: t = j[z]; first = f8(f4(np.sqrt(d[z])))
                elif k == 1: second = f8(f4(np.sqrt(d[z])))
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


# --- cv2.findTransformECC -------------------------------------------------------------------------------------------
# The same steps in the same order and rounding, but one walk over the picture per round in place of some forty.

def vector(cx, bd, sig, args, k, V):
    """a way to the vectors V in the array that is argument k"""
    p = cx.make_array(sig.args[k])(cx, bd, args[k]).data; return lambda i: bd.bitcast(bd.gep(p, [i]), V.as_pointer())


@intrinsic
def dots(tc, a, i, b, j, step, n, out, o):
    """out[o + k] += cv::Mat::dot of a[i:i + n] and b[j + k * step:][:n] for k of 0..3; float32, n a multiple of 16 and at most 8192: each in four rows of four lanes"""
    def make(cx, bd, sig, args):
        A, B, O = vector(cx, bd, sig, args, 0, V4), vector(cx, bd, sig, args, 2, V4), vector(cx, bd, sig, args, 6, ir.DoubleType()); R = [[cgutils.alloca_once_value(bd, ir.Constant(V4, [0.] * 4)) for _ in range(4)] for _ in range(4)]; fused = cgutils.insert_pure_function(bd.module, ir.FunctionType(V4, [V4, V4, V4]), "llvm.fma.v4f32")
        with cgutils.for_range(bd, bd.sdiv(args[5], I64(16))) as lp:
            for l in range(4):
                at = bd.add(bd.mul(lp.index, I64(16)), I64(4 * l)); x = bd.load(A(bd.add(args[1], at)), align=4)
                for k in range(4): y = bd.load(B(bd.add(bd.add(args[3], at), bd.mul(args[4], I64(k)))), align=4); bd.store(bd.call(fused, [x, y, bd.load(R[k][l])]), R[k][l])
        for k in range(4): r = [bd.load(q) for q in R[k]]; v = bd.fadd(bd.fadd(bd.fadd(r[1], r[2]), r[3]), r[0]); e = [bd.extract_element(v, I32(q)) for q in range(4)]; q = O(bd.add(args[7], I64(k))); bd.store(bd.fadd(bd.load(q), bd.fpext(bd.fadd(bd.fadd(e[0], e[1]), bd.fadd(e[2], e[3])), ir.DoubleType())), q)
        return cx.get_dummy_value()
    return types.void(a, types.int64, b, types.int64, types.int64, types.int64, out, types.int64), make


@intrinsic
def squares(tc, a, i, n):
    """the sum of a[i:i + n] ** 2 in double, n a multiple of 16"""
    def make(cx, bd, sig, args):
        D = ir.VectorType(ir.DoubleType(), 4); A = vector(cx, bd, sig, args, 0, V4); R = [cgutils.alloca_once_value(bd, ir.Constant(D, [0.] * 4)) for _ in range(4)]
        with cgutils.for_range(bd, bd.sdiv(args[2], I64(16))) as lp:
            for k, r in enumerate(R): v = bd.fpext(bd.load(A(bd.add(args[1], bd.add(bd.mul(lp.index, I64(16)), I64(4 * k)))), align=4), D); bd.store(bd.fadd(bd.load(r), bd.fmul(v, v)), r)
        r = [bd.load(q) for q in R]; v = bd.fadd(bd.fadd(r[0], r[1]), bd.fadd(r[2], r[3])); e = [bd.extract_element(v, I32(k)) for k in range(4)]; return bd.fadd(bd.fadd(e[0], e[1]), bd.fadd(e[2], e[3]))
    return types.float64(a, types.int64, types.int64), make


@intrinsic
def blend(tc, a, j, l, s, t, out, x):
    """four numbers per place: out[x:x + 4] = those at a[j:], a[j + 4:] and, one row down, a[l:], a[l + 4:], mixed by s along and t across"""
    def make(cx, bd, sig, args):
        A, O = vector(cx, bd, sig, args, 0, V4), vector(cx, bd, sig, args, 5, V4); fused = cgutils.insert_pure_function(bd.module, ir.FunctionType(V4, [V4, V4, V4]), "llvm.fma.v4f32"); wide = lambda v: bd.shuffle_vector(bd.insert_element(ir.Constant(V4, ir.Undefined), v, I32(0)), ir.Constant(V4, ir.Undefined), ir.Constant(ir.VectorType(I32, 4), [0] * 4))
        mix = lambda u, v, w: bd.call(fused, [w, bd.fsub(v, u), u]); at = lambda i, k: bd.load(A(bd.add(i, I64(k))), align=4); s, t = wide(args[3]), wide(args[4]); bd.store(mix(mix(at(args[1], 0), at(args[1], 4), s), mix(at(args[2], 0), at(args[2], 4), s), t), O(args[6]), align=4); return cx.get_dummy_value()
    return types.void(a, types.int64, types.int64, types.float32, types.float32, out, types.int64), make


@njit(**FAST)
def inverse(A):
    """cv2.invert of float32 [8, 8]: zeros where there is none"""
    A = A.copy(); m = len(A); b = np.zeros((m, m), f4)
    for i in range(m): b[i, i] = 1
    for i in range(m):
        k = i
        for j in range(i + 1, m):
            if abs(A[j, i]) > abs(A[k, i]): k = j
        if not abs(A[k, i]) >= f4(1.1920929e-06): return np.zeros((m, m), f4)
        if k != i:
            for j in range(m): A[i, j], A[k, j] = A[k, j], A[i, j]; b[i, j], b[k, j] = b[k, j], b[i, j]
        d = f4(-1) / A[i, i]
        for j in range(i + 1, m):
            w = A[j, i] * d
            for k in range(i + 1, m): A[j, k] = fma(w, A[i, k], A[j, k])
            for k in range(m): b[j, k] = fma(w, b[i, k], b[j, k])
    for i in range(m - 1, -1, -1):
        for j in range(m):
            s = b[i, j]
            for k in range(i + 1, m): s = fma(-A[i, k], b[k, j], s)
            b[i, j] = s / A[i, i]
    return b


@njit(**FAST)
def eight(a, b):
    """cv::Mat::dot of eight numbers"""
    u, v, w, z = fma(f4(a[4]), b[4], f4(a[0]) * b[0]), fma(f4(a[5]), b[5], f4(a[1]) * b[1]), fma(f4(a[6]), b[6], f4(a[2]) * b[2]), fma(f4(a[7]), b[7], f4(a[3]) * b[3]); return f8((u + v) + (w + z))


@njit(**FAST)
def climb(T, I, K, M, count, eps):
    """T [H, W]: the template; I [H + 3, W + 3, 4]: the picture, its slopes along and across and nothing, K [H + 3, W + 3]: where it counts, both in a black frame, two wide above and on the left (place 0 stands for all that lies outside); M is changed in place. The correlation, or nan where OpenCV gives up"""
    H, W = T.shape; n = H * W; i_, k_, t_ = I.ravel(), K.ravel(), T.ravel(); iw, tz, on = np.empty(n, f4), np.empty(n, f4), np.empty(n, u1); G = np.empty((H, 3, W), f4); X, sx, sy, gx, gy = np.empty(W, f4), np.empty(W, f4), np.empty(W, f4), np.empty(W, f4), np.empty(W, f4)
    J, E = np.zeros((13, W), f4), np.empty((8, 8), f4); hess, corr, pe = np.zeros((8, 14)), np.zeros(4), np.zeros(8); at, to = np.empty(W, i4), np.empty(W, i4); four_ = np.empty(4 * W, f4); zero, one, w1, h1, wide = f4(0), f4(1), f4(W), f4(H), i4(W + 3); rho, last = -1., -eps; back = np.array([0, 3, 6, 1, 4, 7, 2, 5])
    for x in range(W): X[x] = x
    def slopes(y):
        """the eight ways to move, row y: how each changes the picture"""
        a, b, q = G[y, 0], G[y, 1], G[y, 2]; Y = f4(y)
        for x in range(W): J[0, x] = a[x] * X[x]; J[1, x] = b[x] * X[x]; J[2, x] = q[x] * X[x]
        for x in range(W): J[3, x] = a[x] * Y; J[4, x] = b[x] * Y; J[5, x] = q[x] * Y
        for x in range(W): J[6, x] = a[x]; J[7, x] = b[x]
    for _ in range(count):
        if not abs(rho - last) >= eps: break
        a, b, c, d, e, f, p, q, r = M[0, 0], M[0, 1], M[0, 2], M[1, 0], M[1, 1], M[1, 2], M[2, 0], M[2, 1], M[2, 2]
        for y in range(H):
            Y = f4(y); ya, yd, yp, y1, yb, ye = fma(b, Y, c), fma(e, Y, f), fma(q, Y, r), fma(q, Y, one), Y * -b, Y * -e; o = y * W; w, g0, g1, g2 = iw[o:o + W], G[y, 0], G[y, 1], G[y, 2]
            for x in range(W): z = fma(p, X[x], yp); u, v = fma(a, X[x], ya), fma(d, X[x], yd); sx[x] = u / z; sy[x] = v / z; z = one / z; gx[x] = away(u * z); gy[x] = away(v * z)      # where it counts is a picture of whole numbers, which OpenCV cuts by other rules
            for x in range(W): to[x] = i4(i4(i4(gy[x]) + i4(2)) * wide) + i4(i4(gx[x]) + i4(2)) if (gx[x] >= zero) & (gx[x] < w1) & (gy[x] >= zero) & (gy[x] < h1) else i4(0)
            for x in range(W): u, v = np.floor(sx[x]), np.floor(sy[x]); at[x] = i4(i4(i4(v) + i4(2)) * wide) + i4(i4(u) + i4(2)) if (u >= -one) & (u < w1) & (v >= -one) & (v < h1) else i4(0)
            for x in range(W): sx[x] -= np.floor(sx[x]); sy[x] -= np.floor(sy[x])
            for x in range(W): sx[x] = sx[x] if at[x] else zero
            for x in range(W): sy[x] = sy[x] if at[x] else zero
            for x in range(W): j = i8(at[x]); blend(i_, 4 * j, 4 * (j + wide), sx[x], sy[x], four_, 4 * x)
            for x in range(W): w[x] = four_[4 * x]; gx[x] = four_[4 * x + 1]; gy[x] = four_[4 * x + 2]
            for x in range(W): on[o + x] = k_[i8(to[x])]
            for x in range(W): z = fma(X[x], p, y1); u, v = (fma(X[x], -a, yb) - c) / z, (fma(X[x], -d, ye) - f) / z; k, l = gx[x] / z, gy[x] / z; g0[x] = k; g1[x] = l; g2[x] = u * k + v * l
        s0 = s1 = q0 = q1 = 0.; m = 0
        for i in range(n):
            if on[i]: u, v = f8(iw[i]), f8(t_[i]); s0 += u; q0 += u * u; s1 += v; q1 += v * v; m += 1
        z = 1 / m if m else 0.; m0, m1 = s0 * z, s1 * z; v0, v1 = np.sqrt(max(fma(q0, z, -(m0 * m0)), 0.)), np.sqrt(max(fma(q1, z, -(m1 * m1)), 0.)); n0, n1 = np.sqrt(m * (v0 * v0)), np.sqrt(m * (v1 * v1)); c0, c1 = f4(m0), f4(m1)
        for i in range(n): iw[i] = iw[i] - c0 if on[i] else iw[i]; tz[i] = t_[i] - c1 if on[i] else zero
        hess[:] = 0; corr[:] = 0; h_, j_ = hess.ravel(), J.ravel()
        for i in range(0, n, 8192): dots(tz, i, iw, i, 0, min(8192, n - i), corr, 0)
        for y in range(H):
            slopes(y); J[8] = iw[y * W:y * W + W]; J[9] = tz[y * W:y * W + W]
            for i in range(8):
                hess[i, i] += squares(j_, i * W, W)
                for j in range(i + 1, 10, 4): dots(j_, i * W, j_, j * W, W, W, h_, i * 14 + j)
        for i in range(8):
            hess[i, i] = np.sqrt(hess[i, i]) ** 2
            for j in range(i, 8): E[i, j] = E[j, i] = hess[i, j]
        V = inverse(E); last = rho; rho = corr[0] / (n0 * n1)
        if np.isnan(rho): return np.nan
        up = np.zeros(8, f4)
        for i in range(8):
            s = 0.
            for j in range(8): s += f8(V[i, j]) * f8(f4(hess[j, 8]))
            up[i] = s
        s, z = eight(hess[:, 8], up), eight(hess[:, 9], up)
        if not corr[0] - z > 0: return np.nan
        k = f4((n0 * n0 - s) / (corr[0] - z)); pe[:] = 0
        for i in range(n): tz[i] = fma(tz[i], k, -iw[i])
        for y in range(H):
            slopes(y)
            for i in (0, 4): dots(tz, y * W, j_, i * W, W, W, pe, i)
        for i in range(8):
            s = 0.
            for j in range(8): s += f8(V[i, j]) * f8(f4(pe[j]))
            M[back[i] // 3, back[i] % 3] += f4(s)
    return rho


def ecc(T, I, M, count, eps, mask=None):
    """cv2.findTransformECC(template, I, M, MOTION_HOMOGRAPHY, (EPS | COUNT, count, eps), mask, 5) for float32 pictures a multiple of 16 wide; T: the template, already through cv2.GaussianBlur(template, (5, 5), 0).
    (correlation, M), or None where OpenCV raises an error"""
    H, W = I.shape; I = cv2.GaussianBlur(I, (5, 5), 0); k = np.float32([[-.5, 0, .5]]); x, y = cv2.filter2D(I, -1, k), cv2.filter2D(I, -1, k.T); K = np.zeros((H + 3, W + 3), "uint8"); J = np.zeros((H + 3, W + 3, 4), "float32"); K[2:-1, 2:-1] = 1
    if mask is not None: K[2:-1, 2:-1] = np.rint(cv2.GaussianBlur((mask > 0).astype("float32"), (5, 5), 0) * f4(.5 / .95)); on = K[2:-1, 2:-1].astype("float32"); x *= on; y *= on
    for c, z in enumerate((I, x, y)): J[2:-1, 2:-1, c] = z
    M = np.array(M, "float32"); r = climb(T, J, K, M, count, eps); return None if np.isnan(r) else (r, M)
