"""Fit the hand logic's prices on real players with known strings (GuitarSet), then look at player 3 of Guitar-TECHS, who was not used.
python fit_hand.py N"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,time,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import finger; from video_tabs.notes import *
def load_set():
    o=[]
    for f in sorted((DATA/"real").glob("gs_*.npy")):
        L=np.load(f); i=len(o)
        if "comp" in f.name: continue
        L=L[np.lexsort((L[:,3],L[:,0]))]; a=0; L=L[(L[:,0]>=a)&(L[:,0]<a+14)]
        if len(L)>12: o.append([dict(t=float(q[0]),off=float(q[1]),midi=int(q[3]),string=int(q[2])) for q in L])
    return o
def acc(a):
    w,S=a; r=[]
    for ns in S:
        o=finger.assign([dict(t=n["t"],off=n["off"],midi=n["midi"]) for n in ns],w=w); r.append(np.mean([x["string"]==n["string"] for x,n in zip(o,ns)]))
    return float(np.mean(r))
if __name__=="__main__":
    S=load_set(); r=np.random.default_rng(0); r.shuffle(S); A,B=S[:30],S[30:60]; G=[load(DATA/f"ref/gt{i:02d}.json")["notes"] for i in range(1,7)]; print(len(S),"solo takes"); t=time.time()
    def rnd(b=None,s=1.):
        b=b or finger.W; return {k:(v*float(np.exp(r.normal(0,s*.7))) if v else (abs(r.normal(0,.03))*s if k in("low",) else 0)) for k,v in b.items()}
    C=[finger.W]+[rnd() for _ in range(int(sys.argv[1]))]
    with ProcessPoolExecutor(5) as ex:
        R=list(ex.map(acc,[(c,A) for c in C])); print("now %.3f"%R[0],"%.0f s"%(time.time()-t),flush=True); top=[C[i] for i in np.argsort(R)[::-1][:6]]
        C2=top+[rnd(top[i%6],.4) for i in range(int(sys.argv[1])//2)]; R2=list(ex.map(acc,[(c,A) for c in C2])); best=[C2[i] for i in np.argsort(R2)[::-1][:3]]
        for c in [finger.W]+best: print({k:round(v,3) for k,v in c.items()},"fit %.3f"%acc((c,A)),"held-out %.3f"%acc((c,B)),"player 3 %.3f"%acc((c,G)),flush=True)
    print("%.0f s"%(time.time()-t))
