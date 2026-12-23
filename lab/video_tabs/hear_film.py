"""The four filmed clips heard as the pipeline hears them now -> data/judge/voiced3.pkl (exp_film.py scores them: VOICED=voiced3.pkl).   python hear_film.py"""
import pickle, soundfile as sf, tab
from video_tabs import hear; from video_tabs.notes import *
if __name__ == "__main__":
    O = {}
    for k in ("killshot", "reflections", "zeher_yt", "zeher_ig"):
        y, sr = sf.read(DATA / f"sep2/kimmega/{k}/guitar.wav", dtype="float32", always_2d=True); G = hear.guitars(y, sr, tab.BIG, str(tab.TAB)); O[k] = max(G, key=lambda g: len(g[1]))[1]; print(k, [(g, len(ns)) for g, ns, _ in G], "bends", sum(n.get("how") == "bend" for n in O[k]), flush=True)
    pickle.dump(O, open(DATA / "judge/voiced3.pkl", "wb"))
