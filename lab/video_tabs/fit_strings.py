"""How much should the hand's logic count against what the string sounds like? Fitted on dev clips, confirmed on the others.   python fit_strings.py"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,HG,TEST; from video_tabs import finger,tabnet; from video_tabs.notes import *
HAND=dict(shift=.915,hop=.648,reach=2.209,slur=.381,open=1.253,high=.023,low=.012,time=.225); BASE={**finger.W}
def load_(k): _,_,r,_=clip(k); p={q:v.astype("float32") for q,v in np.load(DATA/f"judge/tab_{k}.npz").items()}; ns=[dict(t=n["t"],off=max(n["off"],n["t"]+.05),midi=n["midi"]) for n in r]; return k,r,ns,np.log(np.nan_to_num(np.asarray(tabnet.strings(p,ns)),nan=.17)+.02)
def acc(a):
    (k,r,ns,S),w,q=a; T=np.array([n["t"] for n in ns]); M=np.array([n["midi"] for n in ns])
    def see(t):
        C=np.zeros((6,23))
        for j in np.flatnonzero(np.abs(T-t)<.03):
            for s in range(6):
                f=M[j]-OPEN[s]
                if 0<=f<23: C[s,f]=-q*S[j,s]
        return C
    return float(np.mean([a_["string"]==b["string"] for a_,b in zip(finger.assign(ns,see if q else None,w=w),r)]))
def mean_(v,K): return float(np.mean([np.mean([v[k] for k in K if group(k)==g]) for g in dict.fromkeys(map(group,K))]))
if __name__=="__main__":
    dv=[k for k in DEV if not k.endswith("_di")]+HG; rs=[k for k in TEST if not k.endswith("_di") and (DATA/f"judge/tab_{k}.npz").exists()]; r=np.random.default_rng(1)
    with ProcessPoolExecutor(5) as ex:
        D=dict(zip(dv,ex.map(load_,dv))); print("sound alone, dev %.3f"%mean_({k:float(np.mean([a==b["string"] for a,b in zip(D[k][3].argmax(1),D[k][1])])) for k in dv},dv))
        C=[(HAND,0),(HAND,1.),(BASE,1.)]
        for h in (HAND,BASE):
            for lam in (.1,.2,.35,.6):
                for q in (1.,2.): C.append(({k:(v*lam if k!="time" else v) for k,v in h.items()},q))
        for _ in range(60): b=HAND if r.random()<.5 else BASE; lam=float(np.exp(r.uniform(np.log(.05),np.log(.8)))); C.append(({k:(v*lam*float(np.exp(r.normal(0,.5))) if k!="time" else v) for k,v in b.items()},float(np.exp(r.uniform(np.log(.7),np.log(3.))))))
        V=list(ex.map(acc,[(D[k],w,q) for w,q in C for k in dv],chunksize=4)); V=[dict(zip(dv,V[i*len(dv):(i+1)*len(dv)])) for i in range(len(C))]; order=sorted(range(len(C)),key=lambda i:-mean_(V[i],dv))
        for i in order[:4]+[0,1,2]: print("dev %.3f"%mean_(V[i],dv),{g:round(np.mean([V[i][k] for k in dv if group(k)==g]),3) for g in dict.fromkeys(map(group,dv))},"sound x%.1f"%C[i][1],{k:round(v,3) for k,v in C[i][0].items()})
        if rs: E=dict(zip(rs,ex.map(load_,rs))); [print("rest %.3f"%mean_(dict(zip(rs,ex.map(acc,[(E[k],*C[i]) for k in rs]))),rs),n) for n,i in (("best",order[0]),("old weights",2))]; print("rest %.3f sound alone"%mean_({k:float(np.mean([a==b["string"] for a,b in zip(E[k][3].argmax(1),E[k][1])])) for k in rs},rs))
