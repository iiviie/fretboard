"""The right string for given notes: our model alone, the hand's logic alone, and both.   python exp_string3.py"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,HG; from video_tabs import finger,tabnet; from video_tabs.notes import *
HAND=dict(shift=.915,hop=.648,reach=2.209,slur=.381,open=1.253,high=.023,low=.012,time=.225); OLD=None
def f(k):
    _,_,r,_=clip(k); p={q:v.astype("float32") for q,v in np.load(DATA/f"judge/tab_{k}.npz").items()}; ns=[dict(t=n["t"],off=n["off"],midi=n["midi"]) for n in r]; S=np.log(np.asarray(tabnet.strings(p,ns))+.02); T=np.array([n["t"] for n in ns]); M=np.array([n["midi"] for n in ns]); ok=lambda s:float(np.mean([a==n["string"] for a,n in zip(s,r)])); o={"sound":ok(S.argmax(1))}
    for nm,w in (("new hand",HAND),("old hand",OLD)):
        o[nm]=ok([n["string"] for n in finger.assign(ns,w=w)])
        for q in (.3,.6,1.,2.):
            def see(t):
                i=np.flatnonzero(np.abs(T-t)<.03); C=np.zeros((6,23))
                for j in i:
                    for s in range(6):
                        fr=M[j]-OPEN[s]
                        if 0<=fr<23: C[s,fr]=-q*S[j,s]
                return C
            o[f"{nm[:3]}+sound {q}"]=ok([n["string"] for n in finger.assign(ns,see,w=w)])
    return k,o
if __name__=="__main__":
    K=[k for k in DEV if not k.endswith("_di")]+HG
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(f,K))
    G={}
    for k,v in R.items(): G.setdefault(group(k),[]).append(v)
    N=list(next(iter(R.values()))); print("%-12s"%"","".join("%15s"%n for n in N)); [print("%-12s"%g,"".join("%15.3f"%np.mean([x[n] for x in v]) for n in N)) for g,v in G.items()]; print("%-12s"%"mean","".join("%15.3f"%np.mean([np.mean([x[n] for x in v]) for v in G.values()]) for n in N))
