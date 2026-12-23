"""A pitch that was ringing already: struck again or not? Which notes should be asked (belief under `sure`), how much must the overtones jump (`need`), and does a run of repeats excuse (`run`)?
Dev and rest clips only.   python exp_repeat.py"""
import os,sys,itertools; os.environ["OMP_NUM_THREADS"]="1"; import warnings; warnings.simplefilter("ignore")
from combo import *; from video_tabs import hear,strike,strum
def f(k):
    y,sr,r,sp=clip(k); d=pickle.load(open(F_(k,"T3"),"rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c,N,z,K,_=strum.rule(p); K=sorted(K,key=lambda j:c[j]["f"])
    L=[dict(t=c[j]["t"],midi=c[j]["midi"],conf=float(z[j]),ring=float(N[max(0,c[j]["f"]-6):max(1,c[j]["f"]-1),c[j]["midi"]-judge.LOW].min(initial=1))) for j in K]; v=strike.rises(y,sr,L)[:,0] if L else []
    for n,x in zip(L,v): n["jump"]=float(x)
    good={j for _,j in match(r,L)}; last={}; T={}
    for n in L: T.setdefault(n["midi"],[]).append(n["t"])
    A=np.array([n["t"] for n in L])
    for j,n in enumerate(L): n.update(hit=j in good,again=n["t"]-last.get(n["midi"],-9),near=sum(0<abs(t-n["t"])<.6 for t in T[n["midi"]]),chord=int((np.abs(A-n["t"])<.05).sum())); last[n["midi"]]=n["t"]
    return k,(r,sp,L)
def keep(L,sure,need,run,slope=0.,ring=.4): return [n for n in L if not(n["ring"]>ring and n["again"]<1.5 and n["conf"]<sure and n["near"]<run and n["chord"]<2 and n["jump"]<need-slope*max(0.,n["conf"]-.5))]
if __name__=="__main__":
    K=[k for k in dict.fromkeys(D_+R_) if os.path.exists(F_(k,"T3"))]
    with ProcessPoolExecutor(3) as ex: R=dict(ex.map(f,K))
    pickle.dump(R,open(DATA/"judge/repeats.pkl","wb")); G={"dev":[k for k in D_ if k in R],"rest":[k for k in R_ if k in R]}
    asked=[n for _,_,L in R.values() for n in L if n["ring"]>.4 and n["again"]<1.5 and n["chord"]<2]
    for a,b in ((0,.6),(.6,.8),(.8,.9),(.9,1.01)):
        for lo,hi in ((-99,2),(2,4),(4,6),(6,10),(10,99)): q=[n["hit"] for n in asked if a<=n["conf"]<b and lo<=n["jump"]<hi]; print("belief %.1f-%.1f jump %3d..%3d dB: %3d notes, right %s"%(a,b,lo,hi,len(q),"%.2f"%np.mean(q) if q else "-"),end=" | " if hi<99 else "\n")
    def s(g,*a): return np.mean([score(R[k][0],keep(R[k][2],*a),span=R[k][1])["note"]["f"] for k in G[g]])
    print("no test       dev %.4f rest %.4f"%(s("dev",0,0,0),s("rest",0,0,0))); print("as it is      dev %.4f rest %.4f"%(s("dev",.8,6.,4),s("rest",.8,6.,4)))
    O=[(s("dev",*a),s("rest",*a),a) for a in itertools.product((.8,.85,.9,.95,1.1),(2.,3.,4.,5.,6.,7.),(3,4,6,99),(0.,4.,8.))]
    for d,r,a in sorted(O,key=lambda q:-q[0]-q[1])[:12]: print("dev %.4f rest %.4f sure %.2f need %.0f run %d slope %.0f"%(d,r,*a))
