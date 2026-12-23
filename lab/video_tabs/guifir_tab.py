"""The whole pipeline on GuiFiR-Vid (rules in guifir.py): sound and picture of each clip once, kept, then numbered, fingered and scored.
python guifir_tab.py hear|look val|test [MINUTES]   |   python guifir_tab.py score val|test"""
import os,sys,time,json,pickle,subprocess,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","2"); import numpy as np
from guifir import labels,video,rulers,place,fret,OUT; from video_tabs.notes import *
D=DATA/"guifir"; D.mkdir(exist_ok=True); LAG=0.                              # labels minus our starts, one number for all clips, measured on val (score val prints it)
def truth(Q):
    """the tab as notes, frets from the nut: an open string under a capo sounds at the capo's fret"""
    return [note(q["t"],q["t"]+.3,s,f) for q in Q for s,f in enumerate(q["tab"]) if f!=20]
def hear(k):
    import soundfile as sf,tab; from video_tabs import hear as ears; w=D/f"{k}.wav"; subprocess.run(["ffmpeg","-v","error","-y","-i",str(video(k)),"-vn","-ar","44100","-ac","2",str(w)],check=True); y,sr=sf.read(w,dtype="float32",always_2d=True); w.unlink(); return ears.guitars(y.mean(1,keepdims=True),sr,tab.BIG,str(tab.TAB))
def look(k):
    from video_tabs import watch,views                                         # tab.see, keeping where the picture was cut out
    F=watch.frames(video(k)); y0,y1,x0,x1=watch.picture_box(F); raw=F[:,y0:y1,x0:x1]; f,_=watch.brighten(raw); return (len(f),*views.look(f,raw),dict(x0=int(x0),y0=int(y0),width=int(F.shape[2])))
def turn(what,part,minutes):
    t=time.time(); K=list(labels(part)); T=[k for k in K if not (D/f"{k}.{what}.pkl").exists()]
    for i,k in enumerate(T):
        if time.time()-t>60*minutes: print("left",len(T)-i,flush=True); return
        z=time.time()
        try: r=(hear if what=="hear" else look)(k)
        except Exception as e: print(k,"FAILED",type(e).__name__,e,flush=True); raise
        f=D/f"{k}.{what}.pkl"; pickle.dump(r,open(f.with_suffix(".part"),"wb")); f.with_suffix(".part").rename(f); print(k,"%.0f s"%(time.time()-z),flush=True)
    print("left 0",flush=True)
def one(a):
    import tab; k,Q,blind=a; h=[(g,ns) for g,ns,_ in pickle.load(open(D/f"{k}.hear.pkl","rb"))]
    if blind: n,seen,lost=0,[],[]
    else: n,seen,lost,_=pickle.load(open(D/f"{k}.look.pkl","rb"))
    done,hand,cams,_=tab.join(h,n,seen); E=[dict(x,t=x["t"]+LAG) for x in done[0] if x.get("fret") is not None]; return k,E,cams,tab.said(done,seen,cams),lost,len(seen)
def f1(T,E,by=None): M=match(T,E,tol=.10,by=by); return 2*len(M)/max(1,len(T)+len(E)),len(M)
def score_(part):
    from concurrent.futures import ProcessPoolExecutor
    L=labels(part); K=[k for k in L if (D/f"{k}.hear.pkl").exists()]; S=[k for k in K if (D/f"{k}.look.pkl").exists()]; same=lambda a,b:a["string"]==b["string"]
    with ProcessPoolExecutor(3) as ex: B=list(ex.map(one,[(k,L[k],True) for k in K])); V=list(ex.map(one,[(k,L[k],False) for k in S]))
    d=[]
    for k,E,*_ in B: T=truth(L[k]); d+=[T[i]["t"]-E[j]["t"] for i,j in match(T,E,tol=.25)]
    print("%s: labels come %.3f s after our starts (middle half %.3f .. %.3f, %d notes); LAG in use %.3f"%(part,np.median(d),*np.percentile(d,[25,75]),len(d),LAG))
    R={}
    for name,X in (("sound alone",B),("with picture",V)):
        if not X: continue
        n=[f1(truth(L[k]),E)[0] for k,E,*_ in X]; t=[f1(truth(L[k]),E,same)[0] for k,E,*_ in X]; R[name]=dict(zip([x[0] for x in X],t)); print("%-13s %3d clips  notes %.3f  tab %.3f  | string right of the notes hit %.3f"%(name,len(X),np.mean(n),np.mean(t),sum(f1(truth(L[k]),E,same)[1] for k,E,*_ in X)/max(1,sum(f1(truth(L[k]),E)[1] for k,E,*_ in X))))
    if V:
        U=rulers(part); from video_tabs import count; c=[]
        for k,E,cams,said,lost,ns in V:
            g=[x for x in cams if not x.get("no_neck")]; e=None
            if g and k not in OUT:
                n,seen,_,box=pickle.load(open(D/f"{k}.look.pkl","rb")); x=g[0]; idx,s=seen[x["camera"]]; e=off(L[k],U[k],idx,s,x["law"],box)
            c.append((k,e,g[0]["chance"] if g else None,bool(g and g[0]["sure"]),said[0])); print("  %-26s notes %.2f tab %.2f (blind %.2f) neck %s chance %s %s %s"%(k,f1(truth(L[k]),E)[0],R["with picture"][k],R["sound alone"][k],"-" if e is None else "%+.1f"%e,c[-1][2],said[0],"; ".join(lost)[:80]))
        c=[x for x in c if x[0] not in OUT]; print("numbering right %d of %d clips; sure on %d, right on %d of them; no neck found on %d"%(sum(x[1] is not None and abs(x[1])<.5 for x in c),len(c),sum(x[3] for x in c),sum(x[3] and x[1] is not None and abs(x[1])<.5 for x in c),sum(x[1] is None for x in c)))
    pickle.dump(dict(blind=B,video=[v for v in V]),open(DATA/f"judge/guifir_tab_{part}.pkl","wb"))
def off(Q,U,idx,s,law,box):
    """middle difference, in frets, between our numbering and the labels': points along our strip, put back into the picture as find.votes does it, read by the labelled corners"""
    from video_tabs import frets,watch; e=[]; C,W,N=s["cut"],s["W"],s["cut"]["L"]; at={int(i):j for j,i in enumerate(idx)}; x=np.linspace(.03,.97,40)*N; r=frets.inverse(law,x)
    for q in Q[::max(1,len(Q)//6)]:
        i=at.get(int(q["t"]*watch.FPS))
        if i is None or i>=len(C["M"]): continue
        y=np.full(len(x),W/2.)
        for top,bot in reversed(C["bent"]): y=top[x.astype(int)]+(y/W-.2)/.6*(bot[x.astype(int)]-top[x.astype(int)])
        p=np.diag([C["fx"],C["fx"],1])@C["M"][i]@C["A"]@np.stack([x,y,np.ones_like(x)]); p=(p[:2]/p[2]).T; p=(p+(box["x0"],box["y0"]))*q["size"][0]/box["width"]; n,v=fret(q,p,U); g=(n>.5)&(n<U[0]-.5)&(np.abs(v-.5)<.8)&np.isfinite(r); e+=list((r-n)[g])
    return float(np.median(e)) if len(e)>20 else None
if __name__=="__main__":
    if sys.argv[1]=="score": score_(sys.argv[2])
    else: turn(sys.argv[1],sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 60)
