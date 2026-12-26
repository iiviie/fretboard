"""The same pitches in the same rhythm once more: placed the same way? And does it help to let such passages share what camera and string sound say?
python exp_twice.py same            recordings with true strings: how often a note and its twin lie on the same string
python exp_twice.py made            true strings, a hand simulated as in fit_see.py; the real string sound for player 3 and EGDB's held-out pieces, none for the others
python exp_twice.py film|val|fresh|reel     real pictures, on top of the bare places (exp_bare.py)"""
import os,sys,glob,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import finger,eye,watch,hear as ears; from video_tabs.notes import *
def twins(ns,need=.7,wide=1.5,least=5,tol=.07,apart=.5):
    """per note the others of its pitch whose surroundings sound the same: of the notes within `wide` s of either a share `need`, and at least `least`, comes at the same moment with the same pitch"""
    t=np.array([n["t"] for n in ns],float); m=np.array([n["midi"] for n in ns]); o=[[] for _ in ns]; W=[np.flatnonzero(np.abs(t-x)<=wide) for x in t]
    for i in range(len(ns)):
        for j in np.flatnonzero((m==m[i])&(t-t[i]>=apart)):
            a,b=W[i],W[j]; q=(np.abs((t[a]-t[i])[:,None]-(t[b]-t[j])[None])<=tol)&(m[a][:,None]==m[b][None]); k=min(q.any(1).sum(),q.any(0).sum())
            if k>=least and 2*k/(len(a)+len(b))>=need: o[i].append(int(j)); o[j].append(i)
    return o
def shared(ns,see,voice,power=1.,**w):
    """the notes, their `voice` changed so that every string costs what it costs on average over the note and its twins, times (1 + twins)^power"""
    U=[]; o=[]; S=np.arange(6)
    for n in ns: f=n["midi"]-np.array(OPEN); v=see(n["t"]) if see else None; U.append(None if v is None and n.get("voice") is None else np.where((f>=0)&(f<=22),(0. if v is None else v[S,np.clip(f,0,24)])-voice*(0. if n.get("voice") is None else n["voice"][:6]),0.))
    for n,u,J in zip(ns,U,twins(ns,**w)):
        A=[U[j] for j in J if U[j] is not None]
        if A: A+=[u] if u is not None else []; f=n["midi"]-np.array(OPEN); v=see(n["t"]) if see else None; n=dict(n,voice=((0. if v is None else v[S,np.clip(f,0,24)])-np.mean(A,0)*len(A)**power)/voice)
        o.append(n)
    return o
def same():
    import egdb; from fit_see import rows; G={}
    for k,L in rows(): G.setdefault("EGDB" if k[:2]=="eg" else "GuitarSet solos" if k[:2]=="gs" else "players 1 and 2",[]).append(L)
    G["player 3"]=[np.array([[n["t"],n["off"],n["string"],n["midi"]] for n in load(f)["notes"]]) for f in sorted(glob.glob(str(DATA/"ref/gt??.json")))]
    for g,Q in G.items():
        e,b,n,h=[],[],0,0
        for L in Q: L=L[np.argsort(L[:,0])][:400]; T=twins([dict(t=x[0],midi=int(round(x[3]))) for x in L]); s=L[:,2]; e+=[s[i]==s[j] for i,q in enumerate(T) for j in q]; n+=len(L); h+=sum(map(bool,T)); m=L[:,3].round(); b+=list((s[:,None]==s[None])[(m[:,None]==m[None])&~np.eye(len(L),dtype=bool)])
        print("%-16s %5d notes, %.2f of them have a twin; on the same string %.3f, any two notes of one pitch in a piece %.3f"%(g,n,h/n,np.mean(e),np.mean(b)))
def tried(a):
    """(group, piece, right strings before, after with power .5, after with power 1)"""
    g,k,F,h,v=a; finger.W["voice"]=v; see=eye.seer(h); f=lambda ns:[x["string"]==x["true"] for x in finger.assign([dict(x) for x in ns],see) if x["true"]>=0]; return g,k,f(F),*[f(shared(F,see,v,p)) for p in (.5,1.)]
def made():
    import fit_see,egdb; J=[]
    for k,ns in pickle.load(open(DATA/"judge/voice_true.pkl","rb")).items():
        if k[:2]=="eg" and int(k[2:].split("_")[0]) in egdb.TWINS: continue
        for d in range(3):                                                       # as in exp_voice.py
            r=np.random.default_rng([d,*map(ord,k)]); a=min(n["t"] for n in ns); N=[dict(n,t=n["t"]-a,off=n["off"]-a) for n in ns if n["t"]-a<40]; h=fit_see.hand_of(np.array([[n["t"],n["off"],n["true"],n["midi"]] for n in N],float),r,int((max(n["off"] for n in N)+2)*watch.FPS)); F=sorted([dict(n) for n in N if r.random()>.1],key=lambda n:n["t"])
            finger.W["voice"]=0.; q=finger.assign([dict(n) for n in F],eye.seer(h)); on=[int(n["t"]*watch.FPS)<len(h) and np.isfinite(h[int(n["t"]*watch.FPS)]).all() for n in F]; ok=ears.calibrate(F,q,on)
            for n,x in zip(F,on): n["voice"]=n["voice"]*(1. if x or ok else 2.)
            J.append(("EGDB held out, real string sound" if k[:2]=="eg" else "player 3, real string sound",k.split("_")[0],F,h,.4))
    J+=[({"eg":"EGDB","gs":"GuitarSet solos"}.get(k[:2],"players 1 and 2"),k,ns,h,.4) for part in ("fit","check") for k,ns,h in fit_see.material(240,5,part)]
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(tried,J,chunksize=8))
    for g in dict.fromkeys(r[0] for r in R):
        Q=[r for r in R if r[0]==g]; print("%-34s %3d windows of %3d pieces: right string %.3f"%(g,len(Q),len({r[1] for r in Q}),np.mean([np.mean(r[2]) for r in Q])),"|".join(" power %s: %.3f, %d notes better, %d worse "%(p,np.mean([np.mean(r[i]) for r in Q]),sum(y and not x for r in Q for x,y in zip(r[2],r[i])),sum(x and not y for r in Q for x,y in zip(r[2],r[i]))) for p,i in ((.5,3),(1,4))))
def seen(part):
    import exp_bare as b,tab,guifir_tab as g; A=finger.assign; tot=np.zeros(3,int); F_=[]
    for k in b.clips(part):
        h,n,S,_=b.load_(part,k); [d.update(small=s) for (_,d),s in zip(S,pickle.load(open(b.D/f"small/{k}.pkl","rb")))]; T,capo=b.truth(part,k); o=[]; K=[]
        def spy(ns,see=None,**w): K.append(([dict(x) for x in ns],see)); return A(ns,see,**w)
        finger.assign=spy
        try: tab.join(h,n,S)
        finally: finger.assign=A
        ns,see=K[-len(h)]; finger.W["voice"]=tab.VOICE; tol,R=.08 if part in("film","reel","checked") else .1 if part=="val" else .22,[]
        for x in (ns,shared(ns,see,tab.VOICE)): E=[q for q in finger.tidy(A([dict(q) for q in x],see)) if q.get("fret") is not None]; F_.append(score(T,E,span=(T[0]["t"]-.1,T[-1]["off"]))["tab"]["f"] if tol==.08 else g.f1(T,E,g.TUNES,capo,tol)[0]); R.append({i:g.TUNES(T[i],E[j]) for i,j in match(T,E,tol=tol)})
        tot+=(sum(R[1].get(i,False) and not v for i,v in R[0].items()),sum(v and not R[1].get(i,True) for i,v in R[0].items()),sum(map(bool,twins(ns))))
    print(part,"%d clips, %d notes with a twin | right string and fret %.3f -> %.3f | %d notes better, %d worse"%(len(F_)//2,tot[2],np.mean(F_[::2]),np.mean(F_[1::2]),*tot[:2]))
if __name__=="__main__": dict(same=same,made=made).get(sys.argv[1],lambda:seen(sys.argv[1]))()
