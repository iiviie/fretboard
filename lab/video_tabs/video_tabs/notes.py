"""One note format for every source: references, ground truth and pipeline output.

A note is a dict: t, off (seconds), string (0 = high e ... 5 = low E), fret, midi (sounding pitch at the attack).
"""
import json, re
from pathlib import Path

OPEN = [64, 59, 55, 50, 45, 40]  # E standard, high e first
NAMES = "eBGDAE"
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def note(t, off, string, fret, **k):
    return dict(t=float(t), off=float(off), string=int(string), fret=int(fret), midi=OPEN[string] + int(fret), **k)


def match(ref, est, tol=0.08, pitch=0.5, by=None):
    """Greedy one-to-one matching, closest onsets first. `by` adds a condition (e.g. same string)."""
    pairs = []
    for i, r in enumerate(ref):
        for j, e in enumerate(est):
            d = abs(r["t"] - e["t"])
            if d <= tol and abs(r["midi"] - e["midi"]) <= pitch and (by is None or by(r, e)):
                pairs.append((d, i, j))
    pairs.sort()
    ui, uj, out = set(), set(), []
    for d, i, j in pairs:
        if i not in ui and j not in uj:
            ui.add(i); uj.add(j); out.append((i, j))
    return out


def prf(n, nref, nest):
    p = n / nest if nest else 0.0
    r = n / nref if nref else 0.0
    return dict(p=round(p, 3), r=round(r, 3), f=round(2 * p * r / (p + r), 3) if p + r else 0.0)


def score(ref, est, tol=0.08, span=None):
    """note: right pitch at the right time. octave: same, any octave. tab: also the right string (so the right fret)."""
    if span:
        ref = [n for n in ref if span[0] <= n["t"] <= span[1]]
        est = [n for n in est if span[0] <= n["t"] <= span[1]]
    m = match(ref, est, tol)
    t = match(ref, est, tol, by=lambda r, e: r["string"] == e.get("string"))
    wrap = lambda ns: [dict(n, midi=n["midi"] % 12) for n in ns]
    o = match(wrap(ref), wrap(est), tol)
    s = prf(len(m), len(ref), len(est))
    return dict(nref=len(ref), nest=len(est), note=s, tab=prf(len(t), len(ref), len(est)),
                octave=prf(len(o), len(ref), len(est)), string_acc=round(len(t) / len(m), 3) if m else 0.0)


def load(path):
    return json.loads(Path(path).read_text())


def save(path, notes, **meta):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(dict(meta, notes=notes), indent=1))


def private(what):
    """which reel is which stays on the machine that has them: ids of other people's clips are not published (data/private.json)"""
    import json
    return json.loads((DATA / "private.json").read_text())[what]
