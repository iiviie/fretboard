"""Fret labels for GuiFiR-Vid's training clips, which come without the board's corners: our own eye says where a neck lies, the wires say exactly, the board's ends say where counting starts, and the tab must agree:
a finger has to stand where the tab wants one.   python guifir_auto.py check (val, against the corners)   |   python guifir_auto.py make -> data/guifir_auto.pkl"""
import sys,os,pickle,time,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","1"); import cv2,numpy as np
from guifir import *; from video_tabs import boardnet as bn,watch; from video_tabs.notes import DATA
S0=bn.SCALE; COL=np.arange(-130.,520.,1.); ACR=np.linspace(.1,.9,24)                       # the straightened neck: a column per mm from 130 mm left of the nut on
def flat(g,H):
    Y=(ACR-.5)[:,None]*np.maximum(43+13*COL/485,20)[None]; p=H@np.stack([np.tile(COL,24),Y.ravel(),np.ones(24*len(COL))]); p=p[:2]/p[2]; return cv2.remap(g,p[0].reshape(24,-1).astype("float32"),p[1].reshape(24,-1).astype("float32"),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype("float32")
def lines(Z):
    """how much each column looks like a wire: a thin line right across the board (median of the frames, so hands go)"""
    z=np.median(np.stack(Z),0); d=np.abs(z-cv2.blur(z,(9,1))); d=np.minimum(d,30); e=np.sort(d,0)[4:].mean(0); return (e-cv2.blur(e[None],(61,1))[0])/(e.std()+1e-6)
def warp(e,a,b,c,n):
    """evidence at wire n when the ruler is off by a, b, c mm at the nut, the middle and the end of the board"""
    X=S0*(1-2.**(-n/12)); u=X/440.; d=a*(1-u)*(1-2*u)+4*b*u*(1-u)+c*u*(2*u-1); x=X+d; return x,np.interp(x,COL,e,left=0,right=0)
def fit(e):
    """best small bend of the ruler, whatever the number the ladder starts with (off by at most half a cell)"""
    n=np.arange(1,19.); best=(-9,0,0,0); near=lambda x:np.max([np.interp(x+k,COL,e) for k in(-1,0,1)],0)
    for step,R in ((4.,[(0,0,0)]),(1.5,None),(.7,None)):
        c0=best[1:] if R is None else (0,0,0); w=step*(4 if R is not None else 2.5); G=np.arange(-w,w+.1,step)
        for a in c0[0]+G:
            for b in c0[1]+G:
                for c in c0[2]+G:
                    x,_=warp(e,a,b,c,n); h,_=warp(e,a,b,c,n[:-1]+.5); s=float(np.minimum(near(x),3).mean()-np.minimum(near(h),3).mean())
                    if s>best[0]: best=(s,a,b,c)
    return best
def shifted(H,k):
    """the same board with every number k higher"""
    n=np.repeat(np.arange(1,18.),2); v=np.tile([0.,1.],17); p=bn.Board(H).at(n,v); X=bn.place(n+k); return cv2.findHomography(np.stack([X,(v-.5)*bn.width(X)],1),p,0)[0]
def bent(H,b):
    n=np.repeat(np.arange(0,20.),2); v=np.tile([0.,1.],20); x,_=warp(np.zeros(len(COL)),*b,n); p=H@np.stack([x,(v-.5)*(43+13*x/485),np.ones_like(x)]); X=bn.place(n); return cv2.findHomography(np.stack([X,(v-.5)*bn.width(X)],1),(p[:2]/p[2]).T,0)[0]
def ends(e,b):
    """{(shift, last fret): score}: inside the board every wire is there, outside there are none"""
    n=np.arange(-5,27.); x,_=warp(e,*b,n); w=np.clip([np.interp(x[i]+np.array([-1,0,1]),COL,e).max() if -128<x[i]<518 else np.nan for i in range(len(n))],0,2.5); O={}
    for k in range(-4,5):
        for last in (18,19,20,21,22):
            i=n+k; know=~np.isnan(w); inn=(i>=0)&(i<=last-1)&know; out=(((i<0)&(i>=-3))|((i>last)&(i<=last+3)))&know           # the nut is a line too
            O[k,last]=float(w[inn].mean()-(w[out].mean() if out.any() else w[inn].mean()*.5))
    return O
def hands(F):
    """fingertips per picture, by Apple's hand finder"""
    o=[]
    for h in watch.hands(np.stack(F)): o.append([np.array([v[:2] for j,v in q["pts"].items() if j.endswith("Tip") and v[2]>.3]).reshape(-1,2) for q in h["hands"]])
    return o
def tabfit(H,Q,T,k,capo=False):
    """how far, in frets, the nearest fingertip is from the places the tab names, when the board counts k higher; capo: the tab counts from the capo"""
    b=bn.Board(H); d=[]
    for q,tips in zip(Q,T):
        P=[(f+q["capo"]*capo,s) for s,f in enumerate(q["tab"]) if f not in(0,20) and (capo or f!=q["capo"])]
        if not P or not tips: continue
        z=np.concatenate([b.fret(t) for t in tips if len(t)] or [np.zeros((0,2))]); z=z[(np.abs(z[:,1]-.5)<1.1)&(z[:,0]>-2)&(z[:,0]<20)]
        if len(z): d+=[min(3.,float(np.min(np.abs(z[:,0]+k-(f-.35))+.5*np.abs(z[:,1]-(.93-.172*s))))) for f,s in P]
    return (float(np.mean(d)),len(d)) if d else (3.,0)
def label(k,Q,net,many=16,rel=(False,)):
    I=np.unique(np.linspace(0,len(Q)-1,min(many,len(Q))).astype(int)); P=frames(k,[Q[i] for i in I]); 
    P=[(q,cv2.resize(f,(1280,int(round(1280*f.shape[0]/f.shape[1])))) if f.shape[1]!=1280 else f) for q,f in P]; B=[bn.look(net,f,bar=.3) for _,f in P[::2]]; ok=[b for b in B if b is not None]
    if not ok: return dict(why="not found")
    C=np.array([b.at(np.array([2,14,2,14]),np.array([0,0,1,1])) for b in ok]).reshape(len(ok),-1); m=int(np.argmin([np.median(np.abs(C-c).max(1)) for c in C])); near=np.abs(C-C[m]).max(1)<25; H=ok[m].H; still=near.mean()
    G=[cv2.cvtColor(f,cv2.COLOR_BGR2GRAY) for _,f in P[::2]]; e=lines([flat(g,H) for g in G]); b=fit(e); H1=bent(H,b[1:]); e=lines([flat(g,H1) for g in G]); b2=fit(e); H1=bent(H1,b2[1:]); e=lines([flat(g,H1) for g in G]); E=ends(e,(0,0,0)); T=hands([f for _,f in P]); O=dict(size=P[0][1].shape[:2],wires=b2[0],still=float(still),H0=H1/np.linalg.norm(H1),n=[q["n"] for q,_ in P])
    for c in rel:
        tf={s:tabfit(H1,[q for q,_ in P],T,s,c) for s in range(-4,5)}; J=sorted(((E[s,l]-.45*tf[s][0]*min(1,tf[s][1]/5),s,l) for s,l in E),reverse=True); a=J[0]; r=next(j for j in J if j[1]!=a[1]); t=sorted(tf,key=lambda s:tf[s][0])
        O[c]=dict(shift=a[1],last=a[2],margin=a[0]-r[0],ends=E[a[1],a[2]],tab=tf[a[1]],best_tab=t[0],clear=tf[t[1]][0]-tf[t[0]][0])
    return O
def board_of(o,c): k=o[c]["shift"]; H=shifted(o["H0"],k) if k else o["H0"]; return bn.Board(H)
def good(r): return r["best_tab"]==r["shift"] and r["tab"][0]<.45 and r["tab"][1]>=8 and r["clear"]>.2
if __name__=="__main__":
    net=bn.load(str(DATA/"models/live/board.pt"))
    if sys.argv[1]=="check":
        L=labels("val"); U=rulers("val"); t=time.time()
        for k,Q in L.items():
            o=label(k,Q,net)
            if "H0" not in o: print("%-26s %s"%(k,o["why"])); continue
            r=o[False]; q=Q[len(Q)//2]; s=1280/q["size"][0]; n=np.arange(1,U[k][0]); p=place(q,43.,U[k][1],U[k][0])(n,.5)*s; z=board_of(o,False).fret(p); d=z[:,0]-n; print("%-26s %s off %+.2f worst %.2f across %.2f | shift %+d last %d (true %d) margin %.2f wires %.2f ends %.2f still %.2f tab %.2f of %d, tab alone says %+d, clear %.2f"%(k,"TAKE" if good(r) else "leave",np.median(d),np.abs(d).max(),np.median(z[:,1]),r["shift"],r["last"],U[k][0],r["margin"],o["wires"],r["ends"],o["still"],*r["tab"],r["best_tab"],r["clear"]),flush=True)
        print("%.0f s"%(time.time()-t))
    if sys.argv[1]=="make":
        f=DATA/"guifir_auto.pkl"; R=pickle.load(open(f,"rb")) if f.exists() else {}; L=labels("train"); t=time.time()
        for k,Q in L.items():
            if k in R: continue
            if time.time()-t>60*float(sys.argv[2]): break
            R[k]=label(k,Q,net,12,(False,True) if Q[0]["capo"] else (False,))
        pickle.dump(R,open(f,"wb")); print("left",sum(k not in R for k in L),"%.0f s"%(time.time()-t))
