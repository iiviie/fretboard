"""Does the pipeline know when it is wrong? Its own beliefs against the score.   python exp_sure.py [SUF]"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,pickle,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import judge,riff; from video_tabs.notes import *; from exp_three import KS,fuse
SUF=sys.argv[1] if len(sys.argv)>1 else ""
def f(k):
    d=pickle.load(open(DATA/f"judge/three{SUF}_{k}.pkl","rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c=[n for n in fuse(p,(.4,.2,.4),.15,.15) if d["span"][0]<=n["t"]<=d["span"][1]]; z,n,i=riff.settle([x["t"] for x in c],[x["midi"] for x in c],[x["conf"] for x in c],k=.5,half=16,need=.6,mid=.5); C=[(int(round(x["t"]*judge.FPS)),x["midi"]-judge.LOW) for x in c]
    K=judge.select(C,z,.5,.06); y=judge.label(C,d["ref"]); s=score(d["ref"],[dict(t=c[j]["t"],midi=c[j]["midi"]) for j in K],span=d["span"])["note"]; q=np.array([c[j]["conf"] for j in K]); ex=z[K].sum(); fe=2*ex/(len(K)+z.sum()*.9+1e-9)
    return k,s["f"],fe,float(np.mean(np.abs(z-.5)<.3)*len(z)/max(1,len(K))),z,y,np.isin(np.arange(len(z)),K)
if __name__=="__main__":
    with ProcessPoolExecutor(5) as ex: R=list(ex.map(f,KS))
    a=np.array([(r[1],r[2],r[3]) for r in R]); rk=lambda x:np.argsort(np.argsort(x)); print("rank correlation with the true score: expected F %.2f, doubtful share %.2f"%(np.corrcoef(rk(a[:,0]),rk(a[:,1]))[0,1],np.corrcoef(rk(a[:,0]),rk(-a[:,2]))[0,1]))
    for r in sorted(R,key=lambda r:r[1]): print("%-12s F %.2f  expected %.2f  doubtful per kept %.2f"%r[:4])
    z=np.concatenate([r[4] for r in R]); y=np.concatenate([r[5] for r in R]); K=np.concatenate([r[6] for r in R]); print("belief -> share right:"," ".join("%.1f-%.1f: %.2f (%d)"%(b,b+.1,y[(z>=b)&(z<b+.1)].mean(),((z>=b)&(z<b+.1)).sum()) for b in np.arange(0,1,.1)))
