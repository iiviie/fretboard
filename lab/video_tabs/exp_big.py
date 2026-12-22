"""Riley's guitar models on our clips, as they come.   python exp_big.py weights.pth"""
import sys,warnings; warnings.simplefilter("ignore"); import numpy as np,torch,pickle
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST; from video_tabs import big; from video_tabs.notes import *
def f(a):
    k,w=a; torch.set_num_threads(2); g=DATA/f"judge/big/{Path(w).stem}_{k}.npz"
    if not g.exists(): net=big.load(w); y,sr,r,sp=clip(k); p=big.posteriors(net,y,sr); g.parent.mkdir(parents=True,exist_ok=True); np.savez(g,**{q:v.astype("float16") for q,v in p.items()})
    p={q:v.astype("float32") for q,v in np.load(g).items()}; _,_,r,sp=clip(k); return k,{t:score(r,big.decode(p,t),span=sp)["note"] for t in (.15,.3,.45,.6)}
if __name__=="__main__":
    K=[k for k in DEV+TEST if not k.endswith("_di")]
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(f,[(k,sys.argv[1]) for k in K]))
    G={}
    for k,v in R.items(): G.setdefault(group(k),[]).append([[v[t][z] for z in "prf"] for t in v])
    for g,v in G.items(): print("%-12s"%g,"   ".join("%.2f %.2f %.3f"%tuple(x) for x in np.mean(v,0)))
    print("mean",np.round(np.mean([np.mean(v,0)[:,2] for v in G.values()],0),3))
