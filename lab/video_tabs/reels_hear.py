"""Hear every reel (sound only): notes and the score the pipeline expects of itself -> data/heard/<id>.json   python reels_hear.py ID..."""
import sys,json,warnings; warnings.simplefilter("ignore"); import numpy as np,soundfile as sf
from video_tabs import hear,pan; from video_tabs.notes import DATA
B=sorted((DATA/"models/live").glob("*.pth")); TAB=str(DATA/"models/live/tab.pt"); O=DATA/"heard"; O.mkdir(exist_ok=True)
for k in sys.argv[1:]:
    f=O/f"{k}.json"
    if f.exists(): continue
    try:
        y,sr=sf.read(DATA/f"rsep/{k}/guitar.flac",dtype="float32",always_2d=True); G=list(zip(("left","right"),pan.apart(y))) if pan.two(y) else [("",y.mean(1))]; o=[]
        for n,x in G: ns,c,i=hear.transcribe(x.astype("float32"),sr,B,TAB); o.append(dict(guitar=n,expect=round(i["expect"],3),notes=[dict(t=round(float(q["t"]),3),off=round(float(q["off"]),3),midi=int(q["midi"]),conf=round(float(q["conf"]),3)) for q in ns]))
        f.write_text(json.dumps(dict(seconds=len(y)/sr,parts=o))); print(k,[(p["guitar"],p["expect"],len(p["notes"])) for p in o],flush=True)
    except Exception as e: print(k,"failed",type(e).__name__,e,flush=True)
