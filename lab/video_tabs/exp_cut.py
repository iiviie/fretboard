"""The cut-off test: how few frets must be in the picture for a neck to be numbered? GuiFiR-Vid's labelled clips, cut down to a window of the neck.
RULES, set before the first run (2026-12-24):
- windows of 5, 7, 9 and 12 frets starting at the nut ("with nut") or at fret 2, 4, 7 or 10 ("without"), where the board has that many; the picture is cut to the upright box around the window, half a neck of margin across, none along it.
- up to nine labelled frames of a clip, spread evenly; a clip's answer is the middle of its frames' answers. Right: the middle difference to the labelled corners' frets, at the wires in the window, is under half a fret.
- ours: our own eye (boardnet), with weights that never saw the clip's channel (guifir_tab.eye_for), finds the neck in the cut picture by itself.
- the rival: wires, spacing and inlay dots, read by count.read from the neck laid straight BY THE LABELLED CORNERS and averaged over the same frames: it is told where the neck is, which it would not know. Its choice: number.total without hand, notes and eye. Two scales are tried on val, the better one is kept for test.
- both: the rival's candidates with our eye's vote (number.total without hand and notes).
- by chance: always the numbering most common among the other clips' windows of that size.
- every clip weighs alike in a channel, every channel alike; intervals by drawing channels. Settings only on val; test is read once, and that reading is listed in the README.
python exp_cut.py run val|test [MINUTES] | python exp_cut.py score val|test"""
import sys,time,pickle,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from guifir import labels,rulers,frames,place,series,OUT; from video_tabs.notes import DATA; from video_tabs import boardnet as bn,count,number
WIDE=(5,7,9,12); START=(0,2,4,7,10); SCALES=(1.3,2.2); F=DATA/"judge"
X=lambda n:650*(1-2**(-np.asarray(n,float)/12))
def cut(q,f,p,a,w):
    """(the picture cut to the window, its corner)"""
    n=np.linspace(a,a+w,9); P=np.concatenate([p(n,-.5),p(n,1.5)]); h,W=f.shape[:2]; E=np.concatenate([p([a,a],[0,1]),p([a+w,a+w],[0,1])]); x0,x1=np.clip([E[:,0].min(),E[:,0].max()],0,W); y0,y1=np.clip([P[:,1].min(),P[:,1].max()],0,h)
    if abs(E[2,0]-E[0,0])<abs(E[2,1]-E[0,1]): x0,x1=np.clip([P[:,0].min(),P[:,0].max()],0,W); y0,y1=np.clip([E[:,1].min(),E[:,1].max()],0,h)             # a neck that stands upright is cut across the other way
    x0,x1,y0,y1=map(int,(x0,np.ceil(x1),y0,np.ceil(y1))); return f[y0:y1,x0:x1],(x0,y0)
def straight(c,at,p,a,w,px):
    """the window laid straight: 1600 x 154, px of the 1000-wide strip per mm; black where the cut picture shows nothing"""
    L=(X(a+w)-X(a))*px; x=(np.arange(1600)/1.6-(1000-L)/2)/px+X(a); n=-12*np.log2(np.clip(1-x/650,1e-3,None)); v=(np.arange(154)/154-.2)/.6; N,V=np.meshgrid(n,v); q=p(N.ravel(),V.ravel()); m=(q-np.array(at)).astype("float32").reshape(154,1600,2); o=cv2.remap(c,m[...,0],m[...,1],cv2.INTER_LINEAR,borderValue=(0,0,0)); o[:,(n<a-.05)|(n>a+w+.05)]=0; return o,n
def clip(k,Q,U,net,t0=0):
    J=np.unique(np.linspace(0,len(Q)-1,min(9,len(Q))).astype(int)); R=[]; fr=frames(k,[Q[j] for j in J]); pl=[place(q,43.,U[1],U[0]) for q,_ in fr]
    for w in WIDE:
        for a in START:
            if a+w>U[0]: continue
            e=[]; S={s:[] for s in SCALES}; n=np.arange(a,a+w+1); tru=None; V=[]; size=[]
            for (q,f),p in zip(fr,pl):
                c,at=cut(q,f,p,a,w)
                if min(c.shape[:2])<24: continue
                z=p(n,.5)-np.array(at); inn=(z[:,0]>=-2)&(z[:,0]<c.shape[1]+2)&(z[:,1]>=0)&(z[:,1]<c.shape[0])
                if inn.mean()<.7: continue
                size.append(max(c.shape[:2])); b=bn.look(net,c)
                if b is None: e.append((None,0.,0.))
                else: g=b.fret(z[inn])[:,0]; e.append((float(np.median(g-n[inn])) if np.isfinite(g).any() else None,b.score,b.sure))
                for s in SCALES:
                    o,x=straight(c,at,p,a,w,s); S[s].append(o)
                    if b is not None: j=np.arange(1600)[::40]; g=(x[j]>a+.1)&(x[j]<a+w-.1); V.append((s,j[g]/1.6,b.fret(p(x[j][g],.5)-np.array(at))[:,0])) if g.sum()>4 else None
            if len(size)<3: continue
            D={}
            for s in SCALES:
                P=np.stack(S[s]).astype("float32"); P[P.max(-1)==0]=np.nan; pic=np.nan_to_num(np.nanmedian(P,0)).astype("uint8"); _,x=straight(np.zeros((9,9,3),"uint8"),(0,0),pl[0],a,w,s)
                C=[]; votes=[(0,0,xx,g) for ss,xx,g in V if ss==s]; sx=np.interp(np.arange(a+1,a+w),x[(x>a)&(x<a+w)],(np.arange(1600)/1.6)[(x>a)&(x<a+w)])
                try: R_=count.read(pic)
                except Exception: R_=[]
                for m,l,law,i in R_[:40]: N=np.arange(-14,40); Y=count.law(law,N); g=np.isfinite(Y); o=np.argsort(Y[g]); C.append((dict(marks=m,ladder=l,ends=i["ends"],any=i["any"],cost=0.,known=1.,wood=0.),number.eye_off(law,votes),float(np.median(np.interp(sx,Y[g][o],N[g][o])-np.arange(a+1,a+w)))))
                D[s]=C
            R.append(dict(clip=k,w=w,a=a,eye=e,read=D,size=float(np.median(size))))
    return R
def run(part,minutes):
    from guifir_tab import eye_for; f=F/f"cut_{part}.pkl"; O=pickle.load(open(f,"rb")) if f.exists() else {}; L=labels(part); U=rulers(part); N={}; t=time.time()
    for k in L:
        if k in O or k in OUT: continue
        if time.time()-t>60*minutes: print("left",len([k for k in L if k not in O and k not in OUT])); return
        z=time.time(); w=eye_for(k); N.setdefault(w,None); N[w]=N[w] or bn.load(w); O[k]=clip(k,L[k],U[k],N[w]); pickle.dump(O,open(f,"wb")); print(k,len(O[k]),"windows %.0f s"%(time.time()-z),flush=True)
    print("left 0")
def answers(r,scale):
    """{method: (right, how sure)}"""
    e=[x for x,_,_ in r["eye"] if x is not None]; o={}; o["our eye"]=len(e)>=len(r["eye"])/2 and abs(np.median(e))<.5; one=[x is not None and abs(x)<.5 for x,_,_ in r["eye"]]; o["our eye, one frame"]=float(np.mean(one)); C=r["read"][scale]
    if C: T=[number.total(dict(c,eye=0.)) for c,_,_ in C]; o["dots and spacing"]=abs(C[int(np.argmin(T))][2])<.5; T=[number.total(dict(c,eye=v)) for c,v,_ in C]; o["both"]=abs(C[int(np.argmin(T))][2])<.5
    else: o["dots and spacing"]=False; o["both"]=o["our eye"]
    return o
def score(part,scale):
    O=pickle.load(open(F/f"cut_{part}.pkl","rb")); R=[r for v in O.values() for r in v]; r_=np.random.default_rng(0); print(part,len(O),"clips,",len({series(k) for k in O}),"channels,",len(R),"windows, scale",scale)
    print("%-34s"%"frets in the picture","".join("%18d"%w for w in WIDE))
    for name,sel in (("with nut",lambda a:a==0),("without nut",lambda a:a>0)):
        for m in ("dots and spacing","our eye","our eye, one frame","both"):
            s=""
            for w in WIDE:
                by={}
                for r in R:
                    if r["w"]==w and sel(r["a"]): by.setdefault(series(r["clip"]),{}).setdefault(r["clip"],[]).append(float(answers(r,scale)[m]))
                c=np.array([np.mean([np.mean(v) for v in d.values()]) for d in by.values()]); b=[r_.choice(c,len(c)).mean() for _ in range(2000)] if len(c) else [np.nan]; s+="   %.2f (%.2f-%.2f)"%(c.mean() if len(c) else np.nan,*np.percentile(b,[2.5,97.5]))
            print("%-12s %-21s"%(name,m),s)
if __name__=="__main__":
    if sys.argv[1]=="run": run(sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 60)
    else: [score(sys.argv[2],float(s)) for s in (sys.argv[3:] or SCALES)]
