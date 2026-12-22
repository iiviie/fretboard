"""Every step of the pipeline on the same clips.   python ladder.py WEIGHTS.pth SUFFIX [--exam] [--dev]
Writes data/judge/three<SUFFIX>_<clip>.pkl (the three listeners' evidence) for the other experiments."""
import os; os.environ["OMP_NUM_THREADS"]="2"
import sys,json,pickle,warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST; from video_tabs import ear,judge,riff,big; from video_tabs.notes import *; from exp_three import KS,fuse
EXAM=[f"eg{i:02d}" for i in range(1,13)]; B1="models/ear-b1.onnx"
def evidence(k,w,suf):
    f=DATA/f"judge/three{suf}_{k}.pkl"
    if f.exists(): return pickle.load(open(f,"rb"))
    import torch; torch.set_num_threads(2); y,sr,r,sp=clip(k); g=DATA/f"judge/big/{Path(w).stem}_{k}.npz"
    if g.exists(): G=dict(np.load(g))
    else: G=big.posteriors(big.load(w),y,sr); g.parent.mkdir(parents=True,exist_ok=True); np.savez(g,**{q:v.astype("float16") for q,v in G.items()})
    base=DATA/f"judge/two_{k}.pkl"
    if base.exists(): p=pickle.load(open(base,"rb"))
    else: p={q:v.astype("float16") for q,v in judge.listen(y,sr,B1).items() if q!="S"}; pickle.dump(p,open(base,"wb"))
    T=len(p["note"]); i=np.minimum((np.arange(T)/judge.FPS*100).round().astype(int),len(G["onset"])-1); O=G["onset"].astype("float32"); O=np.maximum(O,np.maximum(np.pad(O,((1,0),(0,0)))[:-1],np.pad(O,((0,1),(0,0)))[1:])); q=slice(judge.LOW-21,judge.LOW-21+judge.NOTES); p=dict(p,go=O[i][:,q].astype("float16"),gn=G["note"][i][:,q].astype("float16"))
    d=dict(p=p,ref=r,span=sp); pickle.dump(d,open(f,"wb")); return d
def one(a):
    k,w,suf=a; d=evidence(k,w,suf); y,sr,r,sp=clip(k); p={q:v.astype("float32") for q,v in d["p"].items()}; o={}; sc=lambda n:score(r,n,span=sp)["note"]
    g=DATA/f"judge/old_{k}.json"
    if g.exists(): old=json.loads(g.read_text())
    else: old=[dict(t=float(n["t"]),midi=int(n["midi"])) for n in ear.transcribe(y,sr,B1,fuse="auto")]; g.write_text(json.dumps(old))
    o["last round"]=sc(old); 
    for nm,W,bar in (("three ears",(.4,.2,.4),.5),("new ear alone",(0,0,1),.4),("ears .3/.1/.6",(.3,.1,.6),.5)):
        o[nm]=sc(fuse(p,W,bar,.35,held=.15 if W[0] else 0)); c=fuse(p,W,.15,.15)
        if W[0]: z,n,i=riff.settle([x["t"] for x in c],[x["midi"] for x in c],[x["conf"] for x in c],k=.5,half=16,need=.6,mid=bar); C=[(int(round(x["t"]*judge.FPS)),x["midi"]-judge.LOW) for x in c]; K=judge.select(C,z,.5,.06); o[nm+" + riff"]=sc([dict(t=c[j]["t"],midi=c[j]["midi"]) for j in K])
    return k,o
if __name__=="__main__":
    K=([] if "--exam" in sys.argv else [k for k in KS if "--dev" not in sys.argv or k in DEV])+(EXAM if "--exam" in sys.argv else []); grp=lambda k:"exam "+("clean","crunch","high gain")[(int(k[2:])-1)%3] if k[:2]=="eg" else group(k)
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(one,[(k,sys.argv[1],sys.argv[2]) for k in K]))
    G=list(dict.fromkeys(map(grp,K)))
    for m in next(iter(R.values())): print("%-22s mean %.3f |"%(m,np.mean([np.mean([R[k][m]["f"] for k in K if grp(k)==g]) for g in G]))," ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[k][m][z] for k in K if grp(k)==g]) for z in "prf"]) for g in G))
