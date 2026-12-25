"""Fast self-checks of TabNet, no training and no EGDB needed (about half a minute).   python test_tab.py"""
import tempfile, time, numpy as np, torch
from pathlib import Path
from video_tabs import tabnet as tn
from video_tabs.notes import DATA, OPEN, note, score
import train_tab as tt
rows = lambda ns: np.array([[n["t"], n["off"], n["string"], n["midi"], 0, 0, 1] for n in ns], "float32").reshape(-1, 7)


def perfect(q, sec):
    """the answers a flawless network would give for these label rows: starts overstated, as the losses teach it"""
    O, N, S, P = tt.targets(q, 0., int(sec * tn.FPS) + 1); say = lambda t: tn.LEAN * t / (1 + (tn.LEAN - 1) * t); assert np.allclose(tn.chance(say(O)), O); return dict(onset=say(O), note=N, string=np.eye(tn.FRETS + 2, dtype="float32")[np.maximum(S, 0)], pick=say(P))


def made_up():
    """six-note chords, one pitch on two strings (together, and one struck while the other rings), quick repeats of one fret, strummed rolls"""
    o = []; t = .5
    for sh in ([0, 1, 0, 2, 3, 3], [0, 0, 1, 2, 2, 0], [3, 3, 4, 5, 5, 3]): o += [note(t + .008 * (5 - s), t + .9, s, f) for s, f in enumerate(sh)]; t += 1.
    o += [note(t, t + .5, 0, 0), note(t + .003, t + .5, 1, 5)]; t += 1; o += [note(t, t + .5, 1, 5), note(t + .025, t + .5, 2, 9)]; t += 1; o += [note(t, t + .9, 1, 5), note(t + .4, t + .9, 0, 0)]; t += 1.2
    for i in range(12): o.append(note(t, t + .07, 4, 7)); t += .08
    for i in range(8): o += [note(t, t + .11, 5, 0), note(t, t + .11, 4, 2), note(t, t + .11, 3, 2)]; t += .12
    o += [note(t, t + 2, 5, 3), note(t + .5, t + 1, 0, 22), note(t + 1., t + 1.4, 0, 20)]; return o, t + 3


def test_decode():
    o, sec = made_up(); e = tn.decode(perfect(rows(o), sec)); s = score(o, e); assert s["note"]["f"] == 1 and s["tab"]["f"] == 1 and len(e) == len(o), s
    bad = [(n, x) for n in o for x in [min((x for x in e if x["string"] == n["string"]), key=lambda x: abs(x["t"] - n["t"]))] if abs(x["t"] - n["t"]) > .008 or abs(x["off"] - n["off"]) > .05]; assert not bad, bad[:3]; assert all(n["midi"] == OPEN[n["string"]] + n["fret"] for n in e)
    p = perfect(rows(o), sec); g = tn.strings(p, o); assert (g.argmax(1) == [n["string"] for n in o]).mean() > .97 and np.allclose(g.sum(1), 1), (g.argmax(1) == [n["string"] for n in o]).mean(); print("made-up notes: all", len(o), "back, on their strings; strings() %.3f" % (g.argmax(1) == [n["string"] for n in o]).mean())
    p["string"] = np.roll(p["string"], 1, 2); e = tn.decode(p); assert score(o, e)["note"]["f"] > .9 and all(n["midi"] == OPEN[n["string"]] + n["fret"] for n in e); by = {}  # a string map that is a fret off: the pitch map wins
    for n in e: assert n["t"] - by.get(n["string"], -9) > .03, n; by[n["string"]] = n["t"]
    low = perfect(rows([note(1., 2., 5, -2)]), 3); e = tn.decode(low); assert [(n["midi"], n["string"], n["fret"]) for n in e] == [(38, 5, -2)], e; r = np.random.default_rng(0); z = {k: r.random(v.shape).astype("float32") for k, v in p.items()}; e = tn.decode(z, .9); q = {}
    for n in e: assert n["t"] - q.get(n["string"], -9) > 1e-6 and n["off"] > n["t"], n; q[n["string"]] = n["t"]
    assert tn.decode({k: v * 0 for k, v in z.items()}) == [] and tn.strings(z, []).shape == (0, 6)


def test_low():
    """guitars tuned down: a chord keeps all its notes, each on a string of its own, also where that string does not go so low as far as we know"""
    n = 0
    for down in ([1] * 6, [2] * 6, [3] * 6, [0] * 5 + [2], [1] * 5 + [3], [2] * 5 + [4], [3] * 5 + [5]):
        for sh in ([0, 0, 1, 2, 2, 0], [3, 0, 0, 0, 2, 3], [None, None, None, 0, 0, 0], [None, None, None, 1, 1, 1], [None, None, None, 2, 2, 2]):
            o = [note(1 + .006 * (5 - s), 2, s, f - down[s]) for s, f in enumerate(sh) if f is not None]; e = tn.decode(perfect(rows(o), 3)); n += 1; assert len(e) == len(o) == len({x["string"] for x in e}) and score(o, e)["note"]["f"] == 1, (down, sh, e)
    print("tuned down: %d chords whole" % n)


def test_twins():
    """one strike that could be on either of two strings is one note, a strike on both is two"""
    for p1, p2, h1, h2, n in ((.68, .60, .5, .5, 1), (.75, .75, .6, .6, 1), (.97, .93, .9, .9, 2)):
        p = perfect(rows([note(1, 2, 1, 5)]), 3); c = int(round(tn.FPS)); p["pick"][:] = 0; p["string"][:] = 0; p["string"][..., 0] = 1
        for s, f, a, h in ((1, 5, p1, h1), (2, 9, p2, h2)): p["pick"][c - 1:c + 2, s] = np.array([.6, 1, .6]) * a; p["string"][c:2 * c, s, f + 1] = h; p["string"][c:2 * c, s, 0] = 1 - h
        e = tn.decode(p); assert len(e) == n and e[0]["midi"] == 64, (p1, p2, e)
    print("twins: only where both strings were struck")


def test_takes(sets=("b/000", "b/007"), n=30):
    F_ = []
    for s in sets:
        d = DATA / "synth" / s
        if not d.exists(): print(s, "not here, skipped"); continue
        z = np.load(d / "labels.npz")
        for i in range(n):
            q = z["notes"][z["take"] == i]; q = tt.audible(q); q = q[q[:, 0] < 29.9]
            if len(q): r = [dict(t=float(x[0]), off=float(x[1]), midi=int(x[3]), string=int(x[2])) for x in q]; p = perfect(q, 30.); s_ = score(r, tn.decode(p)); F_.append((tt.standard(q), s_["note"]["f"], s_["tab"]["f"], np.mean(tn.strings(p, r).argmax(1) == q[:, 2]), i))
    if not F_: print("perfect targets: skipped, none of the takes are here"); return
    k = np.array(F_, float); y = k[k[:, 0] > 0]; print("perfect targets of %d takes -> notes F %.4f (worst %.3f), on the right string %.4f, strings() %.4f" % (len(k), k[:, 1].mean(), k[:, 1].min(), y[:, 2].mean(), y[:, 3].mean())); assert k[:, 1].mean() >= .98 and y[:, 2].mean() >= .98 and y[:, 3].mean() >= .97, sorted(F_, key=lambda x: x[1])[:5]


def test_front():
    f = tn.Front(); t = torch.arange(tn.SR * 2) / tn.SR; m = 45; h = 440 * 2 ** ((m - 69) / 12); y = sum(torch.sin(2 * np.pi * h * k * t) / k for k in range(1, 12)) * (t > 1); X = f(y[None].float())[0]; assert X.shape == (24, len(y) // tn.HOP + 1, tn.PITCHES * tn.B)
    c = (m - tn.LOW) * tn.B + 1; i = int(1.5 * tn.FPS)
    for w in range(3):
        for k, a in enumerate(tn.HARM):
            if a >= 1 and (w == 0 or a * h > 300): x = X[w * 8 + k, i]; assert x[c] >= x[c - 4:c + 5].max() - .12, (w, a, x[c - 4:c + 5])  # every overtone of the note lands on the note's own row
    e = X[16:, :, c].amax(0); on = int(torch.nonzero(e > e.max() - .5)[0]); assert abs(on / tn.FPS - 1) < .02, on / tn.FPS
    y = y[None].float(); a = f(y); assert (f(y, aug=1.) - a).abs().mean() > .02 and torch.equal(f(y, aug=0.), a); print("front: overtones line up, clock right")


def test_net():
    torch.manual_seed(0); net = tn.TabNet(); n = sum(p.numel() for p in net.parameters()); assert 6e6 < n < 12e6; small = tn.TabNet(dim=64, layers=1, heads=4, ch=(8, 16), sec=3.).eval(); r = np.random.default_rng(0); y = (r.normal(size=tn.SR * 7 + 123) * np.repeat(r.random(1000), 160)[:tn.SR * 7 + 123]).astype("float32")
    p = tn.posteriors(small, y, tn.SR); T = len(y) // tn.HOP + 1; assert {k: v.shape for k, v in p.items()} == dict(onset=(T, 88), note=(T, 88), string=(T, 6, 24), pick=(T, 6)) and np.allclose(p["string"].sum(-1), 1, atol=1e-4)
    q = tn.posteriors(small, y[:tn.SR // 2], 22050); assert len(q["onset"]) == tn.SR // 2 // tn.HOP + 1; assert len(tn.posteriors(small, np.stack([y, y], 1).repeat(2, 0), 44100)["onset"]) == T
    class Echo(torch.nn.Module):  # says at every frame how loud it was there: the windows must be sewn together without a shift, and quiet stay quiet
        def __init__(s): super().__init__(); s.cfg = dict(sec=3.); s.x = torch.nn.Parameter(torch.zeros(1))
        def forward(s, y, aug=0.): e = torch.nn.functional.pad(y, (128, 128)).unfold(1, 256, 256).square().mean(-1).div(100).clamp(1e-7, .99).logit(); return dict(onset=e[..., None].expand(-1, -1, 88), note=e[..., None].expand(-1, -1, 88), string=torch.zeros(*e.shape, 6, 24), pick=e[..., None].expand(-1, -1, 6))
    y[:tn.SR * 4] *= .01; z = y / np.abs(y).max(); z = z / tn.loud(z, int(round(3 * tn.FPS)) * tn.HOP); want = np.array([np.square(np.pad(z, (128, 256))[i * 256:i * 256 + 256]).mean() for i in range(T)]) / 100; got = tn.posteriors(Echo(), y, tn.SR)["onset"][:, 0]; assert np.abs(got - want)[1:-2].max() < 1e-4, np.abs(got - want).max()
    k = int(4 * tn.FPS); assert got[k + 2:].mean() > 5e3 * got[2:k - 2].mean() and .002 < got[k + 2:].mean() < .02, (got[:k].mean(), got[k:].mean()); assert np.allclose(tn.posteriors(Echo(), y * .05, tn.SR)["onset"][:, 0], got, rtol=1e-3)  # one loudness for the clip: a pause is not turned up, how loud the file is does not matter
    with tempfile.TemporaryDirectory() as d: tn.save(small, Path(d) / "x.pt", step=1); b = tn.load(Path(d) / "x.pt"); assert b.cfg == small.cfg and np.abs(tn.posteriors(b, y, tn.SR)["note"] - p["note"]).max() < .01
    x = torch.from_numpy(y[:tn.SR * 3])[None]; a = small(x)
    with torch.autocast("cpu", torch.bfloat16): h = small(x)
    assert all(v.dtype == torch.float32 for v in h.values()) and all((a[k] - h[k]).abs().max() < .3 for k in a), {k: float((a[k] - h[k]).abs().max()) for k in a}  # half precision in the convolutions changes nothing that matters
    assert a["onset"].sigmoid().max() < .05 and a["string"].softmax(-1)[..., 0].min() > .5; print("network: %.2f M parameters, windows join, saves and loads, half precision safe" % (n / 1e6))


def test_train():
    q = lambda *a: np.array([[1, 2, s, m, k, 0, 1] for s, m, k in a], "float32"); assert tt.standard(q((0, 64, 0), (5, 40, 0), (3, 0, 4))) and not tt.standard(q((0, 63, 0), (5, 45, 0))) and not tt.standard(q((0, 65, 0), (5, 38, 0)))
    O, N, S, P = tt.targets(q((0, 63, 0), (4, 47, 0)), .5, 200); assert set(S[:, 0]) == {0, -1} and set(S[:, 4]) == {0, 3} and P[:, [0, 4]].max(0).min() > .8 and O.max() > .8 and N.sum() > 100  # a semitone below its string: no fret to name, but the string was struck; the rest of the take teaches all it has
    x = q((0, 64, 0)); x[0, 1] = .9; O, N, S, P = tt.targets(x, .5, 200); assert not O.any() and not N.any() and not S.any() and not P.any()  # cut off before it starts: never heard
    O, N, S, P = tt.targets(q((0, 64 + 24, 0)), .5, 200); assert set(S[:, 0]) == {0, -1} and O.max() > .8  # fret 24: heard, but there is no name for it
    r = np.random.default_rng(0); o = [note(.5, 1.5, 1, 5), note(.5, 1.5, 0, 0), note(1., 1.5, 5, 0)]; z = [torch.from_numpy(x)[None] for x in tt.targets(rows(o), 0., 200)]; W = torch.ones(1, 200); s = torch.nn.functional.one_hot(z[2], 24).float() * 20
    good = dict(onset=torch.logit(z[0], 1e-6), note=torch.logit(z[1], 1e-6), string=s, pick=torch.logit(z[3], 1e-6)); l, e = tt.loss(good, *z, W); bad, _ = tt.loss({**good, "string": s.roll(1, 2)}, *z, W); assert bad > l + 1 and e["string"] < .01 and e["which"] < .4, (l, e)
    hid = [z[0], z[1], z[2] * 0 - 1, z[3]]; x = {k: v.clone().requires_grad_() for k, v in good.items()}; l, _ = tt.loss(x, *hid, W); l.backward(); assert x["string"].grad.abs().sum() == 0 and x["pick"].grad.abs().sum() > 0 and x["onset"].grad.abs().sum() > 0  # what is off the neck teaches no fret, the rest still does
    if (DATA / "synth/b/000").exists():
        d = tt.Takes(["b/000"], 4., 6); y, *_ = d.batch(np.random.default_rng(0), 12); l = [tn.loud(np.asarray(d.S[i][0], "float32") / 32000, 4 * tn.SR) for i in range(6)]; assert y.shape == (12, d.K * tn.HOP) and max(d.loud) < 6 and all(abs(d.loud[i] / l[i] - 1) < .05 for i in d.loud) and .3 < y.square().mean(1).sqrt().max() < 1.5
    y = torch.ones(400, 199 * tn.HOP); a = [torch.ones(400, 200, 88), torch.ones(400, 200, 88), torch.ones(400, 200, 6).long(), torch.ones(400, 200, 6), torch.zeros(400, 200)]; y, O, N, S, P, W = tt.rest(y, *a); m = W > 0; v = y.view(400, 199, tn.HOP)[:, :, 128].abs()
    assert .05 < m.any(1).float().mean() < .35 and m.all(1).float().mean() > .02 and not O[m].any() and not N[m].any() and not S[m].any() and not P[m].any() and O[~m].all() and v[m[:, :-1] & m[:, 1:]].max() < .04 and v[~m[:, :-1] & ~m[:, 1:]].min() == 1 and S.dtype == torch.int64  # pauses: quiet, and nothing to hear in them
    g = tt.Guard()
    try:
        for i in range(9): g(i, float("nan"), 1.)
        raise AssertionError("no stop")
    except SystemExit as e: assert "STOPPED" in str(e)
    g = tt.Guard()
    try:
        for i in range(2000): g(i, 1. if i < 400 else 9., 1.)
        raise AssertionError("no stop")
    except SystemExit as e: assert "diverged" in str(e)
    print("labels, loss and guard as meant")


if __name__ == "__main__":
    t = time.time(); torch.set_num_threads(3)
    for f in (test_decode, test_low, test_twins, test_takes, test_front, test_net, test_train): f()
    print("all fine, %.0f s" % (time.time() - t))
