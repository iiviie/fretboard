"""One table for every method. dev = killshot, reflections, gt01-06; test = the rest (only for a final candidate).

    python evaluate.py bp salience model:models/x.onnx fused:models/x.onnx [--test]
"""
import sys, numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from video_tabs.notes import DATA, load, score

DEV = ["killshot", "reflections"] + [f"gt{n:02d}_{k}" for k in ("di", "amp", "mix") for n in range(1, 7)]
HG = [f"gt{n:02d}_hg" for n in range(1, 7)]  # dev: the held-out player through heavy distortion
TEST = ["zeher_yt", "zeher_ig", "avivi_both"] + [f"gt{n:02d}_{k}" for k in ("di", "amp") for n in range(7, 13)] + ["gt07_mix", "gt08_mix"]


def clip(k):
    """mono audio, sr, reference notes, the span that is scored"""
    p = DATA / (f"audio/{k}.wav" if k[-3:] in ("_di", "amp", "_hg") else f"sep/megaguitar/{k.split('_g')[0].split('_both')[0]}/guitar.wav")
    y, sr = sf.read(p, dtype="float32"); y = y.mean(1) if y.ndim > 1 else y
    r = load(DATA / f"ref/{k[:4] if k[:2] == 'gt' else k}.json")["notes"]
    end = min(r[-1]["off"], len(y) / sr - .1)
    return y / (np.percentile(np.abs(y), 99.8) + 1e-9), sr, r, (r[0]["t"] - .1, end)


def bp(y, sr, on=.6, fr=.3):
    from base import decode
    from video_tabs.bp import posteriors
    return decode(posteriors(np.clip(y * .8, -1, 1), sr), on, fr)


def salience(y, sr):
    from video_tabs import lead, articulate
    return articulate.notes(lead.transcribe(y, sr, voice=.32, jump=3.0, full=True)[1])


def one(a):
    k, m = a; y, sr, r, sp = clip(k)
    if m.startswith("bp"): n = bp(y, sr, float(m[2:] or .6))
    elif m == "salience": n = salience(y, sr)
    else:
        from video_tabs import ear
        n = ear.transcribe(y, sr, m.split(":", 1)[1], fuse=m.startswith("fused"))
    return score(r, n, span=sp)


def group(k): return k if k[:2] != "gt" else "gt_" + k[5:]


def table(methods, clips, workers=4, show=True):
    jobs = [(k, m) for m in methods for k in clips]
    with ProcessPoolExecutor(workers) as ex: R = dict(zip(jobs, ex.map(one, jobs)))
    G = list(dict.fromkeys(map(group, clips))); out = {}
    for m in methods:
        row = {g: [np.mean([R[k, m][w][z] for k in clips if group(k) == g]) for w, z in (("note", "p"), ("note", "r"), ("note", "f"), ("octave", "f"))] for g in G}
        out[m] = row
        if show: print(f"{m[-34:]:34s} mean {np.mean([v[2] for v in row.values()]):.3f} |", "  ".join(f"{g} {p:.2f}/{r:.2f}={f:.3f} (8va {o:.2f})" for g, (p, r, f, o) in row.items()), flush=True)
    return out, R


if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x[:2] != "--"]; _, R = table(a, TEST if "--test" in sys.argv else DEV)
    if "--each" in sys.argv:
        for (k, m), s in R.items(): print(m[-20:], k, s["note"], s["octave"]["f"])
