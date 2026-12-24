"""The cut-off test: how few frets must be in the picture for a neck to be numbered? GuiFiR-Vid's labelled clips, cut down to a window of the neck.
RULES, set before the first run (2026-12-24):
- windows of 5, 7, 9 and 12 frets starting at the nut ("with nut") or at fret 2, 4, 7 or 10 ("without"), where the board has that many; the picture is cut to the upright box around the window, half a neck of margin across, none along it.
- up to nine labelled frames of a clip, spread evenly; a clip's answer is the middle of its frames' answers. Right: the middle difference to the labelled corners' frets, at the wires in the window, is under half a fret.
- ours: our own eye (boardnet), with weights that never saw the clip's channel (guifir_tab.eye_for), finds the neck in the cut picture by itself.
- the rival: spacing and inlay dots on the neck laid straight BY THE LABELLED CORNERS and averaged over the same frames: it is told where the neck is and how it is tilted, which it would not know. Every number its left end could have (0..22, steps of .05) and every length of
  the neck against its width (.88..1.12) is tried: wires where the law says and none between, dots as count.start scores them. The one weight between wires and dots is chosen on val, for the rival's best.
  (Changed after one val clip, before any score: the first rival was count.read, which needs six wires in a row and mostly said nothing on short windows; beating it would have shown nothing. After five val clips: a start so high that the board would end inside the window is ruled out.)
- both: the rival's score with our eye's vote added, one more weight chosen on val.
- by chance: always the numbering most common among the other clips' windows of that size.
- every clip weighs alike in a channel, every channel alike; intervals by drawing channels. Settings only on val; test is read once, and that reading is listed in the README.
python exp_cut.py run val|test [MINUTES] | python exp_cut.py score val|test"""
import sys,time,pickle,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np
from guifir import labels,rulers,frames,place,series,OUT; from video_tabs.notes import DATA; from video_tabs import boardnet as bn,count,frets
WIDE=(5,7,9,12); START=(0,2,4,7,10); PX=2.; F=DATA/"judge"
X=lambda n:650*(1-2**(-np.asarray(n,float)/12))
def cut(q,f,p,a,w):
    """(the picture cut to the window, its corner)"""
    n=np.linspace(a,a+w,9); P=np.concatenate([p(n,-.5),p(n,1.5)]); h,W=f.shape[:2]; E=np.concatenate([p([a,a],[0,1]),p([a+w,a+w],[0,1])]); x0,x1=np.clip([E[:,0].min(),E[:,0].max()],0,W); y0,y1=np.clip([P[:,1].min(),P[:,1].max()],0,h)
    if abs(E[2,0]-E[0,0])<abs(E[2,1]-E[0,1]): x0,x1=np.clip([P[:,0].min(),P[:,0].max()],0,W); y0,y1=np.clip([E[:,1].min(),E[:,1].max()],0,h)             # a neck that stands upright is cut across the other way
    x0,x1,y0,y1=map(int,(x0,np.ceil(x1),y0,np.ceil(y1))); return f[y0:y1,x0:x1],(x0,y0)
def straight(c,at,p,a,w,m=6):
    """the window laid straight: 1600 x 154, PX of the 1000-wide strip per mm, the window's left end at m; black where the cut picture shows nothing"""
    x=(np.arange(1600)/1.6-m)/PX+X(a); n=-12*np.log2(np.clip(1-x/650,1e-3,None)); v=(np.arange(154)/154-.2)/.6; N,V=np.meshgrid(n,v); q=p(N.ravel(),V.ravel()); g=(q-np.array(at)).astype("float32").reshape(154,1600,2); o=cv2.remap(c,g[...,0],g[...,1],cv2.INTER_LINEAR,borderValue=(0,0,0)); o[:,(n<a-.05)|(n>a+w+.05)]=0; return o
def rival(a_):
    """[(number of the left end, wires, dots)]: the best ways to number a straight window, without knowing its start; length: mm that are seen"""
    pic,length,m=a_; cv2.setNumThreads(1); s=cv2.resize(pic,(1000,96),interpolation=cv2.INTER_AREA); P=max((frets.profile(s,False,k) for k in (0,1)),key=lambda q:np.nansum(q)); bad=np.isnan(P); g=cv2.GaussianBlur(np.where(bad,0,P)[None].astype("float32"),(0,0),1.6)[0]; g=g/(np.sort(g)[-40:].mean()+1e-6); C=[]
    for u in np.arange(0,22.01,.05):
        for z in np.arange(.88,1.121,.02):
            if X(24)-X(u)<length/z-2: continue                                    # the neck fills the window: a start so high that a board of 24 frets would end inside it cannot be
            n=np.arange(np.ceil(u-1e-6),24); x=m+(X(n)-X(u))*z*PX; h=m+(X(n[:-1]+.5)-X(u))*z*PX; e=m+length*PX; x,h=x[(x<e-1)&(x>m+1)],h[(h<e-1)&(h>m+1)]
            if len(x)<2 or len(h)<2: continue
            see=~bad[x.astype(int)]
            if see.sum()<2: continue
            v=np.max([np.interp(x[see]+o,np.arange(1000),g) for o in (-1,0,1)],0); C.append((float(np.minimum(v,1).mean()-np.interp(h,np.arange(1000),g).mean()),float(u),float(z)))
    C.sort(reverse=True); keep=[]
    for w_,u,z in C:
        if all(abs(u-k[1])>.4 for k in keep): keep.append((w_,u,z))
        if len(keep)>=30: break
    o=[]; lean,ed=(0.,0.),((0.,96*.2),(0.,96*.8))
    for w_,u,z in keep:
        s_=lambda n:1-2**(-np.asarray(n,float)/12); x0=m-X(u)*z*PX; law=(x0,x0+(X(12)-X(0))*z*PX,0.); run=(int(np.ceil(u-1e-6)),int(np.floor(-12*np.log2(max(1e-3,1-(X(u)+length/z)/650))+1e-6)))
        try: L=count.cells(pic,law,(max(0,run[0]-1),run[1]+1),lean,ed); d={q:v for v,q,*_ in count.start(L)}.get(0,0.) if len(L)>=5 else cells_few(L)
        except Exception: d=0.
        o.append((u,w_,float(d)))
    return o
def cells_few(L):
    """count.start wants five cells; with fewer: single dots in the middle, pairs beside it, nothing else"""
    if not L: return 0.
    H=count.CH; t=0.
    for n,c,w,h in L: b=count.blobs(c,w,h).max(0); one=b[int(.42*H):int(.58*H)].max(); two=min(b[int(.24*H):int(.42*H)].max(),b[int(.58*H):int(.76*H)].max()); k=count.TYPE[n] if 0<n<40 else 0; f=lambda v:np.clip((v-.35)/.37,0,1); t+=2*f(one)-1 if k==1 else 1.7*(2*f(two)-1) if k==2 else .5-1.5*max(f(one),.8*f(two))
    return float(t/len(L)**.5)
def clip(k,Q,U,net,ex):
    J=np.unique(np.linspace(0,len(Q)-1,min(9,len(Q))).astype(int)); R=[]; J_=[]; fr=frames(k,[Q[j] for j in J]); pl=[place(q,43.,U[1],U[0]) for q,_ in fr]
    for w in WIDE:
        for a in START:
            if a+w>U[0]: continue
            e=[]; S=[]; n=np.arange(a,a+w+1); size=[]
            for (q,f),p in zip(fr,pl):
                c,at=cut(q,f,p,a,w)
                if min(c.shape[:2])<24: continue
                z=p(n,.5)-np.array(at); inn=(z[:,0]>=-2)&(z[:,0]<c.shape[1]+2)&(z[:,1]>=0)&(z[:,1]<c.shape[0])
                if inn.mean()<.7: continue
                size.append(max(c.shape[:2])); b=bn.look(net,c); S.append(straight(c,at,p,a,w))
                if b is None: e.append((None,0.,0.))
                else: g=b.fret(z[inn])[:,0]; e.append((float(np.median(g-n[inn])) if np.isfinite(g).any() else None,b.score,b.sure))
            if len(size)<3: continue
            P=np.stack(S).astype("float32"); P[P.max(-1)==0]=np.nan; J_.append((np.nan_to_num(np.nanmedian(P,0)).astype("uint8"),float(X(a+w)-X(a)),6)); R.append(dict(clip=k,w=w,a=a,eye=e,size=float(np.median(size))))
    for r,v in zip(R,ex.map(rival,J_)): r["read"]=v
    return R
def run(part,minutes):
    from guifir_tab import eye_for; f=F/f"cut_{part}.pkl"; O=pickle.load(open(f,"rb")) if f.exists() else {}; L=labels(part); U=rulers(part); N={}; t=time.time()
    from concurrent.futures import ProcessPoolExecutor
    ex=ProcessPoolExecutor(3)
    for k in L:
        if k in O or k in OUT: continue
        if time.time()-t>60*minutes: ex.shutdown(); print("left",len([k for k in L if k not in O and k not in OUT])); return
        z=time.time(); w=eye_for(k); N.setdefault(w,None); N[w]=N[w] or bn.load(w); O[k]=clip(k,L[k],U[k],N[w],ex); pickle.dump(O,open(f,"wb")); print(k,len(O[k]),"windows %.0f s"%(time.time()-z),flush=True)
    print("left 0")
def answers(r,dots,eye):
    """{method: right?}"""
    e=[x for x,_,_ in r["eye"] if x is not None]; o={}; o["our eye"]=float(len(e)>=len(r["eye"])/2 and abs(np.median(e))<.5); o["our eye, one frame"]=float(np.mean([x is not None and abs(x)<.5 for x,_,_ in r["eye"]])); C=r["read"]
    if not C: return dict(o,**{"spacing and dots":0.,"both":o["our eye"]})
    v=np.array([w+dots*d for _,w,d in C]); g=np.array([u for u,*_ in C])-r["a"]; o["spacing and dots"]=float(abs(g[v.argmax()])<.5); q=np.array([np.mean([min(1.,abs(x-y)) for x in e]) if e else 0. for y in g]); o["both"]=float(abs(g[(v-eye*q).argmax()])<.5); return o
def fair(R,m,sel,dots,eye):
    """per channel: the mean over its clips of the share of windows right"""
    by={}
    for r in R:
        if sel(r): by.setdefault(series(r["clip"]),{}).setdefault(r["clip"],[]).append(answers(r,dots,eye)[m])
    return np.array([np.mean([np.mean(v) for v in d.values()]) for d in by.values()])
def score(part):
    O=pickle.load(open(F/f"cut_{part}.pkl","rb")); R=[r for v in O.values() for r in v]; r_=np.random.default_rng(0); print(part,len(O),"clips,",len({series(k) for k in O}),"channels,",len(R),"windows"); f=F/"cut_weights.pkl"
    if part=="val":
        al=lambda r:True; dots=max((0,.02,.05,.1,.15,.2,.3,.5,.8),key=lambda d:fair(R,"spacing and dots",al,d,0.).mean()); eye=max((.05,.1,.2,.3,.5,.8,1.2,2.,4.),key=lambda e:fair(R,"both",al,dots,e).mean()); pickle.dump((dots,eye),open(f,"wb"))
    dots,eye=pickle.load(open(f,"rb")); print("weights (from val): dots",dots,"eye",eye); chance=[]
    for w in WIDE: print("  %d frets: by chance %.2f"%(w,1/len([a for a in range(0,20-w+1)])),end="")
    print("\n%-34s"%"frets in the picture","".join("%18d"%w for w in WIDE))
    for name,sel in (("with nut",lambda a:a==0),("without nut",lambda a:a>0)):
        for m in ("spacing and dots","our eye","our eye, one frame","both"):
            t=""
            for w in WIDE: c=fair(R,m,lambda r:r["w"]==w and sel(r["a"]),dots,eye); b=[r_.choice(c,len(c)).mean() for _ in range(2000)] if len(c) else [np.nan]; t+="   %.2f (%.2f-%.2f)"%(c.mean() if len(c) else np.nan,*np.percentile(b,[2.5,97.5]))
            print("%-12s %-21s"%(name,m),t)
if __name__=="__main__":
    if sys.argv[1]=="run": run(sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 60)
    else: score(sys.argv[2])
