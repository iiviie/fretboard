"""Three listeners on every candidate: ear-b1, basic-pitch, the big ear. Which simple mix picks the right notes?"""
import os; os.environ["OMP_NUM_THREADS"]="2"
import sys,warnings; sys.path.insert(0,"."); warnings.simplefilter("ignore")
import numpy as np,pickle,itertools
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST; from video_tabs import ear,judge; from video_tabs.notes import *
KS=[k for k in DEV+TEST if not k.endswith("_di")]
def prep(k):
    f=DATA/f"judge/three_{k}.pkl"
    if f.exists() and "--new" not in sys.argv: return k,pickle.load(open(f,"rb"))
    y,sr,r,sp=clip(k); p=judge.listen(y,sr,"models/ear-b1.onnx"); T=len(p["note"]); g=np.load(DATA/f"judge/big/guitar-gaps_{k}.npz"); i=np.minimum((np.arange(T)/judge.FPS*100).round().astype(int),len(g["onset"])-1)
    G=g["onset"].astype("float32"); G=np.maximum(G,np.maximum(np.pad(G,((1,0),(0,0)))[:-1],np.pad(G,((0,1),(0,0)))[1:])); q=slice(judge.LOW-21,judge.LOW-21+judge.NOTES); p["go"]=G[i][:,q]; p["gn"]=g["note"].astype("float32")[i][:,q]
    d=dict(p={k:v.astype("float16") for k,v in p.items() if k!="S"},ref=r,span=sp); pickle.dump(d,open(f,"wb")); return k,d
def fuse(p,w,on,fr=.3,gap=.06,held=0.):
    a,b,g=w; A=np.maximum(p["onset"],p["soft"]).astype("float32"); O=a*A+b*p["bo"].astype("float32")+g*np.minimum(1,1.6*p["go"].astype("float32")); N=(a*p["note"].astype("float32")+b*p["bn"]+g*p["gn"])
    n=int(gap*judge.FPS); o=[]
    from scipy.ndimage import maximum_filter1d,gaussian_filter1d
    O=gaussian_filter1d(O,.6,axis=0); M=maximum_filter1d(O,2*n+1,axis=0); T,P=np.nonzero((O>=on)&(O>=M))
    for t,m in zip(T,P):
        if N[t:t+6,m].max(initial=0)<fr: continue
        if held and N[max(0,t-6):t,m].min(initial=1)>.5 and O[t,m]<on+held: continue
        o.append(dict(t=t/judge.FPS,midi=m+judge.LOW,conf=float(O[t,m])))
    return o
def f(a):
    k,d,W,ons,frs,hs=a; return k,{(w,on,fr,h):score(d["ref"],fuse(d["p"],w,on,fr,held=h),span=d["span"])["note"] for w in W for on in ons for fr in frs for h in hs}
if __name__=="__main__":
    with ProcessPoolExecutor(5) as ex: D=dict(ex.map(prep,KS))
    W=[(1,0,0),(.5,.5,0),(.5,0,.5),(0,.5,.5),(.34,.33,.33),(.4,.2,.4),(.5,.25,.25)]
    with ProcessPoolExecutor(5) as ex: R=dict(ex.map(f,[(k,D[k],W,(.25,.3,.35,.4,.45,.5),(.2,.35),(0,.15)) for k in KS]))
    G=list(dict.fromkeys(map(group,KS))); dv=[k for k in KS if k in DEV]
    for w in W:
        C=[c for c in R[KS[0]] if c[0]==w]; val=lambda c,S:np.mean([np.mean([R[k][c]["f"] for k in S if group(k)==g]) for g in dict.fromkeys(map(group,S))]); best=max(C,key=lambda c:val(c,dv))
        print(w,best[1:],"dev %.3f | rest %.3f |"%(val(best,dv),val(best,[k for k in KS if k not in DEV]))," ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[k][best][z] for k in KS if group(k)==g]) for z in "prf"]) for g in G))
