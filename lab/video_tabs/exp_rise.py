"""Struck again, or still ringing? Ask the recording: a new strike makes the note's overtones jump.   python exp_rise.py [--exam]"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import warnings; warnings.simplefilter("ignore")
from combo import *; from ghosts import rises; from video_tabs import hear
TAG="T20"
def prep(k):
    f=DATA/f"judge/rise{TAG}_{k}.pkl"
    if f.exists(): return k,pickle.load(open(f,"rb"))
    y,sr,r,sp=clip(k); d=pickle.load(open(F_(k,TAG),"rb")); p={q:v.astype("float32") for q,v in d["p"].items()}; c,N=hear.weigh(p); z,K,i=hear.settle(c,N,hear.MIX5); K=sorted(K,key=lambda j:c[j]["f"]); L=[dict(t=c[j]["t"],midi=c[j]["midi"],conf=float(z[j])) for j in K]; v=rises(y,sr,L)[:,0] if L else []; last={}
    for n,u in zip(L,v): n["rise"]=float(u); f0=int(round(n["t"]*judge.FPS)); m=n["midi"]-judge.LOW; n["ring"]=float(N[max(0,f0-6):max(1,f0-1),m].min(initial=1)); n["ago"]=n["t"]-last.get(n["midi"],-9); last[n["midi"]]=n["t"]
    o=(L,d["ref"],d["span"]); pickle.dump(o,open(f,"wb")); return k,o
def keep(L,c):
    """c: rise needed (dB), belief above which no question is asked, asked of: 0 repeats of a ringing pitch, 1 any repeat within .5 s, 2 every note, 3 or 4 as 0 but not in a run of at least that many"""
    need,sure,who=c
    if who>=3:  # a run of the same note is meant: `who` or more others of its pitch within .6 s, and no question is asked
        T={}
        for n in L: T.setdefault(n["midi"],[]).append(n["t"])
        return [n for n in L if n["conf"]>=sure or n["rise"]>=need or not (n["ring"]>.4 and n["ago"]<1.5) or sum(0<abs(t-n["t"])<.6 for t in T[n["midi"]])>=who]
    return [n for n in L if n["conf"]>=sure or n["rise"]>=need or not (who==2 or (who==1 and n["ago"]<.5) or (n["ring"]>.4 and n["ago"]<1.5))]
if __name__=="__main__":
    S=D_+R_+(X_ if "--exam" in sys.argv else [])
    with ProcessPoolExecutor(4) as ex: P=dict(ex.map(prep,S))
    C=[(-99,1,0)]+[(n,s,w) for n in (2,4,6,8,10) for s in (.6,.7,.8,.9,1.01) for w in (0,1,2,3,4)]; R={k:[score(r,keep(L,c),span=sp)["note"] for c in C] for k,(L,r,sp) in P.items()}
    B=sorted(range(len(C)),key=lambda j:-mean(R,j,D_)); print("now        dev",line(R,0,D_)); print("           rest",line(R,0,R_))
    for j in B[:5]: print("%-14s dev"%(C[j],),line(R,j,D_)); print("              rest",line(R,j,R_))
    if "--exam" in sys.argv: print("exam now ",line(R,0,X_)); print("exam best",line(R,B[0],X_))
