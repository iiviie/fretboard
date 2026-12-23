"""Weigh the listeners on dev clips only, then score everything.
python ladder.py evidence WEIGHTS.pth SUFFIX dev|rest|exam      cache what the three listeners hear (data/judge/three<SUFFIX>_<clip>.pkl)
python ladder.py score SUFFIX [--exam]                          pick the mix on dev; report dev, rest and, only when asked, the exam"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,json,pickle,warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,HG,TEST; from video_tabs import ear,judge; from video_tabs.notes import *
from scipy.ndimage import maximum_filter1d,gaussian_filter1d
D_=[k for k in DEV if not k.endswith("_di")]+HG; R_=[k for k in TEST if not k.endswith("_di")]; X_=[f"eg{i:02d}{g}" for i in range(1,13) for g in range(3)]; B1="models/ear-b1.onnx"
grp=lambda k:"exam "+("clean","crunch","high gain")[int(k[4])] if k[:2]=="eg" else group(k)
def evidence(a):
    k,w,suf=a; f=DATA/f"judge/three{suf}_{k}.pkl"
    if f.exists(): return k
    import torch; from video_tabs import big; torch.set_num_threads(1); y,sr,r,sp=clip(k); base=DATA/f"judge/two_{k}.pkl"
    if base.exists(): p=pickle.load(open(base,"rb"))
    else: p={q:v.astype("float16") for q,v in judge.listen(y,sr,B1).items() if q!="S"}; pickle.dump(p,open(base,"wb"))
    old=DATA/f"judge/old_{k}.json"
    if not old.exists(): old.write_text(json.dumps([dict(t=float(n["t"]),midi=int(n["midi"])) for n in ear.transcribe(y,sr,B1,fuse="auto")]))
    return k
def ears(K,w,suf):
    """the big one on the GPU, one process"""
    import torch; from video_tabs import big; d="mps" if torch.backends.mps.is_available() else "cpu"; net=big.load(w,d)
    for k in K:
        f=DATA/f"judge/three{suf}_{k}.pkl"
        if f.exists(): continue
        y,sr,r,sp=clip(k); G=big.posteriors(net,y,sr); p=pickle.load(open(DATA/f"judge/two_{k}.pkl","rb")); T=len(p["note"]); i=np.minimum((np.arange(T)/judge.FPS*100).round().astype(int),len(G["onset"])-1); O=G["onset"]; O=np.maximum(O,np.maximum(np.pad(O,((1,0),(0,0)))[:-1],np.pad(O,((0,1),(0,0)))[1:])); q=slice(judge.LOW-21,judge.LOW-21+judge.NOTES)
        pickle.dump(dict(p=dict(p,go=O[i][:,q].astype("float16"),gn=G["note"][i][:,q].astype("float16")),ref=r,span=sp),open(f,"wb"))
def picks(p,c,gap=.06):
    """c: weights of ear, basic-pitch, big; gain of big; bar; bar relative to the clip's own sure notes; how much more a sounding pitch must show"""
    a,b,g,gain,bar,rel,held,*both=c; A=np.maximum(p["onset"],p["soft"]); O=a*A+b*p["bo"]+g*np.minimum(1,gain*p["go"])
    if both and both[0]: O=np.maximum(O,both[0]*np.minimum(A,p["bo"]))  # two small ears that agree are not outvoted
    O=gaussian_filter1d(O,.6,axis=0); N=a*p["note"]+b*p["bn"]+g*p["gn"]; M=maximum_filter1d(O,2*int(gap*judge.FPS)+1,axis=0); T,P=np.nonzero((O>=.12)&(O>=M)); s=O[T,P]; q=s[s>.25]
    if rel and len(q): bar=min(bar,rel*np.percentile(q,75))
    o=[]
    for t,m,x in zip(T,P,s):
        if x<bar or N[t:t+6,m].max(initial=0)<.2 or (held and x<bar+held and N[max(0,t-6):t,m].min(initial=1)>.5): continue
        o.append(dict(t=t/judge.FPS,midi=m+judge.LOW,conf=float(x)))
    return o
def run(a):
    k,suf,C=a; d=pickle.load(open(DATA/f"judge/three{suf}_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; return k,[score(d["ref"],picks(p,c),span=d["span"])["note"] for c in C]
def mean(R,j,S,z="f"): return float(np.mean([np.mean([R[k][j][z] for k in S if grp(k)==g]) for g in dict.fromkeys(map(grp,S))]))
def line(R,j,S): return "%.3f | "%mean(R,j,S)+" ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[k][j][z] for k in S if grp(k)==g]) for z in "prf"]) for g in dict.fromkeys(map(grp,S)))
if __name__=="__main__":
    if sys.argv[1]=="evidence":
        K=dict(dev=D_,rest=R_,exam=X_)[sys.argv[4]]
        with ProcessPoolExecutor(4) as ex: list(ex.map(evidence,[(k,sys.argv[2],"!") for k in K]))
        ears(K,sys.argv[2],sys.argv[3])
    else:
        suf=sys.argv[2]; S=D_+R_+(X_ if "--exam" in sys.argv else []); C=[(a,b,g,n,bar,rel,h) for a,b,g in ((1,0,0),(.67,.33,0),(0,0,1),(.4,.2,.4),(.3,.1,.6),(.2,.1,.7),(.25,.25,.5),(0,.2,.8)) for n in ((1.6,1.) if g else (1.,)) for bar in (.4,.5,.6) for rel in (0,.6,.7) for h in (0,.15)]
        with ProcessPoolExecutor(6) as ex: R=dict(ex.map(run,[(k,suf,C) for k in S],chunksize=1))
        old={k:[score(clip(k)[2],json.loads((DATA/f"judge/old_{k}.json").read_text()),span=clip(k)[3])["note"]] for k in S}
        for nm,Q in (("dev",D_),("rest",R_))+((("exam",X_),) if "--exam" in sys.argv else ()): print("last round".ljust(34),nm,line(old,0,Q))
        for w in dict.fromkeys(c[:3] for c in C):
            j=max((j for j in range(len(C)) if C[j][:3]==w),key=lambda j:mean(R,j,D_)); print(str(C[j]).ljust(34)," dev",line(R,j,D_)); print(" "*34,"rest",line(R,j,R_)); "--exam" in sys.argv and print(" "*34,"exam",line(R,j,X_))
