"""How far is the pressed fret from the nearest fingertip, against the same for the other places the pitch could be? Filmed clips, reference frets.   python exp_tips.py"""
import pickle,warnings; warnings.simplefilter("ignore"); import numpy as np
from video_tabs import eye,frets,watch
from video_tabs.notes import *
R={k:h for k,_,h in pickle.load(open(DATA/"judge/film_done.pkl","rb"))}; LAW={}
import json,re
for l in open("data/film_eye.txt"):
    m=re.match(r"(\S+)\s+notes.*'law': \[(.*?)\]",l)
    if m: LAW[m[1]]=[float(v) for v in m[2].split(",")]
A=[]
for k,law in LAW.items():
    d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); T=[t for t in load(DATA/f"ref/{k}.json")["notes"] if t["fret"]>0]; J=d["joints"]; W=d["W"]; h=R[k]
    if "lean" not in d: d["lean"]=frets.profile(d["strip"],True)[1]
    n0=len(A)
    for t in T:
        for dt in (0,):
            i=int(round((t["t"]+.03)*watch.FPS)); P=[]
            for j in (i-1,i,i+1):
                if 0<=j<len(J):
                    for q in J[j]:
                        x=q[:,0]-np.clip(d["lean"][0]*q[:,0]+d["lean"][1],-1.25,1.25)*(q[:,1]-W/2); f=frets.inverse(law,x); f=eye.unhover(d,law,f); y=q[:,1]/W; P+=[(a,b) for a,b in zip(f,y) if -.3<b<1.3 and -.5<a<22]
            if not P or np.isnan(h[min(i,len(h)-1),0]): continue
            P=np.array(P); near=lambda f:float((P[:,0]-(f-.5))[np.abs(P[:,0]-(f-.5)).argmin()]); box=lambda f:max(0,h[i,0]-f,f-h[i,1])
            alt=[s for s in range(6) if s!=t["string"] and 0<t["midi"]-OPEN[s]<=21]; A.append((k,near(t["fret"]),box(t["fret"]),[abs(near(t["midi"]-OPEN[s])) for s in alt],[box(t["midi"]-OPEN[s]) for s in alt],P[np.abs(P[:,0]-(t["fret"]-.5)).argmin(),1],t["string"]))
    B=[a for a in A[n0:]]; e=np.array([a[1] for a in B]); print("%-12s %3d notes | nearest tip minus fret: median %+.2f, |rest| 50/75/90%%: %s | truth nearer than every other place: by nearest tip %.2f, by the hand's range %.2f"%(k,len(B),np.median(e),np.round(np.percentile(np.abs(e-np.median(e)),[50,75,90]),2),np.mean([abs(a[1])<min(a[3],default=9) for a in B]),np.mean([a[2]<min(a[4],default=9) for a in B])))
    y=np.array([a[5] for a in B]); s=np.array([a[6] for a in B]); print("             height of that tip by string:",{ "eBGDAE"[v]:(int((s==v).sum()),round(float(np.median(y[s==v])),2),round(float(y[s==v].std()),2)) for v in sorted(set(s))})
