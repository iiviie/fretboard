"""Does the study hold the neck our own eye sees? On one reel the tracking had followed window blinds, on its other half it had cut the neck off at the 6th fret, and three of the dots with it.
python exp_again.py signs PART OF      every study in use: frames in which the eye reads this strip, wires it sees in the picture that are not on the strip      data/judge/again_signs_<PART>.pkl
python exp_again.py study ID...        those studied once more from where the eye sees the neck                                                        data/seen4/<id>.pkl
python exp_again.py score              where the frets are known: right before, right after (the known wires carried over through the picture)"""
import sys,json,pickle,time,warnings; warnings.simplefilter("ignore"); import numpy as np
from video_tabs import eye,watch,views,find,number,count,sharp; from video_tabs.notes import DATA
Z=DATA/"seen4"


def shots(k):
    n,seen,lost=pickle.load(open(DATA/f"seen3/{k}.pkl","rb")); F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); return n,seen,lost,F[:,y0:y1,x0:x1]


def signs(part,of):
    o={}
    for f in sorted((DATA/"seen3").glob("*.pkl"))[part::of]:
        t=time.time(); n,seen,_,raw=shots(f.stem)
        for c,(i,d) in enumerate(seen):
            if "cut" in d: o[f"{f.stem}_{c}"]=(len(d.get("eye") or []),views.missed(raw,np.asarray(i),d))
        print(f.stem[:5],[(o[f"{f.stem}_{c}"][0],None if o[f"{f.stem}_{c}"][1] is None else round(o[f"{f.stem}_{c}"][1],1)) for c in range(len(seen)) if f"{f.stem}_{c}" in o],"%.0f s"%(time.time()-t),flush=True)
    pickle.dump(o,open(DATA/f"judge/again_signs_{part}.pkl","wb"))


def again(k):
    Z.mkdir(exist_ok=True)
    if (Z/f"{k}.pkl").exists(): return
    t=time.time(); n,seen,lost,raw=shots(k); table=watch.lift(raw)[0]; out=[]
    S=pickle.load(open(DATA/"judge/again_signs_0.pkl","rb")) if (DATA/"judge/again_signs_0.pkl").exists() else {}
    for c,(i,d) in enumerate(seen):
        if (S.get(f"{k}_{c}",(0,99))[1] or 0)<4: out.append(None); continue                                       # only where wires are missing
        i=np.asarray(i)[:250]; r=watch.take(raw,i); ref=find.reference(r,min(1,900/max(r.shape[1:3])))
        if ref is None: out.append(None); continue
        try: b=table[r]; d2,q=views.study(b,watch.hands(b),r,ref); d2["eye"]=find.votes(r,d2); d2["found"]="board net"; out.append((i,d2,q))
        except Exception as e: print(k,c,type(e).__name__,e,flush=True); out.append(None)
    p=(Z/f"{k}.part"); pickle.dump(out,open(p,"wb")); p.rename(Z/f"{k}.pkl"); print(k[:5],[None if x is None else (round(x[2],2),len(x[1]["eye"])) for x in out],"%.0f s"%(time.time()-t),flush=True)


def carry(a,b,X):
    """points along one study's strip -> along another's, through the picture, middle of nine frames"""
    n=min(len(a["cut"]["M"]),len(b["cut"]["M"]),len(a["likeness"]))-1; return np.median([views.place(b,i,views.place(a,i,X),True) for i in np.linspace(0,n,9).astype(int)],0)


def right(d,ns,T):
    F=number.features(d,ns,d["sharp"]); t=[number.total(f) for f in F]
    if not F: return "no ladder",0.,None
    j=int(np.argmin(t)); law=F[j]["law"]; n=np.arange(-14,40); X=count.law(law,n); g=np.isfinite(X); o=np.argsort(X[g]); e=np.array([np.interp(x,X[g][o],n[g][o])-f for x,f in T]) if T else None
    return "?" if T is None else "right" if abs(np.median(e))<.7 and np.abs(e-np.median(e)).max()<.9 else "WRONG %+.1f"%np.median(e),round(float(number.chances(t)[j]),2),law


def score():
    import fit_trust; T=fit_trust.readers(); S=pickle.load(open(DATA/"judge/again_signs_0.pkl","rb"))
    for f in sorted(Z.glob("*.pkl")):
        k=f.stem; seen=pickle.load(open(DATA/f"seen3/{k}.pkl","rb"))[1]; h=pickle.load(open(DATA/f"heard7/{k}.pkl","rb"))[0]; raw=None
        for c,(x,(i,d)) in enumerate(zip(pickle.load(open(f,"rb")),seen)):
            if x is None: continue
            d2,q2=x[1],x[2]; at={int(v):j for j,v in enumerate(i)}; at2={int(v):j for j,v in enumerate(x[0])}; ns,ns2=([dict(z,t=a[int(z["t"]*watch.FPS)]/watch.FPS) for _,g in h for z in g if int(z["t"]*watch.FPS) in a] for a in (at,at2)); t=T.get(f"{k}_{c}",(None,None))[1]
            if raw is None: raw=shots(k)[3]
            q=float(count.ladder(d["sharp"],top=1)[0][0][0]) if d.get("sharp") is not None and count.ladder(d["sharp"],top=1)[0] else 0.; m,m2=S.get(f"{k}_{c}",(0,None))[1],views.missed(raw,np.asarray(x[0]),d2); t2=None if t is None else list(zip(carry(d,d2,np.array([a for a,_ in t],float)),[b for _,b in t]))
            print("%-8s notes %3d | before: ladder %.2f missed %s hands %s %s | after: ladder %.2f missed %s hands %s %s | taken: %s"%(k[:5]+"_%d"%c,len(ns),q,m,eye.pairs(d) is not None,right(d,ns,t)[:2] if len(ns)>5 else "",q2,m2,eye.pairs(d2) is not None,right(d2,ns2,t2)[:2] if len(ns2)>5 else "",views.better(d,q,m,d2,q2,m2)),flush=True)


if __name__=="__main__":
    if sys.argv[1]=="score": score()
    if sys.argv[1]=="signs": signs(int(sys.argv[2]),int(sys.argv[3]))
    if sys.argv[1]=="study": [again(k) for k in sys.argv[2:]]
