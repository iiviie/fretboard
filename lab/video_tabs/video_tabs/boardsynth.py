"""Pictures of guitars whose fretboard is known at every pixel: what boardnet.py learns from. Drawn on the fly, nothing stored.

A guitar is drawn once from above, in millimetres (the board fine, the strings on their own sheet above it, body and headstock coarser),
and then seen some forty times by random cameras. Hands and players are chains of rounded limbs in the same millimetres, so fingers
really wrap round the neck and cover what they should. Behind it: photographs (a folder) or generated rooms; over it: captions.

    from video_tabs.boardsynth import Synth
    s = Synth(seed=0, photos="/content/bg")          # one per worker process
    img, lab = s.sample()                             # [512, 512, 4] uint8 RGB and where a caption lies, [8, 128, 128] float16, see CHANNELS

Light, colour, noise, blur and video damage are cheaper on the graphics card: train_board.py adds them (`dirty`).

    python -m video_tabs.boardsynth photos DIR N      # N Open Images photographs (CC BY 2.0) without string instruments, for backgrounds
    python -m video_tabs.boardsynth look OUT.jpg [N]  # a sheet of samples, labels drawn on them
    python -m video_tabs.boardsynth time              # ms per sample

Frames: board millimetres X from the nut to the bridge, Y from the low E side to the high e side, Z up out of the board. Fret n is at
scale * (1 - 2^(-n/12)). Pixels: x right, y down, the centre of the first pixel is (0, 0)."""
import glob, math, os, sys, time, cv2, numpy as np
from numba import njit

SIZE, STEP = int(os.environ.get("BOARD_SIZE", 512)), 4     # model input (256: four times as fast, for trying things out), and label cells of 4 x 4 pixels
CHANNELS = ("mask", "fret", "across", "wire", "inlay", "nut", "seen", "skip")
# mask: share of the cell that is fingerboard, covered or not. fret: 0 at the nut, 12 at half the string (s = 1 - 2^(-fret/12)).
# across: 0 at the low E edge, 1 at the high e edge. wire, inlay, nut: heat, only where not covered. seen: not covered. skip: not to be judged
SKIN = np.float32([[196, 212, 238], [172, 192, 226], [150, 176, 218], [128, 158, 208], [104, 136, 190], [82, 112, 166], [62, 86, 134], [46, 64, 102], [34, 46, 76]])   # BGR
MARKS = (3, 5, 7, 9, 12, 15, 17, 19, 21, 24)


# --- small tools ----------------------------------------------------------------------------------------------------

def pick(r, opts):
    """one of {thing: weight}"""
    k = list(opts); w = np.array([opts[x] for x in k], float); return k[int(r.choice(len(k), p=w / w.sum()))]


def noise(r, h, w, sy, sx, mode=cv2.INTER_CUBIC):
    """smooth noise, about -1..1, with blobs sy x sx pixels large"""
    return cv2.resize(r.standard_normal((max(2, int(h / sy) + 2), max(2, int(w / sx) + 2)), "float32"), (w, h), interpolation=mode) * .7


def rgb(r, dark=.0, light=1., sat=1.):
    """a random paint, BGR 0..255"""
    h, s, v = r.uniform(0, 180), r.beta(1.2, 1.2) * 255 * sat, r.uniform(dark, light) * 255
    return cv2.cvtColor(np.uint8([[[h, min(255, s), v]]]), cv2.COLOR_HSV2BGR)[0, 0].astype("float32")


def smooth(P, rounds=3):
    """corners cut off: a guitar's outline from a few points"""
    P = np.asarray(P, "float32")
    for _ in range(rounds): Q = np.roll(P, -1, 0); P = np.stack([.75 * P + .25 * Q, .25 * P + .75 * Q], 1).reshape(-1, 2)
    return P


def poly(im, P, c, k=1., o=(0, 0)):
    cv2.fillPoly(im, [np.round((np.asarray(P, float) - o) * k * 16).astype("int32")], c, cv2.LINE_AA, 4)


def line(im, P, c, t, closed=False):
    cv2.polylines(im, [np.round(np.asarray(P, float) * 16).astype("int32")], closed, c, max(1, int(round(t))), cv2.LINE_AA, 4)


def lay(im, m, c):
    """paint colour (or picture) c on float image im through mask m (0..255 or 0..1), only where the mask is"""
    c = np.asarray(c, "float32")
    if m.dtype == np.uint8:
        x, y, w, h = cv2.boundingRect(m)
        if not w: return
        q = slice(y, y + h), slice(x, x + w); im, m, c = im[q], m[q].astype("float32") / 255, c[q] if c.ndim == 3 else c
    im += m[..., None] * (c - im)


# --- the guitar, from above ------------------------------------------------------------------------------------------

BODIES = {   # millimetres from the nut (x) and from the middle (y, minus is the low E side); the bridge is at 648
    "strat": [(480, -30), (464, -62), (432, -96), (398, -124), (394, -142), (424, -153), (490, -149), (560, -136), (620, -131), (690, -146), (760, -165), (830, -152), (874, -92), (884, 0), (874, 95), (830, 155), (760, 166), (690, 146), (630, 129), (570, 129), (510, 139), (455, 139), (427, 122), (430, 103), (456, 74), (480, 42)],
    "tele": [(478, -30), (471, -72), (464, -122), (484, -151), (542, -152), (612, -138), (690, -150), (770, -166), (840, -142), (878, -72), (884, 0), (877, 80), (840, 146), (770, 166), (690, 149), (620, 131), (560, 136), (500, 143), (450, 133), (430, 110), (441, 91), (464, 69), (478, 40)],
    "lp": [(405, -30), (398, -75), (400, -118), (430, -140), (500, -142), (570, -128), (640, -132), (720, -160), (800, -165), (856, -112), (868, 0), (856, 112), (800, 165), (720, 160), (640, 132), (570, 128), (510, 138), (452, 136), (418, 118), (414, 98), (440, 80), (470, 60), (474, 36)],
    "sg": [(470, -30), (452, -52), (400, -78), (372, -108), (384, -128), (450, -140), (540, -132), (620, -126), (720, -158), (800, -166), (852, -112), (862, 0), (852, 112), (800, 166), (720, 158), (620, 126), (540, 132), (450, 140), (384, 128), (372, 108), (400, 78), (452, 52), (470, 30)],
    "super": [(500, -34), (478, -58), (430, -88), (372, -128), (366, -146), (410, -150), (490, -140), (570, -124), (630, -120), (700, -140), (770, -158), (835, -148), (872, -90), (880, 0), (874, 92), (835, 152), (770, 160), (700, 140), (630, 119), (570, 120), (500, 134), (430, 146), (398, 138), (410, 118), (452, 88), (494, 50)],
    "offset": [(480, -30), (466, -64), (430, -100), (402, -124), (398, -142), (440, -152), (520, -146), (590, -128), (660, -132), (750, -158), (850, -168), (905, -120), (915, -20), (890, 80), (840, 150), (760, 166), (680, 152), (610, 130), (540, 130), (480, 142), (432, 134), (422, 112), (452, 76), (480, 42)],
    "vee": [(470, -34), (520, -62), (880, -222), (918, -204), (800, -30), (772, 0), (800, 30), (918, 204), (880, 222), (520, 62), (470, 34)],
    "acoustic": [(360, -30), (352, -90), (368, -132), (430, -146), (510, -134), (560, -128), (630, -148), (720, -192), (800, -190), (850, -110), (858, 0), (850, 110), (800, 190), (720, 192), (630, 148), (560, 128), (510, 134), (430, 146), (368, 132), (352, 90), (360, 30)]}
HEADS = {    # as if the nut were at 0: x is minus towards the tip; the tuners' line follows
    "fender": ([(0, -21), (-26, -28), (-44, -48), (-150, -60), (-186, -58), (-196, -38), (-184, -16), (-160, 4), (-120, 14), (-60, 24), (-26, 25), (0, 21)], [(-42, -30), (-168, -44)], None),
    "pointed": ([(0, -21), (-34, -32), (-60, -46), (-190, -86), (-214, -78), (-150, -10), (-60, 24), (-26, 26), (0, 21)], [(-44, -28), (-178, -66)], None),
    "gibson": ([(0, -21), (-18, -34), (-46, -42), (-140, -48), (-172, -42), (-166, -20), (-176, 0), (-166, 20), (-172, 42), (-140, 48), (-46, 42), (-18, 34), (0, 21)], [(-48, -28), (-130, -32)], [(-48, 28), (-130, 32)]),
    "open": ([(0, -21), (-30, -36), (-120, -40), (-176, -46), (-184, -24), (-170, 0), (-184, 24), (-176, 46), (-120, 40), (-30, 36), (0, 21)], [(-44, -26), (-138, -28)], [(-44, 26), (-138, 28)]),
    "none": ([(0, -22), (-26, -24), (-32, 0), (-26, 24), (0, 22)], None, None)}
WOODS = dict(rosewood=((52, 66, 100), (24, 32, 52)), ebony=((38, 39, 44), (20, 20, 24)), maple=((140, 192, 226), (110, 160, 204)), lacquer=((88, 158, 222), (62, 128, 198)), roasted=((66, 116, 178), (42, 82, 140)), ferro=((64, 88, 134), (36, 54, 90)))


class Guitar:
    """one instrument drawn from above: `board` (4 px/mm), `strings` (4 px/mm) and `base` (2 px/mm: body, headstock), each a stack of ever smaller copies"""
    KB, KS = 4., 2.

    def __init__(s, r):
        s.acoustic = r.random() < .1; s.scale = float(pick(r, {648: 6, 628: 3, 610: .5, 635: .7, 670: .4, 686: .3})) + r.normal() * 2; s.kind = "acoustic" if s.acoustic else pick(r, dict(strat=4, tele=2, lp=2, sg=.7, super=3, offset=1, vee=.5))
        s.nf = int(pick(r, {19: 1, 20: 4, 21: .5}) if s.acoustic else pick(r, dict(strat={21: 2, 22: 3}, tele={21: 1, 22: 3}, lp={22: 1}, sg={22: 2, 24: 1}, super={22: 1, 24: 4, 23: .1}, offset={21: 1, 22: 2, 24: .3}, vee={22: 1, 24: 1})[s.kind])); s.ns = 7 if r.random() < .06 else 6
        extra = 6.5 * (s.ns - 6); s.w0 = r.uniform(41, 45) + extra; s.w22 = r.uniform(54.5, 58.5) + extra * 1.3; s.X = lambda n: s.scale * (1 - 2. ** (-np.asarray(n, float) / 12)); s.end = float(s.X(s.nf)) + r.uniform(3, 13)
        s.radius = r.uniform(180, 420); s.high = r.uniform(4, 9)          # how far the body's top lies below the board
        s.wood = pick(r, dict(rosewood=4.5, ebony=2.2, maple=1.8, lacquer=1.1, roasted=1.2, ferro=1.3, paint=.35)); s.metal = np.float32(pick(r, {(205, 206, 208): 6, (150, 192, 214): 1.2, (120, 124, 130): 1.4, (60, 62, 66): .3})); s.light = r.uniform(-.8, .8)
        c = rgb(r, .0, 1.); s.neckwood = np.float32(pick(r, {(110, 165, 210): 4, (70, 110, 170): 2, (45, 60, 95): 2, tuple(c.tolist()): 1.5, (25, 25, 28): 1.5})); s.dead = r.random() < .5
        s.marks = []; s.draw_board(r); s.draw_strings(r); s.draw_base(r)

    def width(s, x): return s.w0 + (s.w22 - s.w0) * np.asarray(x) / (.7194 * s.scale)

    def draw_board(s, r):
        k = s.KB; s.bo = o = np.float32([-9, -s.w22 / 2 - 4]); W, H = int((s.end + 13) * k), int((s.w22 + 8) * k); x, y = np.arange(W, dtype="float32") / k + o[0], np.arange(H, dtype="float32") / k + o[1]
        a, b = (np.float32(c) for c in WOODS[s.wood]) if s.wood != "paint" else (rgb(r), rgb(r) * .8); t = np.clip(.5 + .55 * noise(r, H, W, 3, 260) + .35 * noise(r, H, W, 1.6, 90) + .3 * noise(r, H, W, 40, 300), 0, 1)[..., None] ** r.uniform(.7, 1.6)
        im = (b + (a - b) * t) * r.uniform(.75, 1.25)
        if s.wood in ("rosewood", "ferro", "ebony"): im *= 1 - .45 * (noise(r, H, W, 1.1, 40) > r.uniform(.9, 1.6))[..., None]                                       # pores
        half = s.width(x) / 2; edge = half[None] - np.abs(y)[:, None]                                    # mm inside the edge
        if r.random() < .3: c = np.float32(pick(r, {(215, 235, 240): 4, (170, 215, 230): 2, (20, 20, 22): .6})); lay(im, np.clip((r.uniform(1.4, 2.2) - edge) * k + .5, 0, 1), c)        # binding
        s.draw_inlays(r, im, x, y)
        wide = r.uniform(1.9, 2.9); shade = r.uniform(.25, .75); side = r.choice([-1, 1]); amb, dif, spe, at = r.uniform(.25, .6), r.uniform(.3, .75), r.uniform(.0, 1.1) ** 1.5, s.light * r.uniform(.5, 1); wear = noise(r, 1, H, 1, 60)[0]; dark = r.random() < .12
        self_end = np.clip((edge - r.uniform(.0, .8)) * k + .5, 0, 1); glow = 1 + r.uniform(0, .5) * noise(r, 1, H, 1, 45)[0]
        for n in range(1, s.nf + 1):
            c = float(s.X(n)); i = np.flatnonzero(np.abs(x - c) < wide / 2 + 2.2); u = (x[i] - c) / (wide / 2); up = np.sqrt(np.clip(1 - u * u, 0, 1)); m = np.clip((1 - np.abs(u)) * wide / 2 * k + .5, 0, 1)
            sh = np.clip(1 - np.abs(x[i] - c - side * (wide / 2 + .5)) / 1.3, 0, 1) * shade * (1 - m); im[:, i] *= 1 - (sh[None] * self_end[:, i])[..., None]
            v = (amb + dif * (up * .8 + u * s.light)) * r.normal(1, .1); v = v[None] * glow[:, None]; v = v + spe * np.exp(-((u - at) / .28) ** 2)[None] * np.clip(.6 + wear * .8 + .5 * noise(r, 1, H, 1, 30)[0], 0, 1.4)[:, None]
            if dark: v = v * .35
            a_ = (m[None] * self_end[:, i])[..., None]; im[:, i] += a_ * (v[..., None] * s.metal - im[:, i])
        # nut, or what stands there
        c = np.float32(pick(r, {(205, 226, 236): 5, (35, 35, 38): 2, (190, 192, 195): 1, (150, 200, 220): 1})) * r.uniform(.8, 1.1); s.nutwide = nw = r.uniform(3, 5.5); m = np.clip((np.minimum(x + nw, .15 - x)) * k + .5, 0, 1)[None] * np.clip((s.w0 / 2 + r.uniform(-.7, .4) - np.abs(y)) * k + .5, 0, 1)[:, None]; lay(im, m, c * (1 + .12 * noise(r, H, W, 9, 9))[..., None]); i = np.flatnonzero((x > .1) & (x < 1.4)); im[:, i] *= 1 - .4 * (1.4 - x[i])[None, :, None] / 1.3
        if r.random() < .5:                                                                              # lacquer or a lamp: broad gleams along the board
            for _ in range(r.integers(1, 4)): g = np.exp(-((x - r.uniform(0, s.end)) / r.uniform(12, 90)) ** 2)[None] * np.exp(-((y - r.uniform(-25, 25)) / r.uniform(6, 60)) ** 2)[:, None]; im += g[..., None] * r.uniform(10, 110) * np.float32([1, 1, 1])
        A = np.clip(edge * k + .5, 0, 1) * np.clip((x + nw) * k + .5, 0, 1) * np.clip((s.end - x) * k + .5, 0, 1); im *= (1 - .35 * np.clip(1 - edge / 1.6, 0, 1))[..., None]; s.board = pyramid(im, A)

    def draw_inlays(s, r, im, x, y):
        light = s.wood in ("maple", "lacquer", "paint"); k = s.KB; H, W = im.shape[:2]; o = s.bo; mid = lambda n: float(s.X(n - 1) + s.X(n)) / 2; cell = lambda n: float(s.X(n) - s.X(n - 1)); w = lambda n: float(s.width(mid(n)))
        kind = pick(r, dict(dots=7, small=1.1, block=1.1, trap=1.0, fin=.7, bird=.7, vine=.35, none=.7, only12=.35, fancy=.6) if not light else dict(dots=9, small=.6, block=.5, bird=.4, none=.5, fancy=.3)); s.inlays = kind
        c = np.float32(pick(r, {(22, 22, 25): 6, (90, 70, 60): .5, (60, 90, 120): .6} if light else {(225, 228, 230): 5, (190, 215, 226): 3, (165, 180, 170): 2, (120, 170, 190): .8, (110, 235, 170): .35, (200, 160, 60): .2, (60, 60, 210): .15})); m = np.zeros((H, W), "uint8"); P = lambda X, Y: ((X - o[0]) * k, (Y - o[1]) * k)
        rad = r.uniform(2.4, 4.0); two = r.uniform(.19, .29); beside = r.random() < .06; off = -1 if r.random() < .85 else 1; b0, b1 = r.uniform(.5, .8), r.uniform(.5, .88); figs = [smooth(r.uniform(-1, 1, (r.integers(4, 8), 2)) * (1, .8), 1) for _ in range(10)]; first = 1 if kind == "block" and r.random() < .4 else 3
        for j, n in enumerate(n for n in ((1,) if first == 1 else ()) + MARKS if n <= s.nf):
            X, Y, C = mid(n), 0., cell(n); two_ = n in (12, 24)
            if kind == "vine" or kind == "none" or (kind == "only12" and n != 12): continue
            if kind in ("dots", "small", "only12"):
                q = rad if kind != "small" else rad * .7; q = min(q, C * .33); spots = [(X, 0.)]
                if two_: spots = [(X, -two * w(n)), (X, two * w(n))] if not beside else [(X - C * .2, 0.), (X + C * .2, 0.)]
                if kind == "small": e = off * (w(n) / 2 - 6.5); spots = [(X, e)] if not two_ else [(X, e), (X, e - off * 9)]
                for a, b in spots: cv2.circle(m, tuple(int(round(v * 16)) for v in P(a, b)), int(q * k * 16), 255, -1, cv2.LINE_AA, 4); s.marks.append((n, a, b, q))
                continue
            if kind == "block": h = w(n) * b1 / 2; d = C * b0 / 2; Q = [(X - d, -h), (X + d, -h), (X + d, h), (X - d, h)]
            elif kind == "trap": h = w(n) * b1 / 2; d = C * b0 / 2; Q = [(X - d, -h), (X + d, -h * .72), (X + d, h * .72), (X - d, h)]
            elif kind == "fin": h = w(n) * .42; d = C * .4; Q = [(X - d, h * off), (X + d, h * off), (X + d, -h * off)]
            else: q = min(C * .42, w(n) * .4) * (1.15 if two_ else 1); Q = figs[j % 10 if kind == "bird" else 0] * q + (X, 0)
            if kind == "block" and two_ and beside: Q = [(X - d, -h), (X + d, -h), (X + d, -h * .2), (X - d, -h * .2)]; poly(m, np.float32(Q) * (1, -1), 255, k, o)
            poly(m, Q, 255, k, o); s.marks.append((n, X, 0., min(8., C * .4)))
        if kind == "vine":
            t = np.linspace(8, s.end - 10, 90); f = r.uniform(.03, .06); yy = np.sin(t * f + r.uniform(0, 6)) * 11 * (1 + .3 * np.sin(t * .021)); line(m, np.stack(P(t, yy), 1), 255, 1.2 * k)
            for i in range(3, 88, 3): a = r.uniform(0, 6.3); q = r.uniform(3, 6.5); L = np.stack([np.cos(np.linspace(0, 6.28, 12)) * q, np.sin(np.linspace(0, 6.28, 12)) * q * .45], 1) @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]); poly(m, L + (t[i] + r.normal() * 3, yy[i] + r.choice([-6, 6])), 255, k, o)
        if m.any(): lay(im, m, c * (1 + r.uniform(0, .25) * noise(r, H, W, 14, 14))[..., None])

    def draw_strings(s, r):
        k = s.KB; s.so = np.float32([-3, -s.w22 / 2 - 3]); W, H = int((s.scale + 5) * k), int((s.w22 + 6) * k); im, al = np.zeros((H, W, 3), "float32"), np.zeros((H, W), "float32"); s.a0, s.a1 = (s.w0 - r.uniform(6, 8.5)) / 2, (r.uniform(51, 54) + 9 * (s.ns - 6)) / 2
        heavy = r.uniform(.9, 1.25); gauge = np.array([1.5, 1.17, .92, .68, .44, .34, .26][7 - s.ns:]) * heavy; bronze = s.acoustic and r.random() < .7; steel = np.float32((205, 206, 208)) * r.uniform(.55, 1.05); rusty = np.float32((110, 155, 200)) * r.uniform(.7, 1.05)
        s.gauge = gauge; s.gone = r.random() < .02
        for i, g in enumerate(gauge):
            f = i / (s.ns - 1) * 2 - 1; m = np.zeros((H, W), "uint8"); wound = i < s.ns - 3; Q = np.float32([[0, f * s.a0], [s.scale, f * s.a1]]); Q = (Q - s.so) * k; d = max(1., g * k); line(m, Q, 255, d); m = m.astype("float32") / 255 * min(1, g * k / max(1, round(d)))
            sheen = np.clip(r.uniform(.45, .9) + .45 * noise(r, 1, W, 1, r.uniform(40, 200))[0], .15, 1.6); c = (rusty if bronze and wound else steel) * (r.uniform(.6, .85) if wound else 1.); keep = m > al; col = c * sheen[None, :, None]
            if d >= 2: core = np.zeros((H, W), "uint8"); line(core, Q - (0, d * .15 * np.sign(s.light)), 255, d * .4); col = col * (.55 + .75 * core.astype("float32")[..., None] / 255)
            im = np.where(keep[..., None], col, im); al = np.maximum(al, m)
        s.string = pyramid(im, al)

    def draw_base(s, r):
        k = s.KS; sh = 648 / s.scale; ax = lambda P: np.float32([(x / 648 * s.scale if x > 0 else x, y) for x, y in P]); B = ax(BODIES[s.kind]) + r.normal(0, 3, (len(BODIES[s.kind]), 2)); B[:, 1] *= r.uniform(.95, 1.06)
        if s.kind in ("super", "sg", "strat") and s.nf == 24: B[:, 0] += np.where(np.abs(B[:, 1]) < 60, 14, 0) * (B[:, 0] < 520)
        s.body = B = smooth(B, 3 if s.kind != "vee" else 1); lo, hi = B.min(0), B.max(0); hk = "open" if s.acoustic and r.random() < .5 else "gibson" if s.acoustic else pick(r, dict(strat=dict(fender=9, pointed=.5), tele=dict(fender=9), lp=dict(gibson=9), sg=dict(gibson=1), super=dict(pointed=5, fender=3, none=.7, gibson=.7), offset=dict(fender=9), vee=dict(pointed=1, gibson=1))[s.kind])
        Q, t1, t2 = HEADS[hk]; Q = np.float32(Q); Q = Q + (Q[:, :1] < -3) * r.normal(0, 2.5, Q.shape); flip = -1 if hk in ("pointed", "fender") and r.random() < .13 else 1; Q[:, 1] = Q[:, 1] * flip * np.where(np.abs(Q[:, 0]) < 3, s.w0 / 42, max(1, s.w0 / 44)); s.headstock = Q = smooth(Q, 2) - (2., 0)
        s.o = o = np.float32([Q[:, 0].min() - 14, min(lo[1], Q[:, 1].min()) - 14]); W, H = int((hi[0] + 8 - o[0]) * k), int((max(hi[1], Q[:, 1].max()) + 14 - o[1]) * k); im = np.zeros((H, W, 3), "float32"); A = np.zeros((H, W), "uint8"); T = lambda P: (np.asarray(P, "float32") - o) * k
        x, y = np.arange(W, dtype="float32") / k + o[0], np.arange(H, dtype="float32") / k + o[1]
        # body
        mb = np.zeros((H, W), "uint8"); poly(mb, B, 255, k, o); fin = "wood" if s.acoustic else pick(r, dict(solid=5, burst=2, wood=1.4, flame=1)); main = rgb(r, .0, 1.) if r.random() < .55 else np.float32(pick(r, {(16, 16, 18): 4, (225, 232, 236): 2.5, (30, 25, 170): 1.5, (190, 205, 140): .7}))
        if fin == "wood": main = np.float32(pick(r, {(120, 175, 215): 4, (60, 95, 150): 2, (35, 50, 85): 1}))
        col = np.tile(main, (H, W, 1)).astype("float32"); dist = cv2.distanceTransform((mb > 127).astype("uint8"), cv2.DIST_L2, 3) / k
        if fin != "solid": col *= (1 + .16 * noise(r, H, W, 3, 150))[..., None]
        if fin == "flame": col *= (1 + .2 * noise(r, H, W, 120, 5))[..., None]
        if fin == "burst" or (fin == "flame" and r.random() < .6): inner = np.float32(pick(r, {(60, 150, 225): 3, (40, 90, 200): 1, tuple(rgb(r, .4).tolist()): 1})); b = np.clip((dist - r.uniform(4, 16)) / r.uniform(18, 60), 0, 1)[..., None]; col = inner * b + np.float32(pick(r, {(14, 16, 24): 3, (20, 25, 90): 1})) * (1 - b)
        s.side = col[mb > 127][:1].mean(0) * .6 if fin == "solid" else np.float32((30, 40, 70)); col *= (1 - .45 * np.clip(1 - dist / 5, 0, 1))[..., None]; hx, hy = r.normal(0, 1, 2); g = cv2.GaussianBlur((np.clip(1 - np.abs(dist - 5) / 3, 0, 1) * np.clip(hx * (x[None] - 640) / 150 + hy * y[:, None] / 120, 0, 1)).astype("float32"), (0, 0), 2); col += g[..., None] * r.uniform(0, 130)
        for _ in range(r.integers(0, 4)): cx, cy, q = r.uniform(400, 880), r.uniform(-150, 150), r.uniform(15, 90); col += (np.exp(-((x - cx) / q) ** 2)[None] * np.exp(-((y - cy) / (q * r.uniform(.3, 1))) ** 2)[:, None])[..., None] * r.uniform(10, 120)     # gleams
        bind = r.random() < (.8 if s.kind in ("lp", "acoustic") else .15)
        if bind: lay(col, np.clip(3 - dist, 0, 1), (200, 225, 232))
        lay(im, mb, col); A = np.maximum(A, mb); br = s.scale; S = lambda X: ((X - o[0]) * k); hard = np.float32(pick(r, {(200, 202, 206): 5, (110, 180, 215): 1.3, (40, 40, 43): 1.6}))
        def blob(P, c, up=.0):
            m = np.zeros((H, W), "uint8"); poly(m, P, 255, k, o); m = cv2.bitwise_and(m, mb); lay(im, np.roll(m, (3, 3), (0, 1)) // 3, (0, 0, 0)); lay(im, m, np.float32(c) * r.uniform(.9, 1.1)); return m
        rect = lambda X, Y, a, b, turn=0.: np.float32([(X + dx * np.cos(turn) - dy * np.sin(turn), Y + dx * np.sin(turn) + dy * np.cos(turn)) for dx, dy in ((-a / 2, -b / 2), (a / 2, -b / 2), (a / 2, b / 2), (-a / 2, b / 2))])
        if s.acoustic:
            c = r.uniform(498, 512) / 648 * s.scale; t = np.linspace(0, 2 * np.pi, 40); blob(np.stack([c + 58 * np.cos(t), 58 * np.sin(t)], 1), (60, 80, 110)); blob(np.stack([c + 50 * np.cos(t), 50 * np.sin(t)], 1), (12, 14, 18)); blob(rect(br + 4, 0, 26, 155), (28, 34, 52)); blob(rect(br, 0, 3, 74), (215, 230, 235))
            if r.random() < .6: blob(smooth([(c - 20, 52), (c + 40, 40), (c + 95, 60), (c + 100, 110), (c + 40, 105), (c - 5, 80)]), (20, 22, 30))
        else:
            if s.kind in ("strat", "tele", "offset") and r.random() < .85 or r.random() < .12:
                p = np.float32(pick(r, {(222, 230, 232): 4, (24, 24, 26): 3, (28, 42, 96): 1.6, (190, 215, 195): 1})); P = dict(tele=[(484, -36), (560, -34), (625, -36), (632, 40), (640, 96), (600, 118), (520, 124), (462, 112), (470, 80), (484, 40)]).get(s.kind, [(486, -34), (470, -70), (448, -108), (480, -124), (560, -96), (640, -52), (668, 34), (780, 96), (770, 132), (700, 126), (620, 108), (540, 112), (462, 118), (458, 98), (484, 46)])
                m = blob(smooth(ax(P) + r.normal(0, 3, (len(P), 2)), 2), p)
                if p[2] == 96: lay(im, m.astype("float32") / 255 * np.clip(noise(r, H, W, 18, 18), 0, .8), (50, 90, 190))
            end = s.end; gap = br - 25 - end; pk = pick(r, dict(sss=3, hss=2.5, hh=3, h=.6) if s.kind in ("strat", "super", "offset") else dict(ss=1, hh=1) if s.kind == "tele" else dict(hh=5, h=.6)); at = dict(sss=(.1, .52, .92), hss=(.1, .5, .84), hh=(.16, .82), h=(.84,), ss=(.1, .95))[pk]; pc = np.float32(pick(r, {(20, 20, 22): 5, (222, 230, 232): 3, (190, 192, 196): 2, (170, 210, 225): 1})); pole = np.float32(pick(r, {(170, 172, 176): 3, (60, 62, 66): 1, (110, 170, 205): 1}))
            for q, f in zip(pk, at):
                X = end + gap * f; hum = q == "h"; w = r.uniform(34, 40) if hum else r.uniform(15, 20); turn = -.14 * (f > .9 and not hum)
                if hum and r.random() < .6: blob(rect(X, 0, w + 12, 90), (18, 18, 20) if r.random() < .7 else (200, 222, 230))
                blob(rect(X, 0, w, r.uniform(68, 74) if hum else r.uniform(78, 86), turn), pc)
                for dx in ((-w * .25, w * .25) if hum else (0,)):
                    for i in range(s.ns): f_ = i / (s.ns - 1) * 2 - 1; cv2.circle(im, (int(S(X + dx)), int((f_ * 25.5 - o[1]) * k)), int(2.3 * k), tuple(pole.tolist()), -1, cv2.LINE_AA)
            blob(rect(br + r.uniform(4, 14), 0, r.uniform(20, 46), r.uniform(74, 90)), hard * .85); blob(rect(br, 0, 8, 62), hard)
            for i in range(s.ns): f_ = i / (s.ns - 1) * 2 - 1; blob(rect(br + 6, f_ * s.a1, 16, 7), hard * r.uniform(.7, 1.1))
            for q in range(r.integers(1, 5)): X, Y = br + 25 + 38 * q + r.normal() * 4, 70 + 16 * q + r.normal() * 5; m = np.zeros((H, W), "uint8"); cv2.circle(m, (int(S(X)), int((Y - o[1]) * k)), int(10 * k), 255, -1, cv2.LINE_AA); m = cv2.bitwise_and(m, mb); lay(im, m, pc if r.random() < .6 else hard)
            if r.random() < .4: line(im, T([(br + 25, 52), (br - r.uniform(40, 160), 50 + r.uniform(0, 25))]), tuple((hard * .9).tolist()), 5 * k * .8)
        # neck wood under the board, then the headstock
        poly(im, [(-6, -s.w0 / 2), (s.end, -float(s.width(s.end)) / 2), (s.end, float(s.width(s.end)) / 2), (-6, s.w0 / 2)], tuple((s.neckwood * .6).tolist()), k, o); poly(A, [(-6, -s.w0 / 2 + .5), (s.end, -float(s.width(s.end)) / 2 + .5), (s.end, float(s.width(s.end)) / 2 - .5), (-6, s.w0 / 2 - .5)], 255, k, o)
        m = np.zeros((H, W), "uint8"); poly(m, Q, 255, k, o); c = s.neckwood if r.random() < .5 else main if r.random() < .5 and fin != "wood" else np.float32((20, 20, 22)); s.headcol = c; d = cv2.distanceTransform((m > 127).astype("uint8"), cv2.DIST_L2, 3) / k; hc = np.tile(c, (H, W, 1)).astype("float32") * (1 + .1 * noise(r, H, W, 3, 120))[..., None] * (1 - .3 * np.clip(1 - d / 3, 0, 1))[..., None]; lay(im, m, hc); A = np.maximum(A, m)
        if hk != "none":
            sides = [q for q in (t1, t2) if q]; per = s.ns if len(sides) == 1 else s.ns // 2; posts = []
            for si, q in enumerate(sides):
                P = np.linspace(q[0], q[1], per if si == 0 or s.ns == 6 else s.ns - per); P[:, 1] *= flip; out = np.sign(P[:, 1].mean())
                for x_, y_ in P:                                                                          # button, bushing, post
                    e = y_ + out * r.uniform(24, 30); cv2.ellipse(im, tuple(int(v) for v in T((x_, e))), (int(6 * k), int(8 * k)), 0, 0, 360, tuple((hard * .85).tolist()), -1, cv2.LINE_AA); cv2.ellipse(A, tuple(int(v) for v in T((x_, e))), (int(6 * k), int(8 * k)), 0, 0, 360, 255, -1, cv2.LINE_AA)
                    line(im, T([(x_, y_), (x_, e)]), tuple((hard * .6).tolist()), 4 * k); line(A, T([(x_, y_), (x_, e)]), 255, 4 * k)
                    for q_, f in ((5.5, .8), (3, 1.05)): cv2.circle(im, tuple(int(v) for v in T((x_, y_))), int(q_ * k), tuple((hard * f).tolist()), -1, cv2.LINE_AA)
                posts.append(P)
            order = list(posts[0]) + (list(posts[1][::-1]) if len(posts) > 1 else [])
            if len(order) == s.ns:
                if len(posts) == 1 and flip < 0: order = order[::-1]
                for i, P in enumerate(order): f_ = i / (s.ns - 1) * 2 - 1; line(im, T([(-3, f_ * s.a0), P]), tuple((np.float32((190, 192, 195)) * r.uniform(.6, 1.1)).tolist()), max(1, s.gauge[i] * k))
            if r.random() < .6:                                                                          # the maker's name
                q = T((-r.uniform(75, 125), r.uniform(-6, 14) * flip)); m = np.zeros((H, W), "uint8"); cv2.putText(m, "".join(r.choice(list("abdeghiklnorstuvyBFGIJPRS"), r.integers(4, 9))), (int(q[0]) - 30, int(q[1])), int(r.integers(0, 8)), r.uniform(.6, 1.6), 255, int(r.integers(1, 4)), cv2.LINE_AA); lay(im, m, hard if c.mean() < 110 else (25, 25, 30))
            if len(posts) > 1 and r.random() < .6: poly(im, smooth([(-6, -7), (-34, -6), (-46, 0), (-34, 6), (-6, 7)], 2), (25, 25, 28), k, o)
        s.base = pyramid(im, A.astype("float32") / 255, 4)


def pyramid(im, a, levels=5):
    """[premultiplied BGRA uint8], each half the size of the one before"""
    q = np.dstack([np.clip(im, 0, 255) * a[..., None], a * 255]).clip(0, 255).astype("uint8"); out = [q]
    for _ in range(levels - 1): q = cv2.pyrDown(q); out.append(q)
    return out


# --- the camera ------------------------------------------------------------------------------------------------------

class Camera:
    """board millimetres -> pixels: rotation (with a mirror, perhaps), place, focal length, and the slight barrel of phone lenses"""
    def __init__(s, R, t, f, c, bend=0.): s.R, s.t, s.f, s.c, s.bend = np.asarray(R, float), np.asarray(t, float), float(f), np.asarray(c, float), float(bend); s.eye = -s.R.T @ s.t if np.linalg.det(s.R) > 0 else -np.linalg.inv(s.R) @ s.t

    def see(s, P):
        """(pixels [n, 2], distance in mm [n])"""
        Q = np.asarray(P, float).reshape(-1, 3) @ s.R.T + s.t; z = Q[:, 2]; u = Q[:, :2] / np.maximum(z, 1.)[:, None]; d = u.copy()
        if s.bend:
            for _ in range(4): d = u / (1 + s.bend * (d * d).sum(1, keepdims=True))
        return d * s.f + s.c, z

    def plane(s, z0=0., rise=0.):
        """3x3: ray (x, y, 1) -> (X, Y, 1) / depth on the plane Z = z0 + rise * X"""
        return np.linalg.inv(np.stack([s.R[:, 0] + rise * s.R[:, 2], s.R[:, 1], s.R[:, 2] * z0 + s.t], 1))


@njit(cache=True, fastmath=True)
def _lay(dst, tex, off, sz, H, f, cx, cy, bend, ex, ey, ez, rad, ox, oy, k, gain, x0, y0, x1, y1, bias, top):
    """texture sheets of a plane drawn into dst, pixel by pixel, from the copy whose size suits the distance"""
    for v in range(y0, y1):
        have = 0
        for u in range(x0, x1):
            x, y = (u - cx) / f, (v - cy) / f; q = 1 + bend * (x * x + y * y); x *= q; y *= q
            w = H[2, 0] * x + H[2, 1] * y + H[2, 2]
            if w <= 1e-5: continue
            X, Y = (H[0, 0] * x + H[0, 1] * y + H[0, 2]) / w, (H[1, 0] * x + H[1, 1] * y + H[1, 2]) / w
            if rad > 0: z = -Y * Y / (2 * rad); X += (ex - X) * z / ez; Y += (ey - Y) * z / ez
            tx, ty = (X - ox) * k, (Y - oy) * k
            if tx < 0 or ty < 0 or tx >= sz[0, 1] - 1 or ty >= sz[0, 0] - 1: continue
            # size of this pixel on the sheet, asked anew every few pixels: the smaller side counts as much as the larger, or slanted views turn to fog
            if have == 0:
                a, b = (H[0, 0] - X * H[2, 0]) / w, (H[0, 1] - X * H[2, 1]) / w; c, d = (H[1, 0] - Y * H[2, 0]) / w, (H[1, 1] - Y * H[2, 1]) / w; big = math.sqrt(max(a * a + b * b + c * c + d * d, 1e-12)); small = abs(a * d - b * c) / big
                m = int(min(max(math.log2(max(1e-3, (big + small) * .5 * k / f)) + bias + .5, 0.), top)); sc = 1. / (1 << m); W, Hh = sz[m, 1], sz[m, 0]; have = 6
            have -= 1; px, py = tx * sc, ty * sc; ix, iy = min(int(px), W - 2), min(int(py), Hh - 2); fx, fy = min(px - ix, 1.), min(py - iy, 1.); p = off[m] + (iy * W + ix) * 4; n = p + W * 4; w0, w1, w2, w3 = (1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy
            r3 = tex[p + 3] * w0 + tex[p + 7] * w1 + tex[n + 3] * w2 + tex[n + 7] * w3
            if r3 < 1: continue
            r0 = tex[p] * w0 + tex[p + 4] * w1 + tex[n] * w2 + tex[n + 4] * w3; r1 = tex[p + 1] * w0 + tex[p + 5] * w1 + tex[n + 1] * w2 + tex[n + 5] * w3; r2 = tex[p + 2] * w0 + tex[p + 6] * w1 + tex[n + 2] * w2 + tex[n + 6] * w3
            h = 1 - r3 / 255.; dst[v, u, 0] = dst[v, u, 0] * h + r0 * gain[0]; dst[v, u, 1] = dst[v, u, 1] * h + r1 * gain[1]; dst[v, u, 2] = dst[v, u, 2] * h + r2 * gain[2]


def packed(levels):
    """one long array for all copies: what _lay reads"""
    return np.concatenate([q.ravel() for q in levels]), np.cumsum([0] + [q.size for q in levels[:-1]]).astype("int64"), np.array([q.shape[:2] for q in levels], "int64")


def put(dst, cam, sheet, box, o, k, gain, z0=0., rise=0., rad=0., bias=-.4):
    """box: millimetres x0, y0, x1, y1 the sheet covers (to look only where it can be)"""
    tex, off, sz = sheet; n = 9; X = np.linspace(box[0], box[2], n); P = np.concatenate([np.stack([X, np.full(n, b), z0 + rise * X], 1) for b in (box[1], box[3])]); q, z = cam.see(P); H, W = dst.shape[:2]
    if (z > 40).all(): a, b = np.floor(q.min(0)).astype(int) - 2, np.ceil(q.max(0)).astype(int) + 3
    else: a, b = np.array([0, 0]), np.array([W, H])
    x0, y0, x1, y1 = max(0, a[0]), max(0, a[1]), min(W, b[0]), min(H, b[1])
    if x1 > x0 and y1 > y0: _lay(dst, tex, off, sz, cam.plane(z0, rise), cam.f, *cam.c, cam.bend, *cam.eye, rad, *map(float, o), k, np.asarray(gain, float), x0, y0, x1, y1, bias, len(sz) - 1)


@njit(cache=True, fastmath=True)
def _where(H, f, cx, cy, bend, ex, ey, ez, rad, n, step, sub):
    """board millimetres under every cell of the label grid, sub x sub points per cell: [n, n, sub, sub, 2]; nan behind the camera"""
    o = np.empty((n, n, sub, sub, 2), "float32")
    for i in range(n):
        for j in range(n):
            for a in range(sub):
                for b in range(sub):
                    v, u = (i + (a + .5) / sub) * step - .5, (j + (b + .5) / sub) * step - .5; x, y = (u - cx) / f, (v - cy) / f; q = 1 + bend * (x * x + y * y); x *= q; y *= q; w = H[2, 0] * x + H[2, 1] * y + H[2, 2]
                    if w <= 1e-5: o[i, j, a, b, 0] = np.nan; o[i, j, a, b, 1] = np.nan; continue
                    X, Y = (H[0, 0] * x + H[0, 1] * y + H[0, 2]) / w, (H[1, 0] * x + H[1, 1] * y + H[1, 2]) / w; z = -Y * Y / (2 * rad); o[i, j, a, b, 0] = X + (ex - X) * z / ez; o[i, j, a, b, 1] = Y + (ey - Y) * z / ez
    return o


# --- limbs -----------------------------------------------------------------------------------------------------------

@njit(cache=True, fastmath=True)
def _limbs(C, H, W):
    """height field of rounded cones. C rows: x1 y1 r1 h1 x2 y2 r2 h2 material blend. Returns height (-1e9 where nothing is), material, soft edge"""
    h = np.full((H, W), -1e9, "float32"); m = np.full((H, W), -1, "int16"); al = np.zeros((H, W), "float32")
    for c in range(len(C)):
        x1, y1, r1, h1, x2, y2, r2, h2, mat, k = C[c]; R = max(r1, r2) + 1; dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy + 1e-6
        for v in range(max(0, int(min(y1, y2) - R)), min(H, int(max(y1, y2) + R) + 2)):
            for u in range(max(0, int(min(x1, x2) - R)), min(W, int(max(x1, x2) + R) + 2)):
                t = ((u - x1) * dx + (v - y1) * dy) / L; t = min(max(t, 0.), 1.); a, b = u - x1 - t * dx, v - y1 - t * dy; r = r1 + t * (r2 - r1); d2 = a * a + b * b
                if d2 >= (r + .5) ** 2: continue
                e = r + .5 - math.sqrt(d2); al[v, u] = max(al[v, u], min(1., e)); z = h1 + t * (h2 - h1) + math.sqrt(max(0., r * r - d2)); o = h[v, u]
                if z > o: m[v, u] = int(mat)
                if o > -1e8 and k > 0: q = max(k - abs(z - o), 0.) / k; h[v, u] = max(z, o) + q * q * k * .25
                else: h[v, u] = max(z, o)
    return h, m, al


@njit(cache=True, fastmath=True)
def _shade(dst, h, m, al, col, tone, tex, x0, y0, lx, ly, lz, amb, tx, ty):
    """light the height field and lay it over dst, its corner at x0, y0. tone rows per material: gloss, share of cloth pattern, skin or not"""
    H, W = h.shape; D, E = dst.shape[:2]; TH, TW = tex.shape[:2]; s = 2
    for v in range(max(0, y0), min(D, y0 + H)):
        for u in range(max(0, x0), min(E, x0 + W)):
            i, j = v - y0, u - x0; a = al[i, j]
            if a <= .02 or m[i, j] < 0: continue
            q = m[i, j]; c = h[i, j]; l_, r_, t_, b_ = c, c, c, c
            if j >= s and m[i, j - s] >= 0: l_ = h[i, j - s]
            if j + s < W and m[i, j + s] >= 0: r_ = h[i, j + s]
            if i >= s and m[i - s, j] >= 0: t_ = h[i - s, j]
            if i + s < H and m[i + s, j] >= 0: b_ = h[i + s, j]
            nx, ny = -(r_ - l_) / (2 * s), -(b_ - t_) / (2 * s); hole = max(0., (l_ + r_ + t_ + b_) * .25 - c) / (2 * s); nx = min(max(nx, -4.), 4.); ny = min(max(ny, -4.), 4.); n = 1 / math.sqrt(nx * nx + ny * ny + 1); d = (nx * lx + ny * ly + lz) * n; d = max(0., .75 * d + .25)
            g = max(0., d) ** 18 * tone[q, 0]; f = (amb * (.5 + .5 * n) + (1 - amb) * d) / (1 + 1.5 * hole); e1, e2 = (v + ty + int(q) * 37) % (2 * TH), (u + tx + int(q) * 91) % (2 * TW); e1 = min(e1, 2 * TH - 1 - e1); e2 = min(e2, 2 * TW - 1 - e2); p = tex[e1, e2]; w = tone[q, 1]
            for z in range(3):
                # skin lets red through where it turns away from the light
                e = f ** (1.15 - .15 * z) if tone[q, 2] > 0 else f; dst[v, u, z] = dst[v, u, z] * (1 - a) + a * min(255., col[q, z] * e * (1 - w + w * p[z] / 128.) + 255 * g)


class Limbs:
    """a list of rounded cones in 3D, then their picture"""
    def __init__(s): s.C = []; s.M = []; s.T = []; s.spots = []

    def stuff(s, colour, gloss=0., cloth=0., skin=0.): s.M.append(np.float32(colour)); s.T.append((gloss, cloth, skin)); return len(s.M) - 1

    def add(s, a, ra, b, rb, mat, blend=.3): s.C.append((np.asarray(a, float), ra, np.asarray(b, float), rb, mat, blend))

    def draw(s, dst, cam, r, sun, tex, sc=1, camera_frame=False, blur=None, dim=1.):
        """-> (coverage [h, w] of dst's size or None)"""
        if not s.C: return None
        A, B = np.array([c[0] for c in s.C]), np.array([c[2] for c in s.C]); f = cam.f
        if camera_frame: see = lambda P: (P[:, :2] / np.maximum(P[:, 2:], 1) * f + cam.c, P[:, 2])
        else: see = cam.see
        (pa, za), (pb, zb) = see(A), see(B); ok = (za > 45) & (zb > 45)
        if not ok.any(): return None
        ra, rb = np.array([c[1] for c in s.C]) * f / np.maximum(za, 45), np.array([c[3] for c in s.C]) * f / np.maximum(zb, 45); z0 = np.median(np.r_[za[ok], zb[ok]]); g = f / z0
        C = np.stack([*pa.T, ra, (z0 - za) * g, *pb.T, rb, (z0 - zb) * g, np.array([c[4] for c in s.C]), np.array([c[5] for c in s.C]) * np.maximum(ra, rb)], 1)[ok]
        R = np.maximum(C[:, 2], C[:, 6]) + 2; H, W = dst.shape[:2]; pad = 0 if blur is None else 16; x0, y0 = max(-pad, int(np.floor(min((C[:, 0] - R).min(), (C[:, 4] - R).min())))), max(-pad, int(np.floor(min((C[:, 1] - R).min(), (C[:, 5] - R).min())))); x1, y1 = min(W + pad, int(max((C[:, 0] + R).max(), (C[:, 4] + R).max())) + 1), min(H + pad, int(max((C[:, 1] + R).max(), (C[:, 5] + R).max())) + 1)
        if x1 - x0 < 3 or y1 - y0 < 3: return None
        C[:, [0, 4]] -= x0; C[:, [1, 5]] -= y0; C[:, :8] /= sc; C[:, 9] /= sc; h, m, al = _limbs(C, (y1 - y0) // sc + 2, (x1 - x0) // sc + 2)
        on = (m >= 0).astype("float32"); k = int(np.clip(.42 * np.median(np.maximum(C[:, 2], C[:, 6])), 1, 14)) | 1                                                          # flesh and cloth have no seams
        if k > 1: q = cv2.GaussianBlur(np.where(m >= 0, h, 0.).astype("float32"), (k * 2 + 1,) * 2, k * .5); h = np.where(m >= 0, q / np.maximum(cv2.GaussianBlur(on, (k * 2 + 1,) * 2, k * .5), 1e-3), h).astype("float32")
        L = sun / np.linalg.norm(sun); args = (np.array(s.M, "float32") * dim, np.array(s.T, "float32"), tex)
        light = (float(L[0]), float(L[1]), float(L[2]), float(r.uniform(.3, .6)), int(r.integers(0, 300)), int(r.integers(0, 300)))
        cover = np.zeros((H, W), "float32"); a, b = max(0, y0), max(0, x0)
        if blur is None and sc == 1: _shade(dst, h, m, al, *args, x0, y0, *light); s.details(dst, see, f, (h, m, x0, y0, sc, z0, g)); cover[a:a + (y1 - y0) - (a - y0), b:b + (x1 - x0) - (b - x0)] = al[a - y0:y1 - y0, b - x0:x1 - x0]; return cover
        # drawn on its own first, then enlarged or, a moving hand, smeared, and laid over
        own = np.zeros((*al.shape, 3), "float32"); _shade(own, h, m, al, *args, 0, 0, *light)
        if sc > 1: own, al = (cv2.resize(q, None, fx=sc, fy=sc, interpolation=cv2.INTER_LINEAR) for q in (own, al))
        if blur is not None: own, al = (cv2.filter2D(q, -1, blur) for q in (own, al))
        a1, b1 = min(H, y0 + al.shape[0]), min(W, x0 + al.shape[1])
        if a1 <= a or b1 <= b: return None
        q = al[a - y0:a1 - y0, b - x0:b1 - x0]; dst[a:a1, b:b1] = dst[a:a1, b:b1] * (1 - q[..., None]) + own[a - y0:a1 - y0, b - x0:b1 - x0]; cover[a:a1, b:b1] = q; return cover

    def details(s, dst, see, f, field):
        """nails, creases: small ellipses, each at a point in space, drawn only where that point is not hidden"""
        if not s.spots: return
        h, m, x0, y0, sc, z0, g = field; P = np.array([q[0] for q in s.spots]); D = np.array([q[1] for q in s.spots]); (p, z), (e, _) = see(P), see(D)
        for i, (_, _, a, b, c, w) in enumerate(s.spots):
            if z[i] < 60: continue
            u, v = p[i]; j, k = int((v - y0) / sc), int((u - x0) / sc)
            if not (0 <= j < h.shape[0] and 0 <= k < h.shape[1]) or not 0 <= u < dst.shape[1] or not 0 <= v < dst.shape[0]: continue
            if (z0 - z[i]) * g / sc < h[j, k] - 4 * g / sc: continue
            q = f / z[i]; A, B = a * q, b * q
            if A < 1.2: continue
            t = np.degrees(np.arctan2(*(e[i] - p[i])[::-1])); x_, y_ = int(max(0, u - A - 3)), int(max(0, v - A - 3)); roi = dst[y_:int(v + A + 4), x_:int(u + A + 4)]
            if roi.size == 0: continue
            k_ = np.zeros(roi.shape[:2], "uint8"); cv2.ellipse(k_, (int((u - x_) * 16), int((v - y_) * 16)), (int(A * 16), max(8, int(B * 16))), t, 0, 360, 255, -1, cv2.LINE_AA, 4); k_ = cv2.GaussianBlur(k_, (3, 3), 0).astype("float32")[..., None] * (w / 255); lum = roi.max(2, keepdims=True) / 200; roi += k_ * (np.float32(c) * lum - roi)


def finger(L, a, tip, lens, up, rad, mat, blend=.35):
    """three bones of given length from knuckle a to the tip, bent towards `up`; returns the joints"""
    a, tip, up = (np.asarray(v, float) for v in (a, tip, up)); d = tip - a; D = np.linalg.norm(d); most = sum(lens) * .985
    if D > most: a = tip - d * most / D; d = tip - a; D = most
    lo, hi = 0., 2.0
    for _ in range(14):
        w = (lo + hi) / 2; x = lens[0] + lens[1] * np.cos(w) + lens[2] * np.cos(1.8 * w); y = -lens[1] * np.sin(w) - lens[2] * np.sin(1.8 * w)
        if np.hypot(x, y) > D: lo = w
        else: hi = w
    e = d / max(D, 1e-6); n = up - e * (up @ e); n = n / max(np.linalg.norm(n), 1e-6); t = -np.arctan2(y, x); R = lambda v: e * (v[0] * np.cos(t) - v[1] * np.sin(t)) + n * (v[0] * np.sin(t) + v[1] * np.cos(t))
    J = [a]; p = np.zeros(2)
    for l, w_ in zip(lens, (0, w, 1.8 * w)): p = p + (l * np.cos(w_), -l * np.sin(w_)); J.append(a + R(p))
    for i in range(3): L.add(J[i], rad[i], J[i + 1], rad[i + 1], mat, blend if i == 0 else .22)
    return J, n


def hand_stuff(r): i = r.uniform(0, len(SKIN) - 1); j = int(i); c = SKIN[j] + (SKIN[min(j + 1, len(SKIN) - 1)] - SKIN[j]) * (i - j); return c * r.uniform(.85, 1.1) * r.normal(1, .04, 3)


def dress(r, L, skin):
    """(skin, sleeve or None, metal, nail colour)"""
    m = L.stuff(skin, r.uniform(0, .16), .12, 1.); sleeve = L.stuff(rgb(r, .02, .95, .7) if r.random() < .5 else np.float32((22, 22, 24)) * r.uniform(.5, 2.2), 0., r.uniform(.2, 1.)) if r.random() < .6 else None
    metal = L.stuff((185, 190, 198) if r.random() < .7 else (90, 165, 205), .9); nail = np.clip(skin * 1.12 + 12, 0, 255) if r.random() < .85 else rgb(r, 0., .9); return m, sleeve, metal, nail


def fret_hand(r, g, skin, shoulder=None):
    """the fretting hand round the neck: (behind the neck, in front of it, what fret it is at)"""
    back, L = Limbs(), Limbs(); m, sleeve, metal, nail = dress(r, L, skin); back.M, back.T = L.M, L.T; hs = r.uniform(.84, 1.1); f0 = r.choice([r.uniform(0, 5), r.uniform(4, 12), r.uniform(10, 20)], p=[.35, .45, .2]); X0 = float(g.X(f0)); w = float(g.width(X0)); cell = float(g.X(f0 + 1) - g.X(f0))
    open_ = r.uniform(.6, 1.) * min(27., max(15., cell)); out = w / 2 + r.uniform(8, 34) * hs; kz = r.uniform(-6, 26); lean = r.normal(0, .25); air = 0 if r.random() < .7 else r.uniform(5, 50); bar = r.random() < .15
    len_ = np.array([[45, 26, 21], [49, 29, 22], [46, 28, 22], [36, 21, 19]]) * hs; rad = np.array([[11, 9.6, 8.3, 6.8], [11, 9.8, 8.5, 7], [10.5, 9.2, 8, 6.6], [9.5, 8, 7, 5.8]]) * hs * r.uniform(.88, 1.1); K = []; row = r.permutation(4)[:4]
    for i in range(4):
        k = np.array([X0 + 4 + i * 19.5 * hs + r.normal() * 2, out + abs(i - 1.2) * 4 * hs + r.normal() * 2, kz - i * r.uniform(0, 3)]); K.append(k); Y = r.uniform(-.42, .42) * w; free = r.random() < .22
        if i == 0 and bar: Y = -.46 * w
        tip = np.array([X0 + i * open_ + r.normal() * 4 + lean * (Y - w / 2) * .4, Y, 6.5 * hs + air + (r.uniform(8, 45) if free else 0)])
        if free and r.random() < .4: tip[1] = w / 2 + r.uniform(-15, 30)
        J, n = finger(L, k, tip, len_[i], (lean * .3, .35, 1.), rad[i], m); K[-1] = J[0]
        e = J[3] - J[2]; e = e / np.linalg.norm(e); side = n - e * (n @ e); side = side / max(1e-6, np.linalg.norm(side)); q = J[3] + side * rad[i][3] * .8 - e * 2; L.spots.append((q, q + e * 5, 6.2 * hs, 4.8 * hs, nail, .75))
        for j, rr in ((1, rad[i][1]), (2, rad[i][2])): e2 = J[j + 1] - J[j - 1]; q = J[j] + n * rr * .9; s2 = np.cross(e2 / np.linalg.norm(e2), n); L.spots.append((q, q + s2 * 5, rr * .75, rr * .16, skin * .55, .5)); L.spots.append((q + e2 / np.linalg.norm(e2) * 3, q + s2 * 5 + e2 / np.linalg.norm(e2) * 3, rr * .7, rr * .14, skin * .6, .4))
        if r.random() < .16: a, b = J[0] + (J[1] - J[0]) * .55, J[0] + (J[1] - J[0]) * .68; q = rad[i][0] * .5 + rad[i][1] * .5; L.add(a, q * 1.14, b, q * 1.14, metal, 0.)
    wr = np.array([X0 + 30 + r.normal() * 28, out + r.uniform(62, 95) * hs, kz + r.uniform(-60, 0)])
    for i, k in enumerate(K): L.add(wr + (i * 9 - 13, 0, 0), 17 * hs, k, rad[i][0] * 1.12, m, .8)
    L.add(wr + (-14, -28, -14), 17 * hs, K[0] + (4, 14, -14), 13 * hs, m, .8); el = np.array([r.uniform(-90, 170), r.uniform(150, 260), r.uniform(-140, 50)]) + (0 if shoulder is None else (shoulder - wr) * .12); el = wr + el / np.linalg.norm(el) * (255 if shoulder is not None else 520) * hs; [L.add(wr + (q, 0, -4), 17 * hs, el + (q, 0, 0), 38 * hs, m, 1.4) for q in (-7 * hs, 7 * hs)]
    if shoulder is not None: back.add(el, 42 * hs, shoulder, 58, m if sleeve is None else sleeve, .3)
    if sleeve is not None: a = wr + (el - wr) * r.uniform(-.02, .6); L.add(a, r.uniform(30, 40) * hs, el, 50 * hs, sleeve, .1)
    if r.random() < .15: a = wr + (el - wr) * .06; L.add(a, 27 * hs, a + (el - wr) * .05, 28 * hs, metal if r.random() < .6 else L.stuff(rgb(r, 0, .6)), 0.)
    # thumb: behind the neck, sometimes over the top edge
    t0 = wr + (-20, -30, -14); t1 = np.array([X0 + r.uniform(0, 30), r.uniform(4, 16), -33.]); over = r.random() < .5; t2 = np.array([t1[0] - 6, -w / 2 - r.uniform(2, 9), r.uniform(-14, 6)]) if over else t1 + (-8, -24, 0); back.add(t0, 15 * hs, t1, 12.5 * hs, m, .5); back.add(t1, 12.5 * hs, t2, 9.5 * hs, m, .3); back.add(wr, 22 * hs, t0, 16 * hs, m, .5)
    return back, L, f0


def pick_hand(r, g, skin, X=None, shoulder=None):
    """the hand that picks, over the pickups; now and then it taps on the board"""
    L = Limbs(); m, sleeve, metal, nail = dress(r, L, skin); hs = r.uniform(.86, 1.1); tap = X is None and r.random() < .08; X = X or (r.uniform(.5, .72) * g.scale if tap else g.scale - r.uniform(5, 120)); o = np.array([X, r.uniform(-12, 14), r.uniform(8, 26)]); a = r.normal(0, .35); c, s_ = np.cos(a), np.sin(a); R = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1]]); at = lambda *v: o + R @ (np.array(v, float) * hs); fan = r.uniform(.2, 1.)
    kn = [at(14, -24, 34), at(26, -9, 40), at(38, 5, 38), at(48, 18, 31)]; tips = [at(-6, 9, 4), at(3 + 5 * fan, 26 + 8 * fan, 6 + 12 * fan), at(16 + 6 * fan, 36 + 14 * fan, 8 + 14 * fan), at(28 + 8 * fan, 44 + 18 * fan, 8 + 16 * fan)]; lens = np.array([[42, 25, 20], [46, 28, 21], [43, 27, 21], [34, 20, 18]]) * hs; rad = np.array([[11, 9.5, 8.2, 6.8], [11, 9.6, 8.4, 7], [10.5, 9.1, 8, 6.6], [9.5, 8, 7, 5.8]]) * hs; wr = at(62 + r.normal() * 8, -52, 24 + r.uniform(-10, 14)); K = []
    for i in range(4):
        J, n = finger(L, kn[i], tips[i], lens[i], (.15, -.1, 1.), rad[i], m); K.append(J[0]); e = J[3] - J[2]; e = e / np.linalg.norm(e); sd = n - e * (n @ e); q = J[3] + sd * rad[i][3] * .8 - e * 2; L.spots.append((q, q + e * 5, 6. * hs, 4.7 * hs, nail, .75))
        for j in (1, 2): e2 = J[j + 1] - J[j - 1]; e2 = e2 / np.linalg.norm(e2); q = J[j] + n * rad[i][j] * .9; L.spots.append((q, q + np.cross(e2, n) * 5, rad[i][j] * .75, rad[i][j] * .16, skin * .55, .5))
    for i, k in enumerate(K): L.add(wr, 18 * hs, k, rad[i][0] * 1.1, m, .8)
    t1 = at(30, -34, 24); t2 = at(8, -20, 18); t3 = at(-10, 2, 10); L.add(wr, 17 * hs, t1, 13 * hs, m, .7); L.add(t1, 12 * hs, t2, 10.5 * hs, m, .3); L.add(t2, 10.5 * hs, t3, 8 * hs, m, .3); el = np.array([r.uniform(60, 230), -r.uniform(110, 240), r.uniform(-30, 50)]) + (0 if shoulder is None else (shoulder - wr) * .2); el = wr + el / np.linalg.norm(el) * (255 if shoulder is not None else 520) * hs; [L.add(wr + (q, 0, -4), 16 * hs, el + (q, 0, 0), 38 * hs, m, 1.4) for q in (-7 * hs, 7 * hs)]
    if shoulder is not None: L.add(el, 44 * hs, shoulder, 60, m if sleeve is None else sleeve, .3)
    if r.random() < .7: q = L.stuff(rgb(r, .1, 1.)); L.add(at(-10, 8, 5), 4.5 * hs, at(-13, 13, 0), 1.5, q, 0.)
    if sleeve is not None: b = wr + (el - wr) * r.uniform(0, .6); L.add(b, r.uniform(30, 40) * hs, el, 52 * hs, sleeve, .1)
    if r.random() < .2: b = wr + (el - wr) * .08; L.add(b, 26 * hs, b + (el - wr) * .06, 27 * hs, metal, 0.)
    return L


def stance(r, cam, g):
    """where hips, chest and the two shoulders are, from where the guitar is; the camera's frame"""
    c = cam.R @ np.array([g.scale * 1.02, 0, -60.]) + cam.t; k = r.uniform(.9, 1.1); up, side = np.array([r.normal() * .12, -1, r.normal() * .1]), np.array([1., 0, 0]); far = np.array([0, 0, 1.]); n = cam.R @ np.array([-1., 0, 0]); m = c + side * n[0] * r.uniform(0, 210); hips, chest = m - up * 130 + far * r.uniform(110, 190), m + up * 230 * k + far * r.uniform(90, 170)
    q = np.sign(n[0]) or 1.; S = [np.linalg.inv(cam.R) @ (chest + up * 85 + side * d * 165 * k - cam.t) for d in (q, -q)]; return (c, k, up, side, far, hips, chest), S     # S: fretting side, picking side, in board millimetres


def player(r, cam, frame, skin, arms):
    """whoever holds the guitar, very roughly, in the camera's own frame (y down): torso, head, arms, legs"""
    L = Limbs(); shirt = L.stuff(rgb(r, .02, .95, .8) if r.random() < .5 else np.float32((20, 20, 22)) * r.uniform(.4, 2.5), 0., r.uniform(.3, 1.)); m = L.stuff(skin, .05, .1, 1.); hair = L.stuff(np.float32(pick(r, {(18, 20, 26): 4, (40, 60, 95): 3, (90, 150, 200): 1.5, tuple(rgb(r).tolist()): .5})), .08, 1.); legs = L.stuff(rgb(r, .05, .9, .6), 0., r.uniform(.3, 1.))
    c, k, up, side, far, hips, chest = frame; L.add(hips - side * 40, 150 * k, chest - side * 50, 160 * k, shirt, .4); L.add(hips + side * 40, 150 * k, chest + side * 50, 160 * k, shirt, .8); shins = r.random() < .45
    n = np.sign((cam.R @ np.array([-1., 0, 0]))[0]) or 1.
    for q in (-1, 1): sh = chest + up * 90 + side * q * 150 * k; L.add(chest + up * 80, 90, sh, 62, shirt, .8); kn = hips - up * r.uniform(20, 130) + side * q * r.uniform(120, 260) - far * r.uniform(60, 260); L.add(hips + side * q * 70, 95, kn, 72, legs, .4); L.add(kn, 70, kn - up * 330 + side * r.normal() * 60, 50, legs, .3) if shins else None
    for q, there in ((n, arms & 1), (-n, arms & 2)):                                                     # an arm whose hand is not drawn elsewhere hangs down
        if not there: sh = chest + up * 90 + side * q * 150 * k; el = sh - up * 230 + side * q * r.uniform(20, 90) - far * r.uniform(0, 80); L.add(sh, 60, el, 44, shirt if r.random() < .8 else m, .3)
    hd = chest + up * (285 + r.uniform(-20, 30)) * k + side * r.normal() * 30 - far * r.uniform(0, 60); L.add(chest + up * 120, 60, hd - up * 40, 52, m, .5); L.add(hd - up * 38, 62, hd + up * 30, 80, m, .5); lo = r.uniform(-1, 1); L.add(hd + up * 52 + far * 30, 92, hd - up * (30 + 120 * max(0, lo)) + far * 60, 88 if lo > 0 else 78, hair, .3); L.add(hd + up * 66, 72, hd + up * 50 - far * 14, 74, hair, .3)
    if lo > .2:
        for q in (-1, 1): L.add(hd + side * q * 62 + up * 20, 30, hd + side * q * 74 - up * r.uniform(90, 260), 26, hair, .5)
    return L


# --- rooms, clutter, captions -----------------------------------------------------------------------------------------

def shapes(r, h=600, w=600):
    """a room out of nothing: gradients, boxes, blobs, cloth. Stands in for photographs where there are none"""
    a, b = rgb(r, .05, 1, .7), rgb(r, .05, 1, .7); t = np.linspace(0, 1, h, dtype="float32")[:, None, None]; im = np.tile(a * (1 - t) + b * t, (1, w, 1)); im *= (1 + .12 * noise(r, h, w, r.uniform(3, 60), r.uniform(3, 200)))[..., None]
    if r.random() < .5: y = int(h * r.uniform(.5, .9)); im[y:] = rgb(r, .05, .9, .6) * (1 + .15 * noise(r, h - y, w, 8, 60))[..., None]
    for _ in range(int(r.integers(4, 26))):
        q = r.random(); cx, cy = r.uniform(0, w), r.uniform(0, h); s = r.uniform(12, 260); t = r.uniform(0, np.pi) if q > .75 else r.normal(0, .05); m = np.zeros((h, w), "uint8")
        if q < .55 or q > .9: d = np.array([s, s * r.uniform(.1, 1.2)]); P = np.float32([(-1, -1), (1, -1), (1, 1), (-1, 1)]) * d / 2 @ np.float32([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]]) + (cx, cy); poly(m, P, 255)
        elif q < .75: poly(m, smooth(r.normal(0, 1, (7, 2)) * s / 3 + (cx, cy), 3), 255)
        else: line(m, np.cumsum(r.normal(0, s / 4, (6, 2)), 0) + (cx, cy), 255, r.uniform(1, 12))
        lay(im, m, rgb(r, .02, 1, .8) * (1 + r.uniform(0, .35) * noise(r, h, w, r.uniform(2, 50), r.uniform(2, 50)))[..., None])
    return cv2.GaussianBlur(np.clip(im, 0, 255), (0, 0), r.uniform(.4, 3)).astype("uint8")


def ladderlike(r):
    """what a neck must not be mistaken for: [h, w, 4] BGRA. Things with rows of bars, dots or strings"""
    k = pick(r, dict(curtain=2, blinds=1.5, stairs=1, keys=1.5, radiator=1, books=1.5, fence=1, ladder=1, film=.7, stripes=1.5, ruler=1, tiles=1, knobs=1)); H, W = int(r.integers(60, 420)), int(r.integers(200, 640)); im = np.zeros((H, W, 3), "float32") + rgb(r, .05, 1., .6); A = np.full((H, W), 255, "uint8"); x, y = np.arange(W, dtype="float32"), np.arange(H, dtype="float32"); n = int(r.integers(6, 34)); p = W / n; c = rgb(r, .02, 1., .6)
    if k in ("curtain", "radiator"): f = x / p * 2 * np.pi + noise(r, 1, W, 1, 120)[0] * r.uniform(0, 2.5); im *= (1 + r.uniform(.2, .6) * np.sin(f))[None, :, None]
    elif k in ("blinds", "stairs", "stripes", "fence"): d = r.uniform(.1, .6); m = ((x / p + (r.uniform(-.4, .4) * y[:, None] / H if k == "stripes" else 0)) % 1 < d).astype("float32") * np.ones((H, 1), "float32"); im += m[..., None] * (c - im) * (1 - (.4 * (x / p % 1) if k == "stairs" else 0)) if np.ndim(x) == 0 else (m * (1 if k != "stairs" else .85))[..., None] * (c - im)
    elif k == "keys":
        im[:] = (225, 230, 232); im[:, (x % p) < max(1, p * .06)] = 60
        for i in range(n):
            if i % 7 in (0, 1, 3, 4, 5): im[:int(H * .62), int((i + .7) * p):int((i + 1.3) * p)] = 25
    elif k == "books":
        q = 0
        while q < W: w = int(r.uniform(6, 34)); t = int(H * r.uniform(0, .3)); im[t:, q:q + w] = rgb(r, .05, 1, .9); A[:t, q:q + w] = 0; im[t:, q:q + 1] *= .4; q += w + (int(r.uniform(0, 12)) if r.random() < .1 else 0)
    elif k in ("ladder", "film", "ruler"):
        im *= (1 + .1 * noise(r, H, W, 4, 90))[..., None]; w = max(1, p * r.uniform(.05, .3))
        for i in range(n): X = i * p if k != "ruler" else i * p; hgt = H if k != "ruler" else H * (.6 if i % 5 == 0 else .3); im[int(H * .12) if k == "film" else 0:int(hgt * (.88 if k == "film" else 1)), int(X):int(X + w)] = c
        if k == "ladder" and r.random() < .5: A[int(H * .12):int(H * .88)] = (np.abs(im[int(H * .12):int(H * .88)] - c).sum(2) < 30) * 255
    elif k == "tiles": im[:, (x % p) < 2] *= .6; im[(y % (p * r.uniform(.4, 1.2))) < 2] *= .6
    else:
        for i in range(n):
            for j in range(int(r.integers(1, 4))): cv2.circle(im, (int((i + .5) * p), int(H * (j + .7) / 3.4)), max(1, int(p * .22)), tuple(c.tolist()), -1, cv2.LINE_AA)
    im *= (1 + r.uniform(0, .3) * noise(r, H, W, 90, 90))[..., None]; return np.dstack([np.clip(im, 0, 255), A]).astype("uint8")


FONTS = None


def fonts():
    """every latin font file of this machine; matplotlib brings some of its own"""
    global FONTS
    if FONTS is None:
        F = [f for d in ("/usr/share/fonts", "/System/Library/Fonts/Supplemental", "/Library/Fonts", os.path.expanduser("~/.fonts")) for f in glob.glob(d + "/**/*.[to]tf", recursive=True)]
        try: import matplotlib; F += glob.glob(os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data/fonts/ttf/*.ttf"))
        except ImportError: pass
        bad = ("ymbol", "ingding", "emoji", "Emoji", "STIX", "Noto", "Braille", "cmsy", "cmex", "cmmi", "webding", "Bodoni Orn", "LastResort", "Unicode", "Hebrew", "Arab", "Thai", "Lao", "Khmer", "Gujarati", "Bangla", "Devanagari", "Tamil", "Telugu", "Kannada", "Malayalam", "Oriya", "Sinhala", "Gurmukhi", "Myanmar", "Tibetan", "Ornaments"); FONTS = sorted(f for f in F if not any(b in f for b in bad))
    return FONTS


WORDS = "when your guitar had this riff has me in a chokehold the notes just three love is all I want you never knew POV playing solo tone Naam Mila Tujhe Main Dil Kya WAS NOW Maine done silver reach audience hoping tabs in bio part two wait for it no capo drop D sing Dracula House of Balloons literally singing".split()


def caption(r):
    """[h, w, 4] BGRA: one to three lines in some font, bare, outlined or on a box"""
    from PIL import Image, ImageDraw, ImageFont
    F = fonts(); big = r.random() < .5; size = int(r.uniform(40, 120) if big else r.uniform(16, 44)); font = None
    for _ in range(6):
        try: font = ImageFont.truetype(F[int(r.integers(len(F)))], size); break
        except Exception: pass
    if font is None: font = ImageFont.load_default()
    n = 1 if big else int(r.integers(1, 4)); T = [" ".join(r.choice(WORDS, int(r.integers(1, 3 if big else 7)))) for _ in range(n)]; T = [t.upper() for t in T] if r.random() < .4 else T; t = "\n".join(T); st = int(r.integers(1, 5)) if r.random() < .4 else 0; sp = size // 5
    x0, y0, x1, y1 = ImageDraw.Draw(Image.new("L", (4, 4))).multiline_textbbox((0, 0), t, font=font, stroke_width=st, align="center", spacing=sp); w, h = min(1400, int(x1 - x0) + 24), min(500, int(y1 - y0) + 24); im = Image.new("RGBA", (max(8, w), max(8, h)), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = (255, 255, 255, 255) if r.random() < .75 else tuple(int(v) for v in rgb(r, .4)) + (255,)
    if r.random() < .15: d.rounded_rectangle((0, 0, w - 1, h - 1), 10, fill=(255, 255, 255, 240) if (dark := r.random() < .5) else (0, 0, 0, 200)); c = (10, 10, 10, 255) if dark else c
    d.multiline_text((12 - x0, 12 - y0), t, font=font, fill=c, stroke_width=st, stroke_fill=(0, 0, 0, 255), align="center", spacing=sp); q = np.asarray(im)[..., [2, 1, 0, 3]].copy()
    if r.random() < .3: q[..., 3] = (q[..., 3] * r.uniform(.5, .95)).astype("uint8")
    if r.random() < .2: e = cv2.GaussianBlur(q[..., 3], (0, 0), 5); f = q[..., 3:] / 255.; q = np.dstack([q[..., :3] * f + (1 - f) * q[..., :3].max((0, 1)), np.maximum(q[..., 3], e * .7)]).astype("uint8")
    return q


def paste(dst, q, M, dim=1.):
    """BGRA picture q through the 3x3 M (its pixels -> dst's); returns its coverage"""
    H, W = dst.shape[:2]; c = cv2.perspectiveTransform(np.float32([[[0, 0], [q.shape[1], 0], [q.shape[1], q.shape[0]], [0, q.shape[0]]]]), M)[0]; a, b = np.maximum(0, np.floor(c.min(0))).astype(int), np.minimum((W, H), np.ceil(c.max(0)) + 1).astype(int)
    if (b - a).min() < 2: return None
    s = np.sqrt(max(1e-6, cv2.contourArea(c) / (q.shape[0] * q.shape[1])))
    while s < .5 and min(q.shape[:2]) > 16: q = cv2.resize(q, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA); M = M @ np.diag([2., 2., 1.]); s *= 2
    p = cv2.warpPerspective(q, np.array([[1, 0, -a[0]], [0, 1, -a[1]], [0, 0, 1.]]) @ M, tuple(int(v) for v in b - a), flags=cv2.INTER_LINEAR); al = p[..., 3].astype("float32") / 255; roi = dst[a[1]:b[1], a[0]:b[0]]; roi += al[..., None] * (p[..., :3].astype("float32") * dim - roi); return al, a, b


# --- one picture ------------------------------------------------------------------------------------------------------

def rot(ax, a):
    c, s = math.cos(a), math.sin(a); return np.array(dict(x=[[1, 0, 0], [0, c, -s], [0, s, c]], y=[[c, 0, s], [0, 1, 0], [-s, 0, c]], z=[[c, -s, 0], [s, c, 0], [0, 0, 1]])[ax], float)


class Synth:
    """draws samples; keeps a shelf of guitars, photographs, clutter and captions, and exchanges them one at a time"""
    def __init__(s, seed=0, photos=None, guitars=16, uses=90, negatives=.14):
        cv2.setNumThreads(1); s.r = r = np.random.default_rng(seed); s.files = sorted(f for e in ("jpg", "jpeg", "png") for f in glob.glob(os.path.join(photos, "**", "*." + e), recursive=True)) if photos else []; s.negatives, s.uses, s.many = negatives, uses, guitars; s.n = 0
        if photos and not s.files: raise SystemExit(f"no photographs under {photos}: fetch them first (python -m video_tabs.boardsynth photos {photos} 12000)")
        s.G, s.B, s.L, s.T = [], [], [], []

    def shelf(s, L, most, new, every):
        """grow to `most`, then exchange one of them every so many calls"""
        if len(L) < most and (len(L) < 3 or s.r.random() < .25): L.append(new())
        elif s.r.random() < 1 / every: L[int(s.r.integers(len(L)))] = new()
        return L[int(s.r.integers(len(L)))]

    def guitar(s):
        def new(): g = Guitar(s.r); g.sheets = packed(g.board), packed(g.string), packed(g.base); g.board = g.string = g.base = None; return g
        return s.shelf(s.G, s.many, new, s.uses)

    def picture(s):
        """a background, as it comes: [h, w, 3] uint8"""
        def new():
            if s.files and s.r.random() < .92:
                for _ in range(5):
                    im = cv2.imread(s.files[int(s.r.integers(len(s.files)))])
                    if im is not None and min(im.shape[:2]) > 60: k = 700 / max(im.shape[:2]); return cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < .95 else im
            return shapes(s.r)
        return s.shelf(s.B, 60, new, 3 if s.files else 40)

    def cloth(s):
        """a pattern for clothes, mid grey on average, 256 x 256"""
        r = s.r; q = s.B[int(r.integers(len(s.B)))] if s.B else s.picture(); y, x = int(r.integers(0, max(1, q.shape[0] - 256))), int(r.integers(0, max(1, q.shape[1] - 256))); q = cv2.resize(q[y:y + 256, x:x + 256], (256, 256)).astype("float32"); n = 128 + 70 * noise(r, 256, 256, 60, 25)[..., None]
        return ((q - q.mean((0, 1))) * r.uniform(.2, .9) + n).clip(20, 250).astype("float32")

    def view(s, w, h, x0, y0, g, level=False):
        """a camera that shows a good part of the neck inside the picture w x h at x0, y0; None if this try shows too little. level: as boardnet's second look cuts it out"""
        r = s.r; f = math.hypot(w, h) * math.exp(r.normal(math.log(.85), .25)); B = np.array([[-1., 0, 0], [0, 1, 0], [0, 0, -1]]); roll = r.normal(.33, .3) if r.random() < .8 else r.uniform(-np.pi, np.pi); q = r.random(); yaw = r.normal(0, .3) if q < .5 else r.normal(.72, .28) if q < .8 else r.normal(-.45, .25); tilt = r.normal(0, .42)
        R = rot("z", roll) @ rot("y", yaw) @ B @ rot("x", tilt); a, b = [(.45, 1.7), (1.4, 4.2), (.2, .55)][int(r.choice(3, p=[.62, .23, .15]))]; k = math.exp(r.uniform(math.log(a), math.log(b))) * max(w, h) / 512; X = np.clip(r.normal(270, 110), -10, 490) if r.random() < .7 else r.uniform(-15, 500)
        if level: R = rot("z", r.normal(0, .05) + np.pi * (r.random() < .5)) @ rot("y", yaw) @ B @ rot("x", tilt); k = math.exp(r.uniform(math.log(.72), math.log(2.4))) * max(w, h) / 512; X = r.uniform(150, 330)
        Z = f / k
        if Z < 95: return None
        if r.random() < .5: R[0] *= -1
        p = np.array([x0 + w * np.clip(r.normal(.5, .18 - .1 * level), .03, .97), y0 + h * np.clip(r.normal(.55 - .05 * level, .2 - .15 * level), .03, .97)]); c = np.array([x0 + w / 2, y0 + h / 2]); d = np.array([*(p - c) / f, 1.]); t = d * Z - R @ np.array([X, 0, 0]); bend = r.uniform(-.02, .12) if r.random() < .35 else 0.; cam = Camera(R, t, f, c, bend)
        if cam.eye[2] < 60 or cam.eye[2] / np.linalg.norm(cam.eye - (X, 0, 0)) < .22: return None
        n = np.arange(0, g.nf + 1); x = g.X(n); P, z = cam.see(np.stack([x, 0 * x, 0 * x], 1)); inside = (z > 60) & (P[:, 0] > x0) & (P[:, 0] < x0 + w) & (P[:, 1] > y0) & (P[:, 1] < y0 + h); wide = cam.see(np.stack([x, g.width(x) / 2, 0 * x], 1))[0] - cam.see(np.stack([x, -g.width(x) / 2, 0 * x], 1))[0]; wide = np.hypot(*wide.T)[inside]
        if inside.sum() < 5 or np.median(wide) < 6 or z[inside].min() < 80: return None
        along = np.hypot(*np.diff(P, axis=0).T)[inside[1:] & inside[:-1]]
        return cam if np.median(along) > 2.2 else None

    def guitar_on(s, im, cam, g, light, dim=1.):
        """body, headstock, neck, board, strings"""
        r = s.r; gb = np.float32(light) * dim; e = float(g.width(g.end)) / 2; z = -g.high
        def solid(P, c): q, d = cam.see(P); (cv2.fillConvexPoly if len(P) == 4 else cv2.fillPoly)(im, np.round(q * 16).astype("int32") if len(P) == 4 else [np.round(q * 16).astype("int32")], tuple(float(v) for v in np.asarray(c) * gb), cv2.LINE_AA, 4) if (d > 40).all() and np.abs(q).max() < 6000 else None
        for E, thick, c in ((g.body[::4 if len(g.body) > 60 else 1], 44, g.side), (g.headstock[::2], 14, g.headcol * .6)):                                                  # their sides, where they face the lens
            solid(np.c_[E, np.full(len(E), z - thick)], c * .5); F = np.roll(E, -1, 0); n = np.stack([F[:, 1] - E[:, 1], E[:, 0] - F[:, 0]], 1); n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6); n = n * np.sign(np.sum(n * (E - E.mean(0))))
            for a, b, q in zip(E, F, n):
                if (cam.eye[:2] - a) @ q > 0: solid([(*a, z), (*b, z), (*b, z - thick), (*a, z - thick)], c * (.62 + .22 * q[1] + .16 * q[0]))
        o, k = g.o, g.KS; sz = g.sheets[2][2]; put(im, cam, g.sheets[2], (o[0], o[1], o[0] + sz[0, 1] / k, o[1] + sz[0, 0] / k), o, k, gb, z0=z, bias=-.2)
        # the neck's own body: rounded wood below the board
        prof = [(1., 0), (1., -5), (.93, -11), (.72, -18), (.4, -22), (0, -23), (-.4, -22), (-.72, -18), (-.93, -11), (-1., -5), (-1., 0)]; j = min(g.end, g.body[np.abs(g.body[:, 1]) < 60][:, 0].min() + 15) if (np.abs(g.body[:, 1]) < 60).any() else g.end; up = cam.eye
        for (a, za), (b, zb) in zip(prof, prof[1:]):
            m = np.array([j / 2, (a + b) / 2 * e, (za + zb) / 2]); n = np.array([0, zb - za, -(b - a) * e]) * -1; n = n / np.linalg.norm(n)
            if n @ (up - m) > 0: solid([(-3, a * g.w0 / 2, za), (j, a * float(g.width(j)) / 2, za), (j, b * float(g.width(j)) / 2, zb), (-3, b * g.w0 / 2, zb)], g.neckwood * (.45 + .5 * abs(n[2]) + .12 * n[1]))
        # board, and side dots when its edge shows
        o, k = g.bo, g.KB; sz = g.sheets[0][2]; put(im, cam, g.sheets[0], (o[0], o[1], o[0] + sz[0, 1] / k, o[1] + sz[0, 0] / k), o, k, gb, rad=g.radius)
        if not g.gone: o = g.so; sz = g.sheets[1][2]; put(im, cam, g.sheets[1], (o[0], o[1], o[0] + sz[0, 1] / k, o[1] + sz[0, 0] / k), o, k, gb, z0=1., rise=.0042, bias=-.6)

    def back(s, w, h):
        """the room, w x h, float"""
        r = s.r; q = s.picture(); a = max(w / q.shape[1], h / q.shape[0]) * math.exp(r.uniform(0, 1.1)); cw, ch = max(8, int(w / a)), max(8, int(h / a)); x, y = int(r.integers(0, max(1, q.shape[1] - cw + 1))), int(r.integers(0, max(1, q.shape[0] - ch + 1))); q = cv2.resize(q[y:y + ch, x:x + cw], (w, h), interpolation=cv2.INTER_LINEAR if a > 1 else cv2.INTER_AREA)
        if r.random() < .5: q = q[:, ::-1]
        if r.random() < .3: q = cv2.blur(q, (int(r.integers(2, 14)),) * 2)
        return q.astype("float32")

    def clutter(s, im, box, dim, flat=False):
        r = s.r; x0, y0, w, h = box; q = s.shelf(s.L, 40, lambda: ladderlike(r), 15); H, W = q.shape[:2]; k = r.uniform(.25, 1.6) * max(w, h) / W; a = r.normal(0, .25) if r.random() < .6 else r.uniform(-3.14, 3.14); c, z = np.cos(a) * k, np.sin(a) * k; p = np.float32([[0, 0], [W, 0], [W, H], [0, H]]); d = (p - (W / 2, H / 2)) @ np.float32([[c, z], [-z, c]]) * (1, r.uniform(.4, 1.3)); d = d * (1 + r.uniform(-.35, .35, (4, 1))) + (x0 + r.uniform(0, w), y0 + r.uniform(0, h)); paste(im, q, cv2.getPerspectiveTransform(p, np.float32(d)), dim)

    def sample(s, want=None):
        """want: "neck" or "none", else by chance. s.last tells how it was made"""
        r = s.r; s.n += 1; N = SIZE; none = want == "none" or (want is None and r.random() < s.negatives); im = np.zeros((N, N, 3), "float32")
        # the picture's shape inside the square; now and then a clip inside a taller black frame, so smaller
        sh = pick(r, {(9, 16): 4.5, (16, 9): 2.6, (4, 5): .8, (1, 1): 1., (4, 3): .6, (2, 1): .3}); level = not none and r.random() < .18; sh = (1, 1) if level else sh; k = N / max(sh); w, h = max(64, int(round(sh[0] * k))), max(64, int(round(sh[1] * k))); q = 1. if level or r.random() < .8 else r.uniform(.5, .95); w, h = int(w * q), int(h * q); x0, y0 = (N - w) // 2, (N - h) // 2
        if q < 1: x0, y0 = int(r.integers(0, N - w + 1)), int(r.integers(0, N - h + 1))
        light = np.clip(r.normal(1, .1, 3), .7, 1.3) * math.exp(r.normal(0, .2)); behind = 1. if r.random() < .45 else r.uniform(.03, .8); sun = np.array([r.normal(), -abs(r.normal()) + r.normal() * .3, r.uniform(.4, 2)]); im[y0:y0 + h, x0:x0 + w] = s.back(w, h) * behind; pic = im[y0:y0 + h, x0:x0 + w]; box = (0, 0, w, h); cloth = s.cloth(); skin = hand_stuff(r); lab = np.zeros((8, N // STEP, N // STEP), "float32"); lab[6] = 1
        for _ in range(int(r.choice([0, 1, 2, 3], p=[.68, .22, .07, .03])) + none * int(r.integers(1, 4))): s.clutter(pic, box, behind * r.uniform(.6, 1.3))
        g = cam = None; cover = np.zeros((h, w), "float32"); over = np.zeros((N, N), "uint8"); s.last = dict(kind="none", box=(x0, y0, w, h))
        if not none:
            g = s.guitar()
            for _ in range(60):
                cam = s.view(w, h, 0, 0, g, level)
                if cam is not None: break
            if cam is None: none = True
        hands = 0
        if g is not None and cam is not None:
            hands = int(r.choice([0, 1, 2, 3], p=[.05, .17, .06, .72]))                                  # bit 1: fretting hand, bit 2: picking hand
            # another guitar on the wall behind: nobody plays it, so it is not the neck, unless nobody plays this one either
            if r.random() < .16:
                g2 = s.G[int(r.integers(len(s.G)))]; c2 = None
                for _ in range(20):
                    c2 = s.view(w, h, 0, 0, g2)
                    if c2 is not None: break
                if c2 is not None:
                    far = max(r.uniform(1.6, 3.5), 1.2 * cam.t[2] * c2.f / (cam.f * max(c2.t[2], 1.))); c2 = Camera(c2.R, c2.t * (1, 1, 1) + (0, 0, c2.t[2] * (far - 1)), c2.f, c2.c + (r.uniform(-.4, .4) * w, r.uniform(-.4, .3) * h)); s.guitar_on(pic, c2, g2, light, behind)
                    if hands == 0 or (hands == 2 and r.random() < .5): P = s.cells(c2, g2, x0, y0)[0]; lab[7] = np.maximum(lab[7], cv2.dilate((P > 0).astype("float32"), np.ones((5, 5))))
            frame, S = stance(r, cam, g)
            someone = r.random() < .88
            if not someone: S = (None, None)
            if someone: player(r, cam, frame, skin, hands).draw(pic, cam, r, sun, cloth, sc=2 if max(w, h) > 200 else 1, camera_frame=True, dim=math.exp(r.normal(-.15, .35)) * light.mean())
            if r.random() < .3: P = cam.see([(470 / 648 * g.scale, -140, -20), (560, -300, -40)])[0]; line(pic, P, tuple((rgb(r, 0, .8) * light).tolist()), 48 * cam.f / max(90, cam.t[2]))       # a strap
            fh = fret_hand(r, g, skin, S[0]) if hands & 1 else None
            if fh: fh[0].draw(pic, cam, r, sun, cloth, dim=light.mean())
            s.guitar_on(pic, cam, g, light); draw = []
            if fh: draw.append((fh[1], .12))
            if hands & 2: draw.append((pick_hand(r, g, skin, shoulder=S[1]), .45))
            for L, moving in draw:
                blur = None
                if r.random() < moving: n = int(r.integers(2, 12)) | 1; a = r.uniform(0, 3.14); K = np.zeros((n, n), "float32"); c = n // 2; cv2.line(K, (int(c - np.cos(a) * c), int(c - np.sin(a) * c)), (int(c + np.cos(a) * c), int(c + np.sin(a) * c)), 1.); blur = K / K.sum()
                shadow = r.random() < .8; c = L.draw(pic, cam, r, sun, cloth, blur=blur, dim=light.mean())
                if c is not None:
                    if shadow:                                                               # the shadow it throws on what lies below
                        q = max(1., 14 * cam.f / max(120, cam.t[2])); sh_ = cv2.resize(cv2.GaussianBlur(cv2.resize(c, (w // 4, h // 4), interpolation=cv2.INTER_AREA), (0, 0), max(.6, q / 4)), (w, h)); sh_ = cv2.warpAffine(sh_, np.float32([[1, 0, -sun[0] * q * .6], [0, 1, -sun[1] * q * .6]]), (w, h)); pic *= 1 - (.55 * sh_ * (1 - c))[..., None]
                    cover = np.maximum(cover, c)
        elif r.random() < .6 or want == "none":                                                          # arms and hands without a neck
            f = math.hypot(w, h) * .8; cam2 = Camera(rot("z", r.uniform(-3, 3)) @ rot("y", r.normal(0, .5)) @ np.array([[-1., 0, 0], [0, 1, 0], [0, 0, -1]]), (r.normal() * 100, r.normal() * 100, r.uniform(250, 1100)), f, (w / 2, h / 2)); cam2.t = cam2.t - cam2.R @ np.array([300., 0, 0]); cam2 = Camera(cam2.R, cam2.t, f, (w / 2, h / 2)); G_ = s.guitar()
            if r.random() < .5: player(r, cam2, stance(r, cam2, G_)[0], skin, 3).draw(pic, cam2, r, sun, cloth, sc=2, camera_frame=True)
            for L in (fret_hand(r, G_, skin)[1:2] if r.random() < .6 else ()) + ((pick_hand(r, G_, skin),) if r.random() < .5 else ()): L.draw(pic, cam2, r, sun, cloth)
        # captions and other things laid over the clip
        for _ in range(int(r.choice([0, 1, 2], p=[.62, .28, .1])) + none * int(r.integers(0, 3))):
            q = s.shelf(s.T, 40, lambda: caption(r), 10); k = min(w * r.uniform(.25, .95) / q.shape[1], h * .4 / q.shape[0]); a = 0. if r.random() < .85 else r.normal(0, .2); c, z = k * np.cos(a), k * np.sin(a); p = (r.normal(.5, .12) * w, r.uniform(.1, .95) * h); M = np.array([[c, -z, p[0] - c * q.shape[1] / 2 + z * q.shape[0] / 2], [z, c, p[1] - z * q.shape[1] / 2 - c * q.shape[0] / 2], [0, 0, 1]]); o = paste(pic, q, M)
            if o and r.random() < .85: al, a_, b_ = o; q = over[y0 + a_[1]:y0 + b_[1], x0 + a_[0]:x0 + b_[0]]; np.maximum(q, (al * 255).astype("uint8"), out=q)                  # laid on by the app, so no lamp and no lens touches it
            if o: al, a_, b_ = o; cover[a_[1]:b_[1], a_[0]:b_[0]] = np.maximum(cover[a_[1]:b_[1], a_[0]:b_[0]], al)
        if r.random() < .08:                                                                             # a thing in front of the lens' view: cable, mic, plant
            m = np.zeros((h, w), "uint8"); P = np.cumsum(r.normal(0, w / 6, (5, 2)), 0) + (r.uniform(0, w), r.uniform(0, h)); line(m, smooth(P, 2)[:-6], 255, r.uniform(2, 10)); lay(pic, m, rgb(r, 0, .6)); cover = np.maximum(cover, m.astype("float32") / 255)
        # what the network should say
        if g is not None and cam is not None and not none:
            full = Camera(cam.R, cam.t, cam.f, cam.c + (x0, y0), cam.bend); cov = np.zeros((N, N), "float32"); cov[y0:y0 + h, x0:x0 + w] = cover; cov = cv2.resize(cov, (N // STEP,) * 2, interpolation=cv2.INTER_AREA); ins = np.zeros((N, N), "float32"); ins[y0:y0 + h, x0:x0 + w] = 1; ins = cv2.resize(ins, (N // STEP,) * 2, interpolation=cv2.INTER_AREA)
            m, n, v, heat = s.cells(full, g, 0, 0, marks=True); lab[0], lab[1], lab[2] = m * ins, n, v; seen = 1 - cov; lab[3:6] = heat * seen * ins; lab[6] = seen; lab[7] *= m < .02
            s.last = dict(kind="neck", box=(x0, y0, w, h), cam=full, guitar=g, hands=hands, inlays=g.inlays, level=level)
        if r.random() < (.55 if level else .02) and not none:                                                                # turned upright and cut out again, as the second look does: black corners
            M = np.zeros((N, N), "uint8"); a = r.uniform(-.8, .8); P = np.float32([(-1, -1), (1, -1), (1, 1), (-1, 1)]) * (r.uniform(.5, .85) * N, r.uniform(.3, .7) * N) @ np.float32([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]) + N / 2; poly(M, P, 255); im *= (M[..., None] > 127); over = np.where(M > 127, over, 0).astype("uint8"); q = cv2.resize(M, (N // STEP,) * 2, interpolation=cv2.INTER_AREA).astype("float32") / 255; lab[0] *= q; lab[3:6] *= q
        return np.dstack([im.clip(0, 255).astype("uint8")[..., ::-1], over]), lab.astype("float16")

    def cells(s, cam, g, x0, y0, marks=False):
        """(mask, fret, across, heat [3]) on the label grid"""
        n = SIZE // STEP; c = Camera(cam.R, cam.t, cam.f, cam.c + (x0, y0), cam.bend); Q = _where(c.plane(), c.f, *c.c, c.bend, *c.eye, g.radius, n, float(STEP), 2); X, Y = Q[..., 0], Q[..., 1]; half = g.width(X) / 2; m = ((X >= 0) & (X <= g.end) & (np.abs(Y) <= half)).mean((2, 3)).astype("float32"); X, Y = np.nan_to_num(X.mean((2, 3)), nan=1e4), np.nan_to_num(Y.mean((2, 3)), nan=1e4)
        fr = -12 * np.log2(np.clip(1 - X / g.scale, .2, 1.5)); v = np.clip(Y / g.width(np.clip(X, 0, g.end)) + .5, -.5, 1.5); fr = np.clip(fr, -3, 27).astype("float32")
        if not marks: return m, fr, v
        heat = np.zeros((3, n, n), "float32"); gy, gx = np.gradient(fr); slope = np.sqrt(gx * gx + gy * gy) + 1e-4; near = np.clip(np.round(fr), 1, g.nf); d = np.abs(fr - near) / slope; heat[0] = np.exp(-.5 * (d / .6) ** 2) * m
        P, z = c.see([(a, b, 0) for _, a, b, _ in g.marks] or [(0, 0, -1e9)]); e = c.see([(a, b + 1, 0) for _, a, b, _ in g.marks] or [(0, 0, 0)])[0]; yy, xx = np.mgrid[:n, :n].astype("float32")
        for i, (_, _, _, rad) in enumerate(g.marks):
            if z[i] < 60: continue
            p = (P[i] + .5) / STEP - .5; q = max(.8, .55 * rad * np.hypot(*(e[i] - P[i])) / STEP); a, b = np.maximum(0, (p - 3 * q)).astype(int), np.minimum(n, p + 3 * q + 2).astype(int)
            if (b <= a).any() or (p < -4).any() or (p > n + 4).any(): continue
            w = np.exp(-.5 * ((xx[a[1]:b[1], a[0]:b[0]] - p[0]) ** 2 + (yy[a[1]:b[1], a[0]:b[0]] - p[1]) ** 2) / q ** 2); heat[1, a[1]:b[1], a[0]:b[0]] = np.maximum(heat[1, a[1]:b[1], a[0]:b[0]], w)
        heat[2] = np.exp(-.5 * (np.abs(fr) / slope / .8) ** 2) * (np.abs(v - .5) < .55); return m, fr, v.astype("float32"), heat


# --- looking at them, and the photographs ----------------------------------------------------------------------------

def drawn(img, lab, frets=True):
    """BGR picture with its labels on it: mask outline, every fret line (12th thick, nut red), low E side blue, inlay heat"""
    o = img[..., 2::-1].copy(); k = STEP; up = lambda a: cv2.resize(a.astype("float32"), (o.shape[1], o.shape[0]), interpolation=cv2.INTER_LINEAR); m, n, v, wire, dot, nut, seen, skip = (up(a) for a in lab)
    if m.max() > .3:
        f = np.floor(n + .5); near = np.abs(n - f); g = np.hypot(*np.gradient(n)); on = (near < g * .7) & (m > .5) & (f >= 0); c = np.where((f == 0)[..., None], (0, 0, 255), np.where((f % 12 == 0)[..., None], (0, 255, 255), (0, 255, 0))); o[on] = (o[on] * .35 + c[on] * .65).astype("uint8")
        e = (np.abs(v - .02) < np.hypot(*np.gradient(v)) * .8) & (m > .4); o[e] = (255, 120, 0); o[dot > .6] = (255, 0, 255)
    if skip.max() > .5: o[skip > .5] = o[skip > .5] // 2 + np.uint8((60, 60, 0))
    return o


def photos(out, many=12000, side=704):
    """Open Images V7, validation part: photographs under CC BY 2.0 (labels CC BY 4.0). Those labelled with a string instrument are left out, those with people or rooms come first."""
    import csv, io, urllib.request; from concurrent.futures import ThreadPoolExecutor
    os.makedirs(out, exist_ok=True); B = "https://storage.googleapis.com/openimages/v7/"; get = lambda u, t=60: urllib.request.urlopen(u, timeout=t).read()
    name = dict(csv.reader(io.StringIO(get(B + "oidv7-class-descriptions.csv").decode()))); bad = [k for k, v in name.items() if any(w in v.lower() for w in ("guitar", "banjo", "ukulele", "violin", "viola", "cello", "mandolin", "lute", "sitar", "string instrument", "musical instrument", "fiddle", "bassist", "musician", "bass (")) and "case" not in v.lower() or v in ("Bass", "Music", "Concert", "Harp", "Zither")]; good = [k for k, v in name.items() if v in ("Person", "Human face", "Clothing", "Room", "Furniture", "Living room", "Bedroom", "House", "Interior design", "T-shirt", "Jeans", "Selfie", "Sitting")]; bad, good = set(bad), set(good); I = {}
    for i, _, l, c in list(csv.reader(io.StringIO(get(B + "oidv7-val-annotations-human-imagelabels.csv", 600).decode())))[1:]:
        q = I.setdefault(i, [0, 0])
        if float(c) > 0: q[0] |= l in bad; q[1] |= l in good
    r = np.random.default_rng(0); ids = sorted(i for i, q in I.items() if not q[0]); key = {i: r.random() + (0 if I[i][1] else .6) for i in ids}; ids = sorted(ids, key=key.get)[:many]; print(len(I), "photographs listed,", len(ids), "to fetch", flush=True)
    def one(i):
        f = os.path.join(out, i + ".jpg")
        if os.path.exists(f): return 1
        for _ in range(3):
            try: im = cv2.imdecode(np.frombuffer(get(f"https://open-images-dataset.s3.amazonaws.com/validation/{i}.jpg"), "uint8"), 1); k = min(1, side / max(im.shape[:2])); cv2.imwrite(f, cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), [1, 88]); return 1
            except Exception: time.sleep(1)
        return 0
    with ThreadPoolExecutor(24) as ex:
        n = 0
        for j, o in enumerate(ex.map(one, ids)): n += o; print(j + 1, "done,", n, "kept", flush=True) if (j + 1) % 1000 == 0 else None
    print(n, "photographs in", out)


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[0] == "photos": photos(a[1], int(a[2]) if len(a) > 2 else 12000)
    elif a[0] == "look":
        s = Synth(int(a[3]) if len(a) > 3 else 0, a[4] if len(a) > 4 else None); n = int(a[2]) if len(a) > 2 else 12; T = []
        for i in range(n): im, l = s.sample(); T.append(np.hstack([im[..., 2::-1], drawn(im, l.astype("float32"))]))
        c = 3; T += [np.zeros_like(T[0])] * (-n % c); cv2.imwrite(a[1], np.vstack([np.hstack(T[i:i + c]) for i in range(0, len(T), c)]), [1, 88])
    elif a[0] == "time":
        s = Synth(0, a[1] if len(a) > 1 else None); [s.sample() for _ in range(250)]; t, w = time.process_time(), time.time(); [s.sample() for _ in range(300)]; print("%.1f ms of processor time per sample, %.1f by the clock (once the shelves are full)" % ((time.process_time() - t) / .3, (time.time() - w) / .3))
