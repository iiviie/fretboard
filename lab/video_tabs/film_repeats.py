"""The notes we write and the reference tabs do not, when they repeat a pitch still sounding: does the sound show a strike? Beside them: repeats both have, and moments inside held notes (nobody struck)."""
import pickle,numpy as np,soundfile as sf
from video_tabs import strike
from video_tabs.notes import *
W=pickle.load(open(DATA/"judge/voiced2.pkl","rb")); A={"both have it":[],"only we have it":[],"inside a held note":[]}
for k in ("killshot","reflections","zeher_yt","zeher_ig"):
    y,sr=sf.read(DATA/f"sep2/kimmega/{k}/guitar.wav",dtype="float32",always_2d=True); y=y.mean(1); T=load(DATA/f"ref/{k}.json")["notes"]; E=[x for x in W[k] if T[0]["t"]-.1<=x["t"]<=T[-1]["off"]]; M={j for _,j in match(T,E)}
    rep=lambda x:any(0<x["t"]-z["t"]<1.2 and z["midi"]==x["midi"] for z in E)
    for j,x in enumerate(E):
        if rep(x): A["both have it" if j in M else "only we have it"].append((k,x["t"],x["midi"],x.get("conf",0),*strike.rises(y,sr,[x])[0]))
    for z in E:
        d=z["off"]-z["t"]
        if d>.45:
            m=dict(z,t=z["t"]+d*.6)
            if not any(abs(q["t"]-m["t"])<.1 for q in E): A["inside a held note"].append((k,m["t"],m["midi"],0,*strike.rises(y,sr,[m])[0]))
for g,v in A.items(): j=np.array([q[4] for q in v]); print("%-20s %3d  jump dB 10/25/50/75/90%%: %s | over 6 dB: %d%%"%(g,len(v),np.round(np.percentile(j,[10,25,50,75,90]),1),100*np.mean(j>6)))
for q in A["only we have it"]: print("  %-12s %6.2fs midi %d conf %.2f jump %.1f dB"%q[:5])
