"""The prices of fingering, fitted on recordings whose strings are known (EGDB without its held-out pieces, GuitarSet solos, Guitar-TECHS players 1 and 2), each player given a seen hand
with the camera's errors: off by a fixed .5 fret per clip and by 1.1 more that change within .25 s, some 1.6 frets wide, sometimes gone. Those errors were measured on the four filmed clips; the
prices never see them.   python fit_see.py N [W]        -> data/judge/fit_see.json; test: python exp_hand.py fit"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,json,time,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import finger,watch; from video_tabs.notes import *
FPS=watch.FPS
def rows():
    import egdb; o=[]
    for i in range(1,241):
        if i%10 and egdb.whole(i): o.append(("eg%d"%i,np.array(egdb.label(i),float)[:,:4]))
    for f in sorted((DATA/"real").glob("*.npy")):
        if "comp" in f.name or f.name[:2] not in ("gs","P1","P2"): continue
        o.append((f.stem,np.load(f).astype(float)[:,:4]))
    return o
def hand_of(L,r,n):
    """what the camera would have said"""
    t=np.arange(n)/FPS; f=L[:,3]-np.array(OPEN)[L[:,2].astype(int)]; g=f>0; tt,f=L[g,0],f[g]; h=np.full((n,2),np.nan); a=np.exp(-1/FPS/.25); z=r.normal(0,1.1); b=r.normal(0,.5); last=None
    for i in range(n):
        z=a*z+np.sqrt(1-a*a)*r.normal(0,1.1); w=np.abs(tt-t[i])<.6
        if w.any(): last=(f[w].min()+f[w].max())/2
        elif last is None or np.abs(tt-t[i]).min()>1.5: continue
        c=last+b+z; d=max(.4,r.normal(1.6,.9))/2; h[i]=c-d,c+d
    if r.random()<.25: a_=r.integers(0,n); h[a_:a_+int(r.integers(5,30))]=np.nan
    return h
def material(many,seed,part):
    r=np.random.default_rng(seed); R=rows(); R=[q for i,q in enumerate(R) if (i%4==0)==(part=="check")]; eg=[q for q in R if q[0][:2]=="eg"]; gs=[q for q in R if q[0][:2]=="gs"]; te=[q for q in R if q[0][0]=="P"]; o=[]
    while len(o)<many:
        k,L=[eg,eg,gs,te][len(o)%4][r.integers(len([eg,eg,gs,te][len(o)%4]))]; a=r.uniform(0,max(.1,L[:,0].max()-10)); L=L[(L[:,0]>=a)&(L[:,0]<a+14)]; f=L[:,3]-np.array(OPEN)[L[:,2].astype(int)]; L=L[(f>=0)&(f<=22)]
        if len(L)<14: continue
        L=L[:70].copy(); L[:,:2]-=a; L=L[np.lexsort((L[:,3],np.round(L[:,0],3)))]; h=hand_of(L,r,int(15*FPS)); ns=[]
        for q in L:
            if r.random()<.1: continue
            ns.append(dict(t=float(q[0]),off=float(q[1]),midi=int(q[3]),how="pick",true=int(q[2])))
            if r.random()<.07: ns.append(dict(t=float(q[0])+r.uniform(.06,.4),off=float(q[1])+.4,midi=int(q[3])+int(r.choice([0,0,12,-12,1,-1])),how="pick",true=-1))
        o.append((k,sorted(ns,key=lambda n:n["t"]),h))
    return o
def seer(hand,w):
    """round: cost grows with the square of the distance from the middle of the hand; else straight outside its edges"""
    n=np.arange(25)
    def see(t):
        i=int(round((t+.03)*FPS))
        if i>=len(hand) or np.isnan(hand[i,0]): return None
        lo,hi=hand[i]
        if w["round"]: v=np.minimum(w["cost"]*np.maximum(0,np.abs(n-(lo+hi)/2)-w["slack"])**2/2,w["cap"])
        else: v=np.minimum(w["cost"]*np.maximum(0,np.maximum(lo-w["slack"]-n,n-hi-w["slack"])),w["cap"])
        v[0]=w["zero"]; return np.tile(v,(6,1))
    return see
NOW=dict({k:finger.W[k] for k in ("shift","hop","reach","open","high","time")},cost=.55,slack=1.,cap=4.,zero=0.,round=0)
S=None
def start(m): global S; S=m
def acc(w):
    v={k:w[k] for k in ("shift","hop","reach","open","high","time")}|dict(voice=0.); r=[]
    for k,ns,h in S: o=finger.assign([dict(n) for n in ns],seer(h,w),w=v); r.append(np.mean([x["string"]==x["true"] for x in o if x["true"]>=0]))
    return float(np.mean(r))
if __name__=="__main__":
    many=int(sys.argv[1]); J=int(sys.argv[2]) if len(sys.argv)>2 else 3; r=np.random.default_rng(1); t=time.time(); A,B=material(140,1,"fit"),material(200,2,"check"); print("%d + %d windows, %.0f s"%(len(A),len(B),time.time()-t),flush=True)
    def move(b,s): c={k:(v*float(np.exp(r.normal(0,s))) if k not in("round","zero") else v) for k,v in b.items()}; c["zero"]=max(0.,b["zero"]+r.normal(0,s)); return c
    ROUND=dict(NOW,cost=.8,slack=.5,cap=8.,round=1)
    with ProcessPoolExecutor(J,initializer=start,initargs=(A,)) as ex:
        P=[NOW,ROUND]+[move(NOW,.7) for _ in range(many//2)]+[move(ROUND,.7) for _ in range(many//2)]; V=list(ex.map(acc,P)); print("now %.3f, round %.3f, best of first %.3f  %.0f s"%(V[0],V[1],max(V),time.time()-t),flush=True)
        for s in (.4,.25,.15):
            o=np.argsort(V)[::-1][:8]; N=[move(P[o[i%8]],s) for i in range(many//2)]; P+=N; V+=list(ex.map(acc,N)); print("best %.3f  %.0f s"%(max(V),time.time()-t),flush=True)
    top=[P[i] for i in np.argsort(V)[::-1]]; mean=lambda q:{k:float(np.exp(np.mean([np.log(max(1e-3,x[k])) for x in q]))) if k!="round" else q[0]["round"] for k in q[0]}
    F={"now":NOW,"best straight":next(x for x in top if not x["round"]),"best round":next(x for x in top if x["round"]),"mean of ten straight":mean([x for x in top if not x["round"]][:10]),"mean of ten round":mean([x for x in top if x["round"]][:10])}
    with ProcessPoolExecutor(J,initializer=start,initargs=(B,)) as ex: C=list(ex.map(acc,F.values()))
    for (k,w),c in zip(F.items(),C): print("%-22s other pieces %.3f"%(k,c),{a:round(b,3) for a,b in w.items()})
    json.dump(F,open(DATA/"judge/fit_see.json","w"))
