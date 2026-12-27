"""Why did the picture make a filmed clip worse than no picture? Its neck was counted twice as dense as it is. The rules against that, each switched off, on kept studies and kept hearing: no video is looked at.
python exp_neck.py score [clips]     film, val with three looks (as kept, today's code with Apple's hands, with MediaPipe's) and 97 lessons of GuiFiR's training part (exp_bare.py): right string and fret; clips: every clip that moves
python exp_neck.py reels             the reels with known frets, all parts of a reel together: numbered right, sure, notes moved
Rules: number.astray (the eye's spacing of the frets against the ladder's), eye.picking (the picking hand seen alone), views.rim (two parts laid on each other by five frames, not one). The studies with either finder: data/offmac/code/data
(film/<clip>.<finder>.pkl, look_<finder>/<clip>.look.pkl), made by offmac_film.py and offmac_look.py there. Beside `now` stand always no picture and no hands (the same studies with every finger taken out); `sound below c`: a part whose neck is less certain than c is not looked at"""
import os,sys,pickle,warnings; os.environ.setdefault("OMP_NUM_THREADS","1"); warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
import tab,guifir,guifir_tab as g,exp_bare as B,fit_trust; from video_tabs import count,eye,number,views; from video_tabs.notes import *
O=DATA/"offmac/code/data"; REAL=number.astray,eye.picking,views.rim; OFF=(lambda *_:False),(lambda *_:np.inf),(lambda d,x,last:views.place(d,min(len(d["cut"]["M"]),len(d["likeness"]))-1 if last else 0,x))
RULES={"now":"111","before":"000","only the spacing":"100","without the spacing":"011","sound below .5":"111","sound when unsure":"111","no hands":"111","no picture":"111"}; LEAST={"sound below .5":.5,"sound when unsure":2.}
def use(k): number.astray,eye.picking,views.rim=(r if c=="1" else o for c,r,o in zip(k,REAL,OFF))
def study(part,look,k):
    if look!="kept": return pickle.load(open(O/(f"film/{k}.{look}.pkl" if part=="film" else f"look_{look}/{k}.look.pkl"),"rb"))[:2]
    _,n,seen,_=B.load_(part,k); f=B.D/f"small/{k}.pkl"
    if f.exists(): [d.update(small=s) for (_,d),s in zip(seen,pickle.load(open(f,"rb")))]
    return n,seen
def one(a):
    part,look,k,rows=a; cv2.setNumThreads(1); o={}; T,capo=B.truth(part,k); h=[(x,ns) for x,ns,*_ in (pickle.load(open((g.D if part=="val" else B.D/"train")/f"{k}.hear.pkl","rb")) if part!="film" else [("",[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge/voiced2.pkl","rb"))[k]])])]
    for r in rows:
        n,seen=(0,[]) if r=="no picture" else study(part,look,k); use(RULES[r])
        if r=="no hands":
            for _,d in seen: e=[[] for _ in d["joints"]]; d.update(joints=e,fingers=e,named=e)
        done,_,cams,_=tab.join(h,n,seen)
        if r in LEAST: bad={c["camera"] for c in cams if not c.get("no_neck") and not c["sure"] and c["chance"]<LEAST[r]}; seen=[x for i,x in enumerate(study(part,look,k)[1]) if i not in bad]; done,*_=tab.join(h,n,seen)
        E=[x for x in done[0] if x.get("fret") is not None]
        if part=="film": f=score(T,E,span=(T[0]["t"]-.1,T[-1]["off"]))["tab"]["f"]; tol=.08
        else: tol=.1 if part=="val" else .22; f=g.f1(T,E,g.TUNES,capo,tol)[0]
        o[r]=f,{i:g.TUNES(T[i],E[j]) for i,j in match(T,E,tol=tol)},[(c.get("chance"),bool(c.get("sure"))) for c in cams]
    use("111"); return part,look,k,o
def table(show):
    P=[("film",w) for w in ("kept","apple","mp")]+[("val",w) for w in ("kept","apple","mp")]+[("fresh+more","kept")]; J=[(p if p!="fresh+more" else ("fresh" if k in B.fresh() else "more"),w,k,list(RULES)) for p,w in P for k in B.clips(p)]
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,J))
    for p,w in P:
        Q={k:o for a,l,k,o in R if l==w and (a==p or a in p.split("+"))}; song=(lambda k:k) if p=="film" else guifir.song; print("%s, %s studies: %d clips"%(p,w,len(Q)))
        for r in RULES:
            up=sum(o[r][1].get(i,False) and not v for o in Q.values() for i,v in o["before"][1].items()); dn=sum(v and not o[r][1].get(i,True) for o in Q.values() for i,v in o["before"][1].items()); e=[np.mean([o[r][0]-o["before"][0] for k,o in Q.items() if song(k)==s]) for s in sorted(set(map(song,Q)))]
            print("   %-26s %.3f"%(r,np.mean([o[r][0] for o in Q.values()])),"" if r=="before" else "| notes better %d, worse %d | per song %+.3f (95%% %+.3f..%+.3f)"%(up,dn,np.mean(e),*g.spread(e)))
        for k,o in Q.items():
            if p=="film" or show and len({round(v[0],3) for r,v in o.items() if r[:3]!="no "})>1: print("     %-24s"%k,"  ".join("%s %.3f"%(r,v[0]) for r,v in o.items()),"| now",o["now"][2],"before",o["before"][2])
def fret_at(law,x): n=np.arange(-14,40); X=count.law(law,n); k=np.isfinite(X); o=np.argsort(X[k]); return np.interp(x,X[k][o],n[k][o])
def known():
    """[(reel, {part: ([places on its strip], [their frets])})]"""
    T=fit_trust.readers(); return [(r,{int(k.rsplit("_",1)[1]):tuple(np.array(v,float) for v in zip(*w[1])) for k,w in T.items() if k.rsplit("_",1)[0]==r}) for r in sorted({k.rsplit("_",1)[0] for k in T})]
def reel(a):
    r,T=a; cv2.setNumThreads(1); o={}
    for m in ("before","now"):
        use(RULES[m]); n,seen,_=pickle.load(open(DATA/f"seen3/{r}.pkl","rb")); done,_,cams,_=tab.join([(x[0],x[1]) for x in pickle.load(open(DATA/f"heard7/{r}.pkl","rb"))[0]],n,seen); N=[]
        for c,(x,f) in T.items():
            q=next((q for q in cams if q["camera"]==c and not q.get("no_neck")),None); e=None if q is None else fret_at(q["law"],x)-f; N.append((None if e is None else bool(abs(np.median(e))<.7 and np.abs(e-np.median(e)).max()<.9),bool(q and q["sure"])))
        o[m]=N,[(x["midi"],x.get("string"),x.get("fret")) for ns in done for x in ns]
    use("111"); return o
def reels():
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(reel,known()))
    for m in ("before","now"): N=[x for o in R for x in o[m][0]]; print("%-20s %d necks: right %d, wrong %d, silent %d | sure %d, right on %d of them"%(m,len(N),sum(x[0] is True for x in N),sum(x[0] is False for x in N),sum(x[0] is None for x in N),sum(x[1] for x in N),sum(x[1] and x[0] is True for x in N)))
    d=[sum(u!=v for u,v in zip(o["now"][1],o["before"][1])) for o in R]; print("notes that move: %d of %d, on %d of %d reels"%(sum(d),sum(len(o["now"][1]) for o in R),sum(x>0 for x in d),len(d)))
if __name__=="__main__": dict(score=lambda:table("clips" in sys.argv),reels=reels)[sys.argv[1]]()
