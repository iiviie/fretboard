"""speed.py for the sound: what today's code hears on some clips is kept once, and a faster version has to hear it again.
python speed_sound.py gold DIR [CLIP...]     run the code that lies in DIR, twice (does it say the same both times?), keep it in data/speed/sound   --once: a long clip, once
python speed_sound.py check [CLIP...]        run the code as it is now and hold it against that: notes, strings, expected score, and how far each listener is off
        --code DIR: the code that lies there instead (the old one again: how much do the times swing?)   --times: where the time goes, step by step
Clips: names in data/speed/sound/clips.json ({name: guitar.flac}). Every run is a fresh Python, as in reel.sh; seconds are its whole life, imports and weights included; memory is the most it ever held, graphics memory too."""
import sys, os, re, json, time, pickle, subprocess; from pathlib import Path
HERE = Path(__file__).resolve().parent; G = HERE / "data/speed/sound"; STEPS = "judge.listen ear.posteriors ear.spectra bp.posteriors big.load big.posteriors tabnet.load tabnet.posteriors teach.load teach.posteriors hear.evidence strum.rule strike.really bend.find bend.ready bend.tuning bend.follow ear.how hear.voices pan.two pan.apart".split()


def one(wav, out, times):
    """in a fresh Python, with the code of the folder it stands in"""
    t0 = time.time(); c0 = time.process_time(); sys.path[0] = os.getcwd(); import importlib, tab; from video_tabs import hear; t1 = time.time(); P = []; S = {}; ev = hear.evidence
    def keep(*a, **k): p = ev(*a, **k); P.append({n: v for n, v in p.items() if n != "tab"} | {"tab_" + n: v for n, v in p.get("tab", {}).items()}); return p
    hear.evidence = keep
    if times:
        def clock(m, n):
            f = getattr(m, n)
            def g(*a, **k):
                t, c = time.time(), time.process_time(); r = f(*a, **k); s = S.setdefault(f"{m.__name__.split('.')[-1]}.{n}", [0, 0., 0.]); s[0] += 1; s[1] += time.time() - t; s[2] += time.process_time() - c; return r
            setattr(m, n, g)
        for x in STEPS:
            m, n = x.split("."); m = importlib.import_module("video_tabs." + m)
            if hasattr(m, n): clock(m, n)
    h = tab.hear(wav); pickle.dump(dict(heard=h, sure=dict(tab.SURE), maps=P, load=t1 - t0, hear=time.time() - t1, cpu=time.process_time() - c0, steps=S), open(out, "wb"))


def run(code, wav, times=False):
    out = G / "last.pkl"; t = time.time(); r = subprocess.run(["/usr/bin/time", "-l", sys.executable, str(HERE / "speed_sound.py"), "_one", str(wav), str(out), str(int(times))], cwd=code, capture_output=True, text=True, env=dict(os.environ, OMP_NUM_THREADS="2")); wall = time.time() - t
    if r.returncode: sys.exit(r.stderr[-3000:])
    f = lambda p: float(re.search(p, r.stderr)[1]); return dict(pickle.load(open(out, "rb")), wall=wall, cpu=f(r"([\d.]+) user") + f(r"([\d.]+) sys"), gb=f(r"(\d+)\s+peak memory footprint") / 1e9, said=re.split(r"[\d.]+ real", r.stderr)[0].strip())


def verdict(a, b):
    """what differs between two runs: nothing, float noise (how much), or notes"""
    import numpy as np; o = []
    if [k for k, _ in a["heard"]] != [k for k, _ in b["heard"]]: return "DIFFERENT guitars"
    x, y = ([n for _, ns in q["heard"] for n in ns] for q in (a, b)); key = lambda n: (round(float(n["t"]), 4), int(n["midi"]), n["how"], n.get("peak")); same = len(x) == len(y) and [key(n) for n in x] == [key(n) for n in y]; far = lambda k: max((np.abs(np.asarray(m[k], float) - np.asarray(n[k], float)).max() for m, n in zip(x, y) if m.get(k) is not None and n.get(k) is not None), default=0.)
    if same: o.append("%d notes, all the same" % len(x) + (" to the bit" if all(set(m) == set(n) and all(np.array_equal(m[k], n[k]) for k in m) for m, n in zip(x, y)) else ": conf within %.1g, end within %.1g s, string sound within %.1g, likeliest string changed for %d" % (far("conf"), far("off"), far("voice"), sum(m.get("voice") is not None and int(np.argmax(m["voice"])) != int(np.argmax(n["voice"])) for m, n in zip(x, y)))))
    else: A, B = {key(n) for n in x}, {key(n) for n in y}; o.append("DIFFERENT: %d notes, were %d; only before: %s; only now: %s" % (len(y), len(x), sorted(A - B, key=str)[:6], sorted(B - A, key=str)[:6]))
    o.append("expects %s" % ("the same" if a["sure"] == b["sure"] else f"{b['sure']}, was {a['sure']}")); d = {} if len(a["maps"]) == len(b["maps"]) else {"how many": 9.}
    for p, q in zip(a["maps"], b["maps"]):
        for k in p.keys() | q.keys():
            if k not in p or k not in q or np.shape(p[k]) != np.shape(q[k]): e = 9.
            else: u, v = np.asarray(p[k], float), np.asarray(q[k], float); e = 0. if np.array_equal(u, v, equal_nan=True) else float(np.abs(u - v).max())
            d[k] = max(d.get(k, 0.), e if np.isfinite(e) else 9.)
    w = max(d, key=d.get, default=None)
    o.append("maps equal to the bit" if not d or not d[w] else "maps within %.1g (%s)" % (d[w], w)); return "; ".join(o)


def told(r): return "%.1f s (%.1f to start, %.1f to hear), CPU %.1f s, %.1f GB" % (r["wall"], r["load"], r["hear"], r["cpu"], r["gb"])


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["_one"]: one(a[1], a[2], a[3] == "1"); sys.exit()
    if a[:1] not in (["gold"], ["check"]): sys.exit(__doc__)
    C = json.loads((G / "clips.json").read_text()); times = "--times" in a; code = Path(a[a.index("--code") + 1]).resolve() if "--code" in a else HERE
    if a[0] == "gold":
        code = Path(a[1]).resolve()
        for c in [x for x in a[2:] if x in C] or C:
            r = run(code, HERE / C[c]); pickle.dump(r, open(G / f"{c}.gold", "wb")); print(f"{c}: {told(r)}", flush=True)
            if "--once" not in a: s = run(code, HERE / C[c]); print(f"   again: {told(s)} | {verdict(r, s)}", flush=True)
    else:
        for c in [x for x in a[1:] if x in C] or C:
            g = pickle.load(open(G / f"{c}.gold", "rb")); r = run(code, HERE / C[c], times); print(f"{c}: {told(r)}, was {told(g)} | {verdict(g, r)}" + (f" | said: {r['said'][:300]}" if r["said"] else ""), flush=True)
            for k, (n, s, z) in r["steps"].items(): print("   %-20s x%-4d %7.2f s  CPU %7.2f s" % (k, n, s, z))
