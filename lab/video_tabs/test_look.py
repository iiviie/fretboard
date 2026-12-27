"""One second and a half of a real reel through the whole looking part: run after any change to views, eye, sharp, count, find.   uv run python test_look.py   (skips without data/)"""
import sys, warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from video_tabs.notes import DATA, private
from video_tabs import watch, views, number, bare, frets, eye


def main(k=None, many=45):
    k = k or (private("short") if (DATA / "private.json").exists() else ""); p = DATA / f"reels/{k}.mp4"
    if not p.exists(): print("skipped: no", p); return
    F = watch.frames(p); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1][20:20 + many]; f, _ = watch.brighten(raw); f = f[:many]
    d, q = views.study(f, watch.hands(f), raw)
    assert isinstance(q, float) and {"sharp", "laid", "strip", "likeness", "fingers", "cut", "small"} <= set(d), (q, sorted(d))
    out, lost = views.look(f, raw); assert out and not lost, lost
    i, d = out[0]; assert len(i) == many and "sharp" in d; done, hand, cams = views.fuse(out, many, [[dict(t=.2 * j, off=.2 * j + .15, midi=52 + j, conf=.9) for j in range(6)]])
    assert len(done[0]) == 6 and len(cams) == 1, cams; print("ok: neck %.2f (is one from %.2f on)" % (q, number.NECK), cams[0])


def test_bare(n=30):
    """a drawn neck, dark board and a finger the colour of skin that comes from below: the place under it is covered, the others are bare, and an open string never costs anything"""
    law = (60., 560., 0.); hand = np.tile([4.5, 5.5], (n, 1)); S = np.full((n, 48, 500, 3), (40, 45, 60), "uint8"); x = float(frets.law(law, 4.7)); S[:, 24:, int(x / 2) - 6:int(x / 2) + 7] = (120, 150, 210)
    k = np.array([[x, 58.], [x, 62.], [x, 66.], [x, 70.]]); named = np.array([[x, y, 1.] for y in (58, 60, 62, 64, 70, 88, 90, 92, 94)]); d = dict(small=S, W=96, joints=[[k]] * n, named=[[named]] * n, strip=np.zeros((96, 1000, 3), "uint8"), lean=(0., 0.), cut=dict(M=[np.eye(3)] * n, A=np.eye(3), L=1000, bent=[], frame=(96, 1000)))
    assert bare.side(d, law, hand) > 0; E, sure = bare.covered(d, law, hand); assert sure == 1 and E.shape == (n, 6, 25) and np.isnan(E[:, :, 0]).all()
    assert (E[:, 0, 5] > .9).all() and (E[:, 2, 5] > .9).all() and (E[:, 5, 5] < .1).all() and (E[:, :, 9:13] < .1).all(), E[0].round(1)
    P = bare.prices([(np.arange(n), d)], [dict(camera=0, law=law)], hand); assert P[3, 0, 5] == 0 and P[3, 0, 10] == bare.PRICE and (P[..., 0] == 0).all() and not bare.prices([(np.arange(n), {k: v for k, v in d.items() if k != "small"})], [dict(camera=0, law=law)], hand).any()
    e = int(frets.law(law, 12)); d["cut"]["frame"] = (96, e); S[:, :, e // 2:] = 0; Q = bare.prices([(np.arange(n), d)], [dict(camera=0, law=law)], hand); assert (Q[:, :, 14:] == 0).all() and (Q[3, 0, 5], Q[3, 5, 5], Q[3, 0, 10]) == (0, bare.PRICE, bare.PRICE), Q[3, :, 3:].round(1)      # the neck runs out of the picture: nothing is said about what lies there
    print("ok: covered under the finger, bare elsewhere, silent outside the picture")


def strips(law, zoom=1.3, shift=40., slip=0.):
    """two studies of one neck, one right after the other, the second strip cut otherwise: (first, second, the ladder on the second strip). slip: how far the second's track is off in its very first frame, in pixels"""
    def d(A, first=0.): M = [np.eye(3) for _ in range(12)]; M[0] = np.array([[1, 0, first], [0, 1, 0], [0, 0, 1.]]); return dict(cut=dict(M=np.stack(M), A=A, fx=1., L=1000, bent=[], frame=(200, 1000)), W=96, likeness=np.ones(12))
    f = lambda x: (x * .5 - shift) * zoom / .5; return d(np.diag([.5, .5, 1.])), d(np.array([[.5 / zoom, 0, shift], [0, .5 / zoom, 24 - 24 / zoom], [0, 0, 1]]), slip), (f(law[0]), f(law[1]), *law[2:])


def test_necks():
    """a ladder that takes every wire for two is turned down, but not on the word of two frames or of a few that see it otherwise; two parts of a shot are laid on each other, also when the track slips where they meet; the picking hand is told when it is seen alone"""
    law = (60., 640., .3, 2.); x = np.linspace(100, 900, 30); see = lambda k: (0, .9, x, frets.inverse(law, x) * k + 1)
    assert not number.astray(law, [see(1.)] * 6) and number.astray(law, [see(.5)] * 6) and number.astray(law, [see(2.)] * 6)
    assert not number.astray(law, [see(.5)] * 2) and not number.astray(law, [see(.5)] * 4 + [see(1.)] * 4) and not number.astray(law, None)
    for slip in (0., 25.): a, b, there = strips(law, slip=slip); assert views.bridge(a, b, law, there) == 0 and views.bridge(a, b, law, (*there[:3], there[3] + 2)) == 2
    a, b, there = strips(law); b["cut"]["A"][1, 2] += 400; assert views.bridge(a, b, law, there) is None          # the second follows something else
    h = lambda m: np.array(m * 10, float); y = np.full(40, .5); at = np.arange(0, 41, 4)
    assert eye.picking(h([19, 20, 22, 26]), y, at) < 17 and np.isinf(eye.picking(h([9, 10, 11, 12]), y, at)) and np.isinf(eye.picking(h([17, 18, 19, 21]), y, at)); print("ok: spacing, parts laid on each other, the picking hand alone")


if __name__ == "__main__": test_bare(); test_necks(); main(*sys.argv[1:])
