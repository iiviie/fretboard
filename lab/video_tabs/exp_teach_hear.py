"""Notes with all five listeners, for the reels (data/heard5/<id>.json, as reels_hear.py writes them plus how and voice) and for the test clips
(data/teach/notes_<clip>.json). Resumable, stops by itself after MIN minutes.   python exp_teach_hear.py MIN [reels] [clips]"""
import sys,json,time,warnings; warnings.simplefilter("ignore"); import numpy as np,soundfile as sf
from evaluate import clip,DEV,HG,TEST; from video_tabs import hear,pan; from video_tabs.notes import DATA
B=sorted((DATA/"models/live").glob("*.pth")); TAB=str(DATA/"models/live/tab.pt"); O=DATA/"heard5"; O.mkdir(exist_ok=True); P=DATA/"teach"; P.mkdir(exist_ok=True); end=time.time()+60*float(sys.argv[1])
N=lambda ns:[dict(t=round(float(q["t"]),3),off=round(float(q["off"]),3),midi=int(q["midi"]),conf=round(float(q["conf"]),3),how=q.get("how","pick"),voice=[round(float(v),3) for v in q["voice"]]) for q in ns]
if "reels" in sys.argv:
    for k in sorted(f.stem for f in (DATA/"seen").glob("*.pkl")):
        f=O/f"{k}.json"
        if f.exists(): continue
        if time.time()>end: print("time is up"); sys.exit(0)
        t=time.time(); y,sr=sf.read(DATA/f"rsep/{k}/guitar.flac",dtype="float32",always_2d=True); G=list(zip(("left","right"),pan.apart(y))) if pan.two(y) else [("",y.mean(1))]; o=[]
        for n,x in G: ns,c,i=hear.transcribe(x.astype("float32"),sr,B,TAB); o.append(dict(guitar=n,expect=round(i["expect"],3),notes=N(ns)))
        f.write_text(json.dumps(dict(seconds=len(y)/sr,parts=o))); print(k,[(p["guitar"],p["expect"],len(p["notes"])) for p in o],"%.0f s"%(time.time()-t),flush=True)
if "clips" in sys.argv:
    for k in [k for k in DEV+HG+TEST if not k.endswith("_di") and k!="avivi_both"]:
        f=P/f"notes_{k}.json"
        if f.exists(): continue
        if time.time()>end: print("time is up"); sys.exit(0)
        t=time.time(); y,sr,r,sp=clip(k); ns,c,i=hear.transcribe(y,sr,B,TAB); f.write_text(json.dumps(N(ns))); print(k,len(ns),"%.0f s"%(time.time()-t),flush=True)
