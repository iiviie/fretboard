"""How much should the sound of the strings count beside a hand that is seen? Guitar-TECHS player 3 and EGDB's held-out pieces, whose strings are known and which no model learned from, true notes, the real string
sound, a hand simulated as in fit_see.py (three draws).   python exp_voice.py hear | weigh"""
import os,sys,pickle,warnings; os.environ["OMP_NUM_THREADS"]="2"; warnings.simplefilter("ignore"); import numpy as np, soundfile as sf
from video_tabs import finger,watch,hear as ears
from video_tabs.notes import *
import fit_see
P=DATA/"judge/voice_true.pkl"; TAB=str(DATA/"models/live/tab.pt")
def clips():
    for i in range(1,13):
        for v in ("amp","mix","hg"):
            f=DATA/f"audio/gt{i:02d}_{v}.wav"
            if f.exists(): yield f"gt{i:02d}_{v}",f,load(DATA/f"ref/gt{i:02d}.json")["notes"]
    import egdb
    for i in egdb.held():
        if i in egdb.TWINS: continue
        L=egdb.label(i); a=("Marshall","Mesa","Plexi","Ftwin","JCjazz")[i//10%5]; f=egdb.D/f"audio_{a}/{i}.wav"
        if f.exists(): yield f"eg{i}_{a}",f,[note(float(q[0]),float(q[1]),int(q[2]),int(q[3])-OPEN[int(q[2])]) for q in L if 0<=int(q[3])-OPEN[int(q[2])]<=22]
def runs(o,on):
    ns=sorted(({**n} for n in o),key=lambda n:n["t"]); return ns
if __name__=="__main__":
    if sys.argv[1]=="hear":
        R=pickle.load(open(P,"rb")) if P.exists() else {}
        for k,f,T in clips():
            if k in R: continue
            y,sr=sf.read(f,dtype="float32",always_2d=True); ns=[dict(t=n["t"],off=n["off"],midi=n["midi"],how="pick",conf=.9,true=n["string"]) for n in T]; ears.voices(ns,y.mean(1),sr,TAB); R[k]=ns; pickle.dump(R,open(P,"wb")); print(k,len(ns),"right by sound alone %.2f"%np.mean([int(np.argmax([v if 0<=n["midi"]-OPEN[s]<=22 else -99 for s,v in enumerate(n["voice"])]))==n["true"] for n in ns]),flush=True)
    else:
        import egdb; R={k:v for k,v in pickle.load(open(P,"rb")).items() if not(k[:2]=="eg" and int(k[2:].split("_")[0]) in egdb.TWINS)}; from video_tabs import eye; S={}; A={}
        V=(0.,.15,.25,.4,.6,.8,1.,1.4,2.)
        for k,ns in R.items():
            for d in range(3):
                r=np.random.default_rng(d*100+hash(k)%97 if False else [d,*map(ord,k)]); a=min(n["t"] for n in ns); N=[dict(n,t=n["t"]-a,off=n["off"]-a) for n in ns if n["t"]-a<40]
                L=np.array([[n["t"],n["off"],n["true"],n["midi"]] for n in N],float); h=fit_see.hand_of(L,r,int((L[:,1].max()+2)*watch.FPS)); see=eye.seer(h)
                F=[dict(n) for n in N if r.random()>.1]; finger.W["voice"]=0.; q=finger.assign([dict(n) for n in F],see); on=[int(n["t"]*watch.FPS)<len(h) and np.isfinite(h[int(n["t"]*watch.FPS)]).all() for n in F]; ok=ears.calibrate(F,q,on); A.setdefault(k,[]).append(ok or 0)
                for n,x in zip(F,on): n["voice"]=n["voice"]*(1. if x or ok else 2.)
                for v in V: finger.W["voice"]=v; o=finger.assign([dict(n) for n in F],see); S.setdefault((k,v),[]).append(np.mean([x["string"]==x["true"] for x in o]))
        G={"player 3, amp":"_amp","player 3, band":"_mix","player 3, gain":"_hg","EGDB held out":"eg"}
        print("%-16s"%"string right"," ".join("%5.2f"%v for v in V))
        for g,m in G.items(): K=sorted({k for k,_ in S if (k.startswith("eg") if m=="eg" else k.endswith(m))}); print("%-16s"%g," ".join("%.3f"%np.mean([np.mean(S[k,v]) for k in K]) for v in V),len(K),"clips")
