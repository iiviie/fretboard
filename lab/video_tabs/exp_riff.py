"""Self-correcting riffs, no language model, no training.   python exp_riff.py"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from evaluate import group,DEV; from video_tabs import judge,riff; from video_tabs.notes import *; from exp_three import KS,fuse
W=(.4,.2,.4)
def f(a):
    k,P=a; d=pickle.load(open(DATA/f"judge/three_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c=fuse(p,W,.15,.15); t=[n["t"] for n in c]; m=[n["midi"] for n in c]; s=[n["conf"] for n in c]; C=[(int(round(n["t"]*judge.FPS)),n["midi"]-judge.LOW) for n in c]; o=[]
    for ke,rounds,half,need,mid in P: z,n,i=riff.settle(t,m,s,k=ke,rounds=rounds,half=half,need=need,mid=mid); K=judge.select(C,z,.5,.06); o.append({**score(d["ref"],[dict(t=t[j],midi=m[j]) for j in K],span=d["span"])["note"],"rep":i["repeat"]})
    return k,o
if __name__=="__main__":
    P=[(ke,r,h,nd,md) for ke in (0,.5,1.,1.6) for r in (1,4) for h in (8,16) for nd in (.45,.6) for md in (.45,.5) if ke or (r==1 and h==8 and nd==.45)]
    with ProcessPoolExecutor(5) as ex: R=dict(ex.map(f,[(k,P) for k in KS]))
    G=list(dict.fromkeys(map(group,KS))); val=lambda j,S:np.mean([np.mean([R[k][j]["f"] for k in S if group(k)==g]) for g in dict.fromkeys(map(group,S))]); dv=[k for k in KS if k in DEV]; rs=[k for k in KS if k not in DEV]
    for j in sorted(range(len(P)),key=lambda j:-val(j,dv))[:6]+[j for j in range(len(P)) if P[j][0]==0]+sorted(range(len(P)),key=lambda j:-val(j,rs))[:3]: print(P[j],"dev %.3f rest %.3f |"%(val(j,dv),val(j,rs))," ".join("%s %.2f/%.2f=%.3f"%(g,*[np.mean([R[k][j][z] for k in KS if group(k)==g]) for z in "prf"]) for g in G))
    print("how much each clip repeats:"," ".join(f"{k} {R[k][-1]['rep']:.2f}" for k in KS))
