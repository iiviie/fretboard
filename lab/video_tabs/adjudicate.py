"""Where our notes and Astra's differ, what does the recording say? A struck string makes its own overtones jump, whoever wrote it down.
Compared: notes both have, ours only, Astra's only, and the same pitches at moments when nobody hears a note.   python adjudicate.py"""
import pickle,numpy as np,soundfile as sf
from ghosts import rises; from video_tabs.notes import *
V=pickle.load(open(DATA/"judge/voiced.pkl","rb")); A={}
for k in ("killshot","reflections","zeher_yt","zeher_ig"):
    y,sr=sf.read(DATA/f"sep/megaguitar/{k}/guitar.wav",dtype="float32"); y=y.mean(1) if y.ndim>1 else y; r=load(DATA/f"ref/{k}.json")["notes"]; a,b=r[0]["t"]-.1,r[-1]["off"]; e=[n for n in V[k] if a<=n["t"]<=b]; m=match(r,e,.08); R={i for i,_ in m}; E={j for _,j in m}
    both=[r[i] for i in R]; ours=[n for j,n in enumerate(e) if j not in E]; theirs=[n for i,n in enumerate(r) if i not in R]; g=np.random.default_rng(0); allt=np.array([n["t"] for n in r]+[n["t"] for n in e]); none=[]
    while len(none)<120:
        t=g.uniform(a,b); q=r[g.integers(len(r))]
        if np.abs(allt-t).min()>.12: none.append(dict(q,t=t))
    near=sum(any(abs(n["t"]-q["t"])<.2 and abs(n["midi"]-q["midi"]) in (1,2) for q in r) for n in ours); same=sum(any(.08<abs(n["t"]-q["t"])<.35 and n["midi"]==q["midi"] for q in r) for n in ours); octv=sum(any(abs(n["t"]-q["t"])<.08 and abs(n["midi"]-q["midi"]) in (12,19,24) for q in r) for n in ours)
    S={}
    for nm,L in (("both",both),("ours only",ours),("Astra only",theirs),("nothing there",none)):
        v=rises(y,sr,L)[:,0] if L else np.zeros(0); S[nm]=v; A.setdefault(nm,[]).append(v)
    print("%-12s"%k," | ".join("%s: %d, rise %.0f dB, clear in %.0f %%"%(n,len(v),np.median(v) if len(v) else 0,100*(v>6).mean() if len(v) else 0) for n,v in S.items())," || of ours only: same pitch struck again %d, bend/slide neighbour %d, octave of another %d"%(same,near,octv))
print("all          "," | ".join("%s: %d, rise %.0f dB, clear in %.0f %%"%(n,sum(map(len,v)),np.median(np.concatenate(v)),100*(np.concatenate(v)>6).mean()) for n,v in A.items()))
