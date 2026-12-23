"""The whole pipeline on GuiFiR-Vid (rules in guifir.py): sound and picture of each clip once, kept, then numbered, fingered and scored.
python guifir_tab.py hear|look val|test [MINUTES]   |   python guifir_tab.py clock val|test (once, after hear)   |   python guifir_tab.py score val|test"""
import os,sys,time,json,pickle,subprocess,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","2"); import numpy as np
from guifir import labels,video,rulers,place,fret,OUT; from video_tabs.notes import *
D=DATA/"guifir"; D.mkdir(exist_ok=True); 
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
    done,hand,cams,_=tab.join(h,n,seen); E=[dict(x) for x in done[0] if x.get("fret") is not None]; return k,E,cams,tab.said(done,seen,cams),lost,len(seen)
def clock(part):
    """how a clip's labels count time: thirty a second or the clip's own rate, and how late they come (one delay per song, at most .2 s: the cursor of some channels runs behind the sound). Found from the notes heard
    without the picture, the same for every method. Pitches off by the same amount on one string: another tuning"""
    import cv2; f=DATA/f"judge/guifir_clock_{part}.json"; f.unlink(missing_ok=True); L=labels(part); V={}; W=np.arange(-.2,.201,.02); song=lambda k:k.rsplit("_",1)[0]
    for k,Q in L.items():
        r=float(cv2.VideoCapture(str(video(k))).get(5)); E=pickle.load(open(D/f"{k}.hear.pkl","rb"))[0][1]; T0=[[(q["n"]-1),x] for q in Q for x in truth([q])]; V[k]={}
        for c in {30.,30. if abs(r-30)<.2 else round(r,2)}:
            for w in W: V[k][c,round(float(w),2)]=len(match([dict(x,t=n/c+w) for n,x in T0],E,tol=.06))
    O={}; close={}
    for g in {song(k) for k in L}:
        K=[k for k in L if song(k)==g]; best=lambda k,w:max((V[k][c,x],c!=30.,c) for c,x in V[k] if x==w); tot={w:sum(best(k,w)[0] for k in K) for w in {x for _,x in V[K[0]]}}; w=max(tot,key=lambda w:(tot[w],-abs(w)))
        for k in K:
            O[k]=(best(k,w)[2],w); z=sorted((V[k][c,w] for c in {c for c,_ in V[k]}),reverse=True)
            if len(z)>1 and z[0]<1.3*z[1]+2: close[k]=z
    f.write_text(json.dumps(O)); L=labels(part); S={}
    for k,Q in L.items():
        E=pickle.load(open(D/f"{k}.hear.pkl","rb"))[0][1]; T=truth(Q)
        for s in range(6):
            t=[x for x in T if x["string"]==s]; S.setdefault((song(k),s),[]).append([len(match([dict(x,midi=x["midi"]+d) for x in t],E,tol=.08)) for d in range(-4,5)]+[len(t)])
    odd={}
    for (g,s),v in S.items():
        v=np.sum(v,0); b=int(np.argmax(v[:9])); 
        if b!=4 and v[b]>=max(4,2*v[4]) and v[b]>.4*v[9]: odd.setdefault(g,{})["eBGDAE"[s]]=(b-4,int(v[b]),int(v[4]),int(v[9]))
    (DATA/f"judge/guifir_tuning_{part}.json").write_text(json.dumps(odd)); print(part,"clocks:",{c:sum(v[0]==c for v in O.values()) for c in {v[0] for v in O.values()}},"| delay by song:",{song(k):v[1] for k,v in O.items()}); print("clock unsure:",close); print("strings tuned otherwise (semitones, notes that fit so, notes that fit as standard, notes):",odd)
def judged(T,E):
    """our notes at labelled moments: the labels skip whole stretches of some clips, and what we write there nobody can judge; where a moment is labelled, all its strings are"""
    t=np.unique([x["t"] for x in T]); return [x for x in E if len(t) and np.abs(t-x["t"]).min()<=.10]
def f1(T,E,by=None): E=judged(T,E); M=match(T,E,tol=.10,by=by); return 2*len(M)/max(1,len(T)+len(E)),len(M)
def score_(part):
    from concurrent.futures import ProcessPoolExecutor
    L=labels(part); K=[k for k in L if (D/f"{k}.hear.pkl").exists()]; S=[k for k in K if (D/f"{k}.look.pkl").exists()]; same=lambda a,b:a["string"]==b["string"]
    with ProcessPoolExecutor(3) as ex: B=list(ex.map(one,[(k,L[k],True) for k in K])); V=list(ex.map(one,[(k,L[k],False) for k in S]))
    d=[]
    for k,E,*_ in B: T=truth(L[k]); d+=[T[i]["t"]-E[j]["t"] for i,j in match(T,E,tol=.25)]
    print("%s: labels come %.3f s after our starts (middle half %.3f .. %.3f, %d notes)"%(part,np.median(d),*np.percentile(d,[25,75]),len(d)))
    odd=set(json.loads((DATA/f"judge/guifir_tuning_{part}.json").read_text())); song=lambda k:k.rsplit("_",1)[0]; R={}
    for name,X in (("sound alone",B),("with picture",V)):
        if not X: continue
        Z=[(k,truth(L[k]),E) for k,E,*_ in X]; R[name]={k:f1(T,E,same)[0] for k,T,E in Z}
        for what,z in (("all",Z),("standard tuning",[q for q in Z if song(q[0]) not in odd])) if odd else (("all",Z),):
            h,w,m=(sum(v) for v in ((f1(T,E)[1] for _,T,E in z),(f1(T,E,same)[1] for _,T,E in z),(len(T) for _,T,_ in z))); r=np.random.default_rng(0); G=sorted({song(q[0]) for q in z}); by=[np.mean([f1(T,E,same)[0] for k,T,E in z if song(k)==g]) for g in G]; ci=np.percentile([np.mean(r.choice(by,len(by))) for _ in range(4000)],[2.5,97.5])
            print("%-13s %-16s %3d clips  notes %.3f  tab %.3f  (by song %.3f, 95%% %.3f..%.3f) | of %d labelled notes: heard %.3f, written on the right string and fret %.3f; string right of those heard %.3f"%(name,what,len(z),np.mean([f1(T,E)[0] for _,T,E in z]),np.mean([f1(T,E,same)[0] for _,T,E in z]),np.mean(by),*ci,m,h/m,w/m,w/max(1,h)))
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
    if sys.argv[1]=="clock": clock(sys.argv[2])
    elif sys.argv[1]=="score": score_(sys.argv[2])
    else: turn(sys.argv[1],sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 60)
