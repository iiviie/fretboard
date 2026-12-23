"""The test set of the strum round. Nothing in it is ever trained on; the exam and EGDB's RealData stay out of it.
  real_*   real barre chords (IDMT-SMT-Guitar, two guitars no listener knows, every note labelled), slow and struck again fast, clean / crunch / high gain
  built_*  the same chords put together from the same guitars' single notes: is the strummer true to life?
  gen_*    whole takes of the strummer with those guitars, held-back voicings, other stroke patterns and another amp (strummer.take(held=True))
  egdb_*   EGDB's held-out pieces with audited labels (strum_audit.py egdb held): what the audit found counts as a note, what it is unsure of counts neither way
  old_*    dev and rest as before (Guitar-TECHS player 3, Astra's clips): the guard for single lines and distortion
  what_*   one thing changed at a time, to see what makes strums hard (python strum_dev.py what)
python strum_dev.py make real|gen|what|egdb|old      python strum_dev.py split (over a band, through the splitter; GPU)
python strum_dev.py hear TAG [--minutes 7] [--only PREFIX] [--big A.pth,B.pth] [--tab C.pt,...]    what listeners hear in each (GPU; stops itself, goes on where it was next time)
python strum_dev.py score TAG [TAG...] [--by]"""
import os; os.environ.setdefault("OMP_NUM_THREADS", "1")
import sys, json, time, pickle, warnings; warnings.simplefilter("ignore"); import numpy as np, soundfile as sf
from pathlib import Path
from video_tabs import strummer; from video_tabs.notes import DATA, OPEN
from exp_strum_data import own
SR = 44100; O = DATA / "strumdev"; AMPS = ("clean", "crunch", "gain")
rig = lambda y, g, seed: (own(y, np.random.default_rng(9000 + seed), g) if g else y).astype("float32")


def put(name, y, rows, **meta):
    """rows: [t, off, string, midi, kind, ...]"""
    O.mkdir(exist_ok=True); sf.write(O / f"{name}.flac", y / (np.abs(y).max() + 1e-9) * .9, SR); (O / f"{name}.json").write_text(json.dumps(dict(meta, notes=[dict(t=float(q[0]), off=float(q[1]), string=int(q[2]), midi=int(q[3]), fret=int(q[3]) - OPEN[int(q[2])]) for q in rows if q[4] != 4])))


def chords():
    """[(guitar, sound 2.5 s, [(t, off, string, midi)])]"""
    from make_more_strings import notes, D
    for d, w in (("Fender Strat Clean Neck SC Chords", "F1"), ("Ibanez Power Strat Clean Bridge HU Chords", "I1")):
        for x in sorted((D / "idmt-guitar/dataset1" / d / "annotation").glob("*.xml")):
            y, sr = sf.read(x.parent.parent / "audio" / (x.stem + ".wav"), dtype="float32"); assert sr == SR; yield w, y / (np.abs(y).max() + 1e-9), [(n["t"], n["off"], n["s"], n["m"]) for n in notes(x)]


def real():
    C = {}
    for w, y, N in chords(): C.setdefault(w, []).append((y, N))
    for w, L in C.items():
        r = np.random.default_rng(7); L = [L[i] for i in r.permutation(len(L))]
        for pace, (gap, times) in dict(slow=(1.3, 1), fast=(.36, 4)).items():
            T = len(L) * times * gap + 1; a, b = np.zeros(int(T * SR), "float32"), np.zeros(int(T * SR), "float32"); rows = []; ev = []; t = .3
            for y, N in L:
                t0 = min(q[0] for q in N)
                for k in range(times):
                    s = int((t0 - .02) * SR); x = y[s:s + int((gap + .012) * SR)].copy(); f = int(.01 * SR); x[-f:] *= np.linspace(1, 0, f); x[:200] *= np.linspace(0, 1, 200); p = int((t - .02) * SR); a[p:p + len(x)] += x
                    for q in N: rows.append((t + q[0] - t0, t + gap, q[2], q[3], 0)); ev.append(dict(t=t + q[0] - t0, off=t + gap, s=q[2], m=q[3], kind=0, vel=.8))
                    t += gap
            b, rb, _, _ = strummer.render(np.random.default_rng(11), ev, T, held=True, who=w, detune=.03, tilt=0., drop=0)
            for g, n in enumerate(AMPS): put(f"real_{w}_{pace}_{n}", rig(a, g, g), rows, guitar=w, pace=pace, amp=n); put(f"built_{w}_{pace}_{n}", rig(b, g, g), rows, guitar=w, pace=pace, amp=n)
    print("real and built", len(list(O.glob("real_*.flac"))), len(list(O.glob("built_*.flac"))))


def gen(n=24):
    for i in range(n): y, rows, P, m = strummer.take(990_000 + i, 30., held=True, drive=i % 3); put(f"gen_{i:02d}_{AMPS[i % 3]}", y, rows, amp=AMPS[i % 3], **{k: str(v) for k, v in m.items() if k != "style"})
    print("generated", n)


def egdb_():
    """one real amp and four split versions of each piece (exp_strum_data.py), linked, and today's evidence taken over"""
    import egdb, exp_strum_data as X; n = 0
    for i in X.PIECES:
        q = np.load(DATA / f"audit/egdb_{i}.npy"); N = [dict(t=float(a), off=float(b), string=int(s), midi=int(m), fret=int(m) - OPEN[int(s)]) for a, b, s, m, v, k in q if k < 2]; U = [[float(a), int(m)] for a, b, s, m, v, k in q if k >= 2]; T = [x["t"] for x in N]; g = np.mean([sum(abs(t - u) < .05 for u in T) <= 2 for t in T]) > .9
        for v in "rwxyz":
            k = f"egdb_{'lines' if g else 'strums'}_{i:03d}{v}"; f = O / f"{k}.flac"; src = X.O / f"ed{i:03d}{v}"
            if not src.with_suffix(".flac").exists(): continue
            if not f.exists(): os.link(src.with_suffix(".flac"), f)
            (O / f"{k}.json").write_text(json.dumps(dict(notes=N, ignore=U, span=[N[0]["t"] - .1, N[-1]["off"]]))); e = X.O / f"ev_ed{i:03d}{v}.pkl"; h = O / f"ev_now_{k}.pkl"; n += 1
            if e.exists() and not h.exists(): pickle.dump(pickle.load(open(e, "rb"))["p"], open(h, "wb"))
    print("egdb", n)


def old():
    from ladder import D_, R_; from evaluate import clip as was; n = 0
    for k in D_ + R_:
        y, sr, r, sp = was(k); f = O / f"old_{k}.flac"; n += 1
        if not f.exists(): sf.write(f, y / np.abs(y).max() * .9, sr)
        (O / f"old_{k}.json").write_text(json.dumps(dict(notes=[dict(t=x["t"], off=x["off"], string=x.get("string", 0), midi=x["midi"], fret=x.get("fret", 0)) for x in r], span=list(sp)))); h = O / f"ev_now_old_{k}.pkl"; e = DATA / f"judge/allTF_{k}.pkl"
        if e.exists() and not h.exists(): pickle.dump(pickle.load(open(e, "rb"))["p"], open(h, "wb"))
    print("old", n)


def split_():
    """gen and slow/fast real ones over a band that is not the exam's"""
    from make_split import backings, split; B = backings(exam=False)
    for k in sorted(f.stem for f in O.glob("*.flac") if f.stem[:4] in ("real", "gen_") and not f.stem.endswith("_split")):
        f = O / f"{k}_split.flac"
        if f.exists(): continue
        if time.time() - T0 > MIN * 60: print("turn over"); return
        r = np.random.default_rng(abs(hash(k)) % 2 ** 31 if False else sum(map(ord, k))); y, _ = sf.read(O / f"{k}.flac", dtype="float32"); b = None
        while b is None:
            q = B[r.integers(len(B))]; n = sf.info(q).frames; m = min(n, len(y))
            if sf.info(q).samplerate != SR or n < 10 * SR: continue
            z, _ = sf.read(q, start=int(r.integers(0, n - m + 1)), frames=m, dtype="float32", always_2d=True); z = np.repeat(z, 2, 1) if z.shape[1] == 1 else z; e = np.sqrt((z ** 2).mean()); b = np.pad(z / e, ((0, len(y) - m), (0, 0)), mode="wrap") if e > .01 else None
        x = (y / np.sqrt((y ** 2).mean()))[:, None] + b * 10 ** (-r.uniform(0, 6) / 20); s = split(np.tanh(x / np.abs(x).max() * 1.2).astype("float32"), O / "tmp").mean(1)[:len(y)]; sf.write(f, s / np.abs(s).max() * .9, SR); (O / f"{k}_split.json").write_text((O / f"{k}.json").read_text()); print(k, flush=True)


def ref(k):
    """notes, what counts neither way [[t, midi]], span"""
    j = json.loads((O / f"{k}.json").read_text()); N = []
    for n in sorted(j["notes"], key=lambda n: n["t"]):  # one pitch on two strings at once can only be written once
        if not any(m["midi"] == n["midi"] and n["t"] - m["t"] < .07 for m in N[-6:]): N.append(n)
    j["notes"] = N; i = sf.info(O / f"{k}.flac"); e = i.frames / i.samplerate - .1; a, b = j.get("span", (0., e)); return j["notes"], j.get("ignore", []), (a, min(b, e))


def clip(k): y, sr = sf.read(O / f"{k}.flac", dtype="float32"); r, _, sp = ref(k); return y / (np.percentile(np.abs(y), 99.8) + 1e-9), sr, r, sp


def hear(tag, bigs, tabs, only):
    """the five listeners' evidence as hear.evidence gives it (tab: several checkpoints, their mean)"""
    from video_tabs import hear as H; n = 0
    for f in sorted(O.glob("*.flac")):
        k = f.stem; g = O / f"ev_{tag}_{k}.pkl"
        if g.exists() or only and not k.startswith(tuple(only.split(","))): continue
        if time.time() - T0 > MIN * 60: print("turn over,", n, "done"); return
        y, sr, r, sp = clip(k); p = H.evidence(y, sr, bigs, tabs); p.pop("tab"); q = {a: np.asarray(p[a], "float16") for a in ("onset", "soft", "note", "bo", "bn", "go", "gn", "d_on", "d_n", "t_on", "t_n")}; pickle.dump(q, open(str(g) + ".part", "wb")); os.replace(str(g) + ".part", g); n += 1; print(k, flush=True)
    print("all done", n)


def table(tags, by=None, only=None):
    """recall and precision with today's decision step (strum.rule); by string and by how many go together"""
    from video_tabs import strum; from exp_strum import quick, together; G = {}
    for tag in tags:
        for f in sorted(O.glob(f"ev_{tag}_*.pkl")):
            k = f.stem[len(tag) + 4:]
            if only and not k.startswith(tuple(only.split(","))): continue
            r, ign, sp = ref(k); p = {a: v.astype("float32") for a, v in pickle.load(open(f, "rb")).items()}; c, N, z, K, _ = strum.rule(p); e = [c[i] for i in K if sp[0] <= c[i]["t"] <= sp[1]]; r = [n for n in r if sp[0] <= n["t"] <= sp[1]]; m = quick(r, e); ok_ = {j for _, j in m}; e = [x for j, x in enumerate(e) if j in ok_ or not any(x["midi"] == b and abs(x["t"] - a) < .1 for a, b in ign)]; m = quick(r, e); hit = {i for i, _ in m}; s = together([n["t"] for n in r]); name = (tag, by(k) if by else k)
            d = G.setdefault(name, dict(f=[], S=np.zeros((6, 2)), Z=np.zeros((7, 2)), n=0, e=0, ok=0, big=np.zeros((6, 2)))); d["f"].append(2 * len(m) / max(1, len(r) + len(e))); d["n"] += len(r); d["e"] += len(e); d["ok"] += len(m)
            for i, n in enumerate(r):
                d["Z"][min(6, s[i])] += (1, i in hit); d["S"][n["string"]] += (1, i in hit)
                if s[i] >= 5: d["big"][n["string"]] += (1, i in hit)
    q = lambda A: " ".join("%.2f" % (b / a) if a > 9 else " -  " for a, b in A)
    print("%-34s %5s %5s %5s | strums of 5-6, recall high e .. low E | recall by 1..6 together" % ("", "F", "R", "P"))
    for (t, k), d in G.items(): print("%-34s %.3f %.3f %.3f | %s | %s" % (f"{t} {k}"[:34], np.mean(d["f"]), d["ok"] / max(1, d["n"]), d["ok"] / max(1, d["e"]), q(d["big"]), q(d["Z"][1:])))


def kindof(k):
    q = k.split("_"); amp = next((w for w in q if w in AMPS), "")
    if q[0] == "egdb": return f"egdb {q[1]} {'amp' if k[-1] == 'r' else 'split'}"
    if q[0] == "old": return "old " + (q[1] if q[1][:2] != "gt" else "gt " + q[2])
    if q[0] == "what": return "what " + k[5:]
    return " ".join(x for x in (q[0], q[2] if q[0] in ("real", "built") else "", amp, "split" if q[-1] == "split" else "") if x)


if __name__ == "__main__":
    A = sys.argv; opt = lambda n, d: A[A.index(n) + 1] if n in A else d; MIN = float(opt("--minutes", 7)); T0 = time.time(); L = DATA / "models/live"
    if A[1] == "make": dict(real=real, gen=gen, egdb=egdb_, old=old, what=lambda: __import__("strum_what").make())[A[2]]()
    elif A[1] == "split": split_()
    elif A[1] == "hear": hear(A[2], opt("--big", f"{L / 'g.pth'},{L / 'f.pth'}").split(","), opt("--tab", str(L / "tab.pt")), opt("--only", None))
    else: tags = [a for a in A[2:] if a[:2] != "--" and a != opt("--only", None)]; table(tags, kindof, opt("--only", None))
