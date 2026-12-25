"""May a study start where our own model sees the neck, instead of at the clearest row of bars? That way it would seldom have to be done twice.
python exp_first.py study [PART OF [MINUTES]]   both studies of every neck with known frets (96 of reels, 30 lesson clips), first 15 s at most      data/judge/first/<neck>.pkl
python exp_first.py score                       both orders, by the rule the pipeline uses (views.pick): numbered right, called sure, seconds"""
import os,sys,time,pickle,warnings; os.environ.setdefault("OMP_NUM_THREADS","2"); warnings.simplefilter("ignore"); import cv2,numpy as np
from video_tabs import eye,watch,views,find,number; from video_tabs.notes import DATA
Z=DATA/"judge/first"; MOST=150


def both(raw,idx):
    """{way: (study, ladder, wires missed, seconds)}"""
    r=watch.take(raw,idx); f=watch.lift(raw)[0][r]; t=time.time(); H=watch.hands(f); h=time.time()-t; o={}
    for way in ("bars","eye"):
        t=time.time(); ref=find.reference(r,min(1,900/max(r.shape[1:3]))) if way=="eye" else None
        if way=="eye" and ref is None: o[way]=(None,0.,None,time.time()-t); continue
        try: d,q=views.study(f,H,r,ref); s=time.time()-t; m=views.missed(r,np.arange(len(r)),d); d["eye"]=find.votes(r,d); d["found"]=way; o[way]=(d,q,m,s)
        except Exception as e: print("  ",way,type(e).__name__,e,flush=True); o[way]=(None,0.,None,time.time()-t)
    return o,h


def reel(k):
    r,c=k.rsplit("_",1); idx=np.asarray(pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1][int(c)][0])[:MOST]; F=watch.frames(DATA/f"reels/{r}.mp4",most=0); y0,y1,x0,x1=watch.picture_box(F); return idx,None,*both(F[:,y0:y1,x0:x1],idx)


def lesson(k):
    import guifir_tab as g; from guifir import video; from video_tabs import boardnet as bn; w=g.eye_for(k); find._net[w]=find._net.get(w) or bn.load(w); find._net["n"]=find._net[w]                # weights that never saw this clip's channel
    F=watch.frames(video(k),most=0); y0,y1,x0,x1=watch.picture_box(F); idx=views.cameras(F[:,y0:y1,x0:x1])[0][:MOST]; return idx,dict(x0=int(x0),y0=int(y0),width=int(F.shape[2])),*both(F[:,y0:y1,x0:x1],idx)


def study(part=0,of=1,minutes=600):
    import fit_trust; from guifir import labels; Z.mkdir(parents=True,exist_ok=True); t0=time.time(); T=[("reel",k) for k in sorted(fit_trust.readers())]+[("lesson",k) for k in labels("val")]
    for i,(w,k) in enumerate(T[part::of]):
        p=Z/f"{w}.{k}.pkl"
        if p.exists(): continue
        if time.time()-t0>60*minutes: print("left",len(T[part::of])-i,flush=True); return
        t=time.time(); r=(reel if w=="reel" else lesson)(k); tmp=p.with_suffix(".part"); pickle.dump(r,open(tmp,"wb")); tmp.rename(p); print(w,i,{n:(round(x[1],2),x[2],round(x[3])) for n,x in r[2].items()},"%.0f s"%(time.time()-t),flush=True)
    print("left 0",flush=True)


def told(a):
    """one neck -> (kind, {order: (right?, chance, seconds, which study was taken, how many were made)})"""
    cv2.setNumThreads(1); import fit_trust; from exp_again import carry,right; w,k=a.stem.split(".",1); idx,box,B,h=pickle.load(open(a,"rb")); at={int(f):i for i,f in enumerate(idx)}; o={}
    if w=="reel": r,c=k.rsplit("_",1); H=pickle.load(open(DATA/f"heard7/{r}.pkl","rb"))[0]; old=pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1][int(c)][1]; T=fit_trust.readers()[k][1]; heard=[x for _,g in H for x in g]
    else: import guifir_tab as g; from guifir import labels,rulers; L,U=labels("val")[k],rulers("val")[k]; heard=pickle.load(open(g.D/f"{k}.hear.pkl","rb"))[0][1]
    ns=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS) for x in heard if int(x["t"]*watch.FPS) in at]
    for way in ("bars","eye"):
        made=[]; run=lambda n:(made.append(n),(*B[n][:3],None))[1]; d,_=views.pick(run,way); s=h+sum(B[n][3] for n in made)
        if d is None or len(ns)<6: o[way]=(None,0.,s,None,len(made)); continue
        F=number.features(d,ns,d["sharp"])
        if not F: o[way]=(False,0.,s,d["found"],len(made)); continue
        if w=="reel": z=right(d,ns,list(zip(carry(old,d,np.array([x for x,_ in T],float)),[f for _,f in T]))); ok,p=z[0]=="right",z[1]
        else: t=[number.total(f) for f in F]; j=int(np.argmin(t)); e=g.off(L,U,idx,d,F[j]["law"],box); ok,p=e is not None and abs(e)<.5,float(number.chances(t)[j])
        o[way]=(ok,p,s,d["found"],len(made))
    return w,k,o


def score():
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(3) as ex: R=[r for r in ex.map(told,sorted(Z.glob("*.pkl"))) if all(x[0] is not None for x in r[2].values())]
    pickle.dump(R,open(DATA/"judge/first.pkl","wb"))
    for w in ("reel","lesson"):
        Q=[o for k,_,o in R if k==w]
        for way in ("bars","eye"): x=[o[way] for o in Q]; sure=[v for v in x if v[1]>=number.SURE]; print("%-6s %-4s first: right %d of %d, sure %d and %d of them right | %.0f s a neck, second study needed for %d | taken from the eye: %d"%(w,way,sum(v[0] for v in x),len(x),len(sure),sum(v[0] for v in sure),np.mean([v[2] for v in x]) if x else 0,sum(v[4]>1 for v in x),sum(v[3]=="eye" for v in x)))
        print("       only bars first right:",sum(o["bars"][0] and not o["eye"][0] for o in Q),"| only eye first right:",sum(o["eye"][0] and not o["bars"][0] for o in Q))


if __name__=="__main__":
    if sys.argv[1]=="score": score()
    else: study(*map(int,sys.argv[2:]))
