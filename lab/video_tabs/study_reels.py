"""What the pictures say, for many reels, once each -> data/seen/<id>.pkl (frame count, studies per camera, reasons for lost cameras)   python study_reels.py ID..."""
import sys, pickle, time, warnings; warnings.simplefilter("ignore")
from video_tabs.notes import DATA
O = DATA / "seen"; O.mkdir(exist_ok=True)


def one(k):
    f = O / f"{k}.pkl"; old = DATA / f"tab/reel_{k}/seen.pkl"
    if f.exists(): return
    if old.exists(): n, seen = pickle.load(open(old, "rb")); lost = []
    else:
        import tab
        t = time.time()
        try: n, seen, lost = tab.see(DATA / f"reels/{k}.mp4")
        except Exception as e: print(k, "failed", type(e).__name__, e, flush=True); return
        print(k, n, "frames", [len(i) for i, _ in seen], lost, "%.0f s" % (time.time() - t), flush=True)
        if any("TypeError" in x or "NameError" in x or "AttributeError" in x for x in lost): sys.exit(f"{k}: that is a mistake in the code, not a hard video; nothing kept")
    tmp = f.with_suffix(".part"); pickle.dump((n, seen, lost), open(tmp, "wb")); tmp.rename(f)


if __name__ == "__main__":
    for k in sys.argv[1:]: one(k)
