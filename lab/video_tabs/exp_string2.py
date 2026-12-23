"""Our own string listener against Guitab, alone and with the hand's logic, given the right notes."""
import os; os.environ["OMP_NUM_THREADS"]="2"
import sys,warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST; from video_tabs import finger,strings; from exp_string import heard; from video_tabs.notes import *
HAND=dict(shift=.915,hop=.648,reach=2.209,slur=.381,open=1.253,high=.023,low=.012,time=.225)
def f(k):
    y,sr,r,sp=clip(k); ns=[dict(t=n["t"],off=n["off"],midi=n["midi"]) for n in r]; Q=strings.guess(y,sr,ns,"data/models/strings-a1.npz"); G=np.load(DATA/f"judge/guitab_{k}.npy").astype("float32"); Hg=np.stack([heard(G,n) for n in ns]); T=np.array([n["t"] for n in ns]); o={}
    ok=lambda S:float(np.mean([s==n["string"] for s,n in zip(S,r)])); q=np.exp(-Hg[:,:,0]); q=q/q.sum(1,keepdims=True); o["ours"]=ok(Q.argmax(1)); o["guitab"]=ok(q.argmax(1)); m=.5*np.log(Q+.02)+.5*np.log(q+.02); m[[[not 0<=n["midi"]-OPEN[s]<=22 for s in range(6)] for n in ns]]=-99; o["two"]=ok(m.argmax(1))
    for nm,L in (("ours",np.log(Q+.02)),("two",m)):
        for w in (.5,1,2):
            def see(t): return -w*np.repeat(np.maximum(L[int(np.argmin(np.abs(T-t)))],-4)[:,None],23,1)
            o[f"{nm}+hand {w}"]=ok([n["string"] for n in finger.assign(ns,see,w=HAND)])
    return k,o
if __name__=="__main__":
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(f,DEV+TEST))
    G={}
    for k,v in R.items(): G.setdefault(group(k)+("" if k[:2]!="gt" else " dev" if k in DEV else " test"),[]).append(v)
    M_=list(next(iter(R.values()))); print("%-12s"%"","".join("%12s"%m for m in M_))
    for g,v in G.items(): print("%-12s"%g,"".join("%12.3f"%np.mean([x[m] for x in v]) for m in M_))
