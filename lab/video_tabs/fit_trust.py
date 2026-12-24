"""How much to believe our own eye: when few of its frames speak, or they disagree, it should not overrule the dots. All necks with known numbers: the readers' (old and blind) on the studies in use, and the lesson clips (val).
python fit_trust.py table | python fit_trust.py"""
import os,sys,json,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np; from scipy.optimize import minimize; from concurrent.futures import ProcessPoolExecutor
from video_tabs import number,watch,count,frets; from video_tabs.notes import DATA
F=DATA/"judge/trust.pkl"; N=("marks","any","ladder","ends","cost","known","wood"); SG=np.array([1,1,1,1,-1,1,-1])
def offs(law,votes):
    """per frame that speaks: how many frets it is from this numbering (signed)"""
    n=np.arange(-14,40); X=count.law(law,n); g=np.isfinite(X); o=np.argsort(X[g]); return [float(np.median(q-np.interp(x,X[g][o],n[g][o]))) for _,_,x,q in votes or []]
def readers():
    A={}; O={}
    for f in sorted((DATA/"judge").glob("blind_*_readers.json")):
        for r in json.loads(f.read_text()):
            for s in r["sheets"]: A.setdefault(s["sheet"],[]).append(s)
    for k,q in A.items():
        v=[{a["letter"]:a["fret"] for a in s["anchors"]} for s in q]; both=[x for x in v[0] if x in v[1]] if len(v)==2 else []
        if len(both)>=2 and all(v[0][x]==v[1][x] for x in both) and all(s["confidence"] in("certain","likely") for s in q): w=json.loads((DATA/f"blind/{k}.json").read_text())["wires"]; O[k]=("blind",[(w[l],f) for l,f in {**v[1],**v[0]}.items() if l in w])
    for k,t in json.loads((DATA/"necks/truth.json").read_text()).items():
        if k in O or not t.get("frets") or not (DATA/f"necks/{k}.json").exists(): continue
        r,c=k.rsplit("_",1); a=pickle.load(open(DATA/f"seen/{r}.pkl","rb"))[1]; b=pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1]; i=[j for j,(x,d) in enumerate(b) if len(a)>int(c) and np.array_equal(np.asarray(x),np.asarray(a[int(c)][0])) and np.allclose(d["cut"]["A"],a[int(c)][1]["cut"]["A"])]          # the letters were put on this very strip
        if i: w=json.loads((DATA/f"necks/{k}.json").read_text())["wires"]; O[f"{r}_{i[0]}"]=("old",[(w[l],f) for l,f in t["frets"].items() if l in w])
    return O
def neck(a):
    k,(where,T)=a; cv2.setNumThreads(1); r,c=k.rsplit("_",1); h=pickle.load(open(DATA/f"heard7/{r}.pkl","rb"))[0]; idx,d=pickle.load(open(DATA/f"seen3/{r}.pkl","rb"))[1][int(c)]; at={int(f):i for i,f in enumerate(idx)}; ns=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS) for _,g in h for x in g if int(x["t"]*watch.FPS) in at]; R=[]
    for f in number.features(d,ns,d["sharp"],most=24): n=np.arange(-14,40); X=count.law(f["law"],n); g=np.isfinite(X); o=np.argsort(X[g]); e=np.array([np.interp(x,X[g][o],n[g][o])-t for x,t in T]); R.append(([float(f[q]) for q in N],offs(f["law"],d.get("eye")),abs(np.median(e))<.7 and np.abs(e-np.median(e)).max()<.9))
    return k,where,r,len(ns),R
def lesson(k):
    import guifir_tab as g; from guifir import labels,rulers,song; L=labels("val")[k]; U=rulers("val")[k]; h=pickle.load(open(g.D/f"{k}.hear.pkl","rb"))[0][1]; n,seen,_,box=pickle.load(open(g.D/f"{k}.look.pkl","rb")); idx,d=seen[0]; d["eye"]=pickle.load(open(g.D/f"{k}.votes_new.pkl","rb"))[0]; at={int(f):i for i,f in enumerate(idx)}; ns=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS) for x in h if int(x["t"]*watch.FPS) in at]; R=[]
    for f in number.features(d,ns,d["sharp"],most=24): e=g.off(L,U,idx,d,f["law"],box); R.append(([float(f[q]) for q in N],offs(f["law"],d["eye"]),e is not None and abs(e)<.5))
    return k,"lesson",song(k),len(ns),R
if __name__=="__main__" and sys.argv[1:]==["table"]:
    from guifir import labels; T=readers(); print(len(T),"reel necks,",sum(w=="blind" for w,_ in T.values()),"of them blind",flush=True)
    with ProcessPoolExecutor(2) as ex: O=list(ex.map(neck,T.items()))+list(ex.map(lesson,labels("val")))
    pickle.dump(O,open(F,"wb")); print(len(O),"tables; right one among the candidates on",sum(any(r[2] for r in o[4]) for o in O))
FORMS={                                                                          # (how a frame's distance counts, how much the eye is believed on this neck)
 "as it was: mean distance, cap 3":            (lambda o:np.minimum(np.abs(o),3).mean(),lambda O,m:1.),
 "cap 1":                                      (lambda o:np.minimum(np.abs(o),1).mean()*2,lambda O,m:1.),
 "fewer frames, less say":                     (lambda o:np.minimum(np.abs(o),3).mean(),lambda O,m:len(O)/(len(O)+4)*1.3),
 "frames that disagree, less say":             (lambda o:np.minimum(np.abs(o),3).mean(),lambda O,m:1/(1+(np.median(np.abs(O-np.median(O)))/.5)**2)),
 "even its best is off, less say":             (lambda o:np.minimum(np.abs(o),3).mean(),lambda O,m:1/(1+(m/.5)**2)),
 "few, disagreeing or off":                    (lambda o:np.minimum(np.abs(o),3).mean(),lambda O,m:len(O)/(len(O)+4)*1.3/(1+(m/.5)**2)),
 "cap 1, few or off":                          (lambda o:np.minimum(np.abs(o),1).mean()*2,lambda O,m:len(O)/(len(O)+4)*1.3/(1+(m/.5)**2)),
 "without the eye":                            (lambda o:0.,lambda O,m:0.)}
def rows(O,form):
    d,g=FORMS[form]; X=[]; Y=[]
    for k,w,_,_,R in O:
        if R[0][1]: E=np.array([d(np.array(o)) for _,o,_ in R]); m=min(np.minimum(np.abs(np.array(o)),3).mean() for _,o,_ in R); b=int(np.argmin(E)); E=E*g(np.array(R[b][1]),m)
        else: E=np.zeros(len(R))
        X.append(np.hstack([np.array([f for f,_,_ in R])*SG,-E[:,None]])); Y.append(np.array([y for *_,y in R]))
    return X,Y
def fit(X,Y,J,w0,l2=.15):
    def loss(w):
        e=l2*(((w-w0)/(w0+1))**2).sum(); g=2*l2*(w-w0)/(w0+1)**2
        for i in J:
            if not Y[i].any(): continue
            z=X[i]@w; a=np.exp(z-z.max()); a/=a.sum(); b=np.where(Y[i],a,0); s=b.sum(); e-=np.log(s+1e-300); g=g+X[i].T@(a-b/(s+1e-300))
        return e,g
    return minimize(loss,w0,jac=True,bounds=[(0,None)]*len(w0),method="L-BFGS-B").x
if __name__=="__main__" and not sys.argv[1:]:
    O=pickle.load(open(F,"rb")); O=[o for o in O if o[4]]; W=np.array([o[1] for o in O]); G=np.array([o[2] for o in O]); gs=sorted(set(G)); w0=np.array([number.W[n] for n in N]+[number.W["eye"]])*number.SCALE; print({w:int((W==w).sum()) for w in ("old","blind","lesson")})
    def tell(name,Z):
        s="%-44s"%name; ll=0
        for w in ("old","blind","lesson"): I=np.flatnonzero(W==w); r=[Z[i][0] for i in I]; p=[Z[i][1] for i in I]; s+=" | %s %d of %d, sure %d of %d"%(w,sum(r),len(I),sum(a for a,b in zip(r,p) if b>=.9),sum(b>=.9 for b in p))
        print(s," | surprise %.3f"%np.mean([z[2] for z in Z]))
    def judge(X,Y,w):
        o=[]
        for i in range(len(X)): z=X[i]@w(i); p=np.exp(z-z.max()); p/=p.sum(); j=int(p.argmax()); o.append((bool(Y[i][j]),float(p[j]),-np.log(max(p[Y[i]].sum(),1e-4)) if Y[i].any() else 5.))
        return o
    X,Y=rows(O,"as it was: mean distance, cap 3"); tell("in use now",judge(X,Y,lambda i:w0))
    for form in FORMS:
        X,Y=rows(O,form); Z=[]; 
        for seed in range(3):
            part={h:j%10 for j,h in enumerate(np.random.default_rng(seed).permutation(gs))}; H={r:fit(X,Y,[i for i in range(len(X)) if part[G[i]]!=r],w0) for r in range(10)}; Z.append(judge(X,Y,lambda i:H[part[G[i]]]))
        for s,z in enumerate(Z): tell(form+(" (again)" if s else ""),z)
        w=fit(X,Y,range(len(X)),w0); print("      weights",dict(zip([*N,"eye"],np.round(w/number.SCALE,2).tolist())))
