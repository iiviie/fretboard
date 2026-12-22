"""tab.py's last half on saved looks (seen.pkl): every clip in seconds."""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
import tab; from pathlib import Path
from video_tabs import views
from video_tabs.notes import *
def f(a):
    k,m=a
    if m: tab.EAR=Path(m)
    n,seen=pickle.load(open(DATA/f"tab/{k}/seen.pkl","rb")); H=tab.hear(DATA/f"sep/megaguitar/{k}/guitar.wav"); D,_,i=views.fuse(seen,n,[[dict(x) for x in q] for _,q in H]); o=[]
    for (g,_),ns in zip(H,D):
        r=load(DATA/f"ref/{k}{dict(left='_g1',right='_g2').get(g,'')}.json")["notes"]; s=score(r,[x for x in ns if x.get("fret") is not None],span=(r[0]["t"]-.1,r[-1]["off"])); o.append((k+" "+g,s["note"]["p"],s["note"]["r"],s["note"]["f"],s["tab"]["f"],[c["margin"] for c in i]))
    return o
if __name__=="__main__":
    m=sys.argv[1] if len(sys.argv)>1 else None
    with ProcessPoolExecutor(5) as ex: R=[x for q in ex.map(f,[(k,m) for k in ("avivi","killshot","reflections","zeher_yt","zeher_ig")]) for x in q]
    for x in R: print("%-14s p %.2f r %.2f note %.3f tab %.3f"%x[:5],x[5])
    print("mean of the four %.3f %.3f"%tuple(np.mean([x[3:5] for x in R if "avivi" not in x[0]],0)))
