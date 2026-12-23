"""One second and a half of a real reel through the whole looking part: run after any change to views, eye, sharp, count, find.   uv run python test_look.py   (skips without data/)"""
import sys, warnings; warnings.simplefilter("ignore")
from pathlib import Path
from video_tabs.notes import DATA, private
from video_tabs import watch, views, number


def main(k=None, many=45):
    k = k or (private("short") if (DATA / "private.json").exists() else ""); p = DATA / f"reels/{k}.mp4"
    if not p.exists(): print("skipped: no", p); return
    F = watch.frames(p); y0, y1, x0, x1 = watch.picture_box(F); raw = F[:, y0:y1, x0:x1][20:20 + many]; f, _ = watch.brighten(raw); f = f[:many]
    d, q = views.study(f, watch.hands(f), raw)
    assert isinstance(q, float) and {"sharp", "laid", "strip", "likeness", "fingers", "cut"} <= set(d), (q, sorted(d))
    out, lost = views.look(f, raw); assert out and not lost, lost
    i, d = out[0]; assert len(i) == many and "sharp" in d; done, hand, cams = views.fuse(out, many, [[dict(t=.2 * j, off=.2 * j + .15, midi=52 + j, conf=.9) for j in range(6)]])
    assert len(done[0]) == 6 and len(cams) == 1, cams; print("ok: neck %.2f (is one from %.2f on)" % (q, number.NECK), cams[0])


if __name__ == "__main__": main(*sys.argv[1:])
