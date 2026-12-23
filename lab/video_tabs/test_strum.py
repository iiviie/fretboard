"""Fast self-checks of the strum round: lessons, masks, losses. No GPU, no EGDB.   python test_strum.py"""
import numpy as np, torch, tempfile, os
from pathlib import Path
from video_tabs import strummer as S, synth, big, tabnet as tn
from video_tabs.notes import OPEN
import strum_train as T, strum_audit as A


def lessons():
    late = []; bad = 0; n = 0
    for s in range(6):
        y, rows, P, m = S.take(500 + s, dry=True); q = np.array(rows, float); q = q[q[:, 4] != 4]; assert len(y) == 30 * 44100 and np.isfinite(y).all()
        for x in range(6):
            z = q[q[:, 2] == x]; z = z[np.argsort(z[:, 0])]; assert (z[1:, 0] - z[:-1, 1] > -1e-3).all(), "two notes at once on a string"; f = z[:, 3] - OPEN[x]; assert ((f >= -4) & (f <= 22)).all()
        for t, off, x, mi, *_ in q[::3]:  # the sound has this pitch after t more than before, unless it was ringing or shares everything
            snd = [r[3] for r in q if r[0] < t + .04 and r[1] > t - .03 and r[3] != mi]; ring = any(r[3] == mi and r[0] < t - .05 and r[1] > t - .05 for r in q); a, b = A.spec(y, t + .012, t + .25), A.spec(y, t - .15, t - .008)
            if ring or a is None or b is None or m["drop"] or abs(m["tune"]) > .15: continue
            f = A.look(a, b, mi, sorted(snd), a[:12000].max())
            if f is not None: n += 1; bad += f[0] < 3
    print("labels: one note a string, on the neck; of", n, "checked notes the sound lacks", bad); assert n > 40 and bad / n < .12


def held():
    r = np.random.default_rng(1); a = {S.key(S.shape(r, False)[0]) for _ in range(4000)}; b = {S.key(S.shape(r, True)[0]) for _ in range(1500)}; d = {S.key(S.parse(c)) for c in S.DRONES}; assert not a & b and not a & d; print("voicings: lessons", len(a), "tests", len(b), "none in both")


def masks():
    notes = np.array([[1., 2., 0, 64, 0, 0, .8], [1.5, 2.5, 5, 41, 9, 0, 0], [1.5, 2.5, 1, 60, 8, 0, 0], [1.5, 2.2, 1, 60, 0, 0, .8], [2.6, 2.9, 3, 50, 4, 0, .5]], "float32"); y = (np.random.default_rng(0).normal(size=30 * 22050) * 3000).astype("int16")
    class Fixed:
        def uniform(s, a, b): return 0. if b > 5 else a
        def random(s): return 0.
        def choice(s, n, p=None): return 0
        def integers(s, a, b): return 0
    for kind, C in (("big", T.Lessons), ("tab", T.TabLessons)):
        d = C.__new__(C); d.S = [(y, notes, np.zeros(60))]; d.P = np.ones(1); d.src = np.zeros(1, int); d.sec = 8.; d.n = 8 * big.SR; d.K = int(round(8 * tn.FPS)); d.loud = {}; z = d.one(Fixed())
        fps = big.FPS if kind == "big" else tn.FPS; O, N = z[1], z[2]; X, Y = (z[3], z[4]) if kind == "big" else (z[6], z[7]); at = lambda t: int(round(t * fps)); assert O[at(1.), 43] > .8 and X[at(1.), 43] == 1; assert X[at(1.5), 20] == 0 and Y[at(2.), 20] == 0 and O[:, 20].max() == 0, "an unsure note must be left out"
        assert X[at(1.5), 39] == 1 and O[at(1.5), 39] > .5, "a labelled start stays even where a restrike is unsure"; assert O[:, 29].max() == 0, "dead notes are no notes"; assert X[at(5.)].min() == 1
        if kind == "tab": assert z[3][at(2.), 5] == -1 and z[8][at(1.5), 5] == 0 and z[3][at(5.), 5] == 0
    print("masks: unsure notes left out, labelled ones kept, for both kinds of listener")


def losses():
    net = tn.TabNet(dim=64, layers=1, heads=4, ch=(16, 16), sec=2.); K = int(round(2 * tn.FPS)); y = torch.randn(2, K * tn.HOP) * .1; O = torch.zeros(2, K + 1, 88); O[0, 50, 30] = 1; N = O.clone(); Z = torch.zeros(2, K + 1, 6, dtype=torch.long); P = torch.zeros(2, K + 1, 6); W = torch.ones(2, K + 1); o1, o2, z1 = torch.ones_like(O), torch.ones_like(O), torch.ones_like(P); net.eval(); torch.manual_seed(0)
    a = T.tab_loss(net, y, O, N, Z, P, W, o1, o2, z1, aug=0.); import train_tab; b, _ = train_tab.loss(net(y, 0.), O, N, Z, P, W); assert abs(float(a.mean() - b)) < .02 * float(b) + 1e-3, (float(a.mean()), float(b)); m = o1.clone(); m[0, 50, 30] = 0; assert T.tab_loss(net, y, O, N, Z, P, W, m, o2, z1, aug=0.)[0] < a[0]; print("losses: without masks the same as train_tab's %.3f, a masked frame costs nothing" % float(b))


if __name__ == "__main__": lessons(); held(); masks(); losses(); print("all fine")
