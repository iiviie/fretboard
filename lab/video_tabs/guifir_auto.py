"""Fret labels for GuiFiR-Vid's training clips, which come without the board's corners: our own eye says where a neck lies, the wires say exactly, the board's ends say where counting starts, and the tab must agree:
a finger has to stand where the tab wants one.   python guifir_auto.py check (val, against the corners)   |   python guifir_auto.py make -> data/guifir_auto.pkl"""
import sys,os,pickle,time,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","1"); import cv2,numpy as np
from guifir import *; from video_tabs import boardnet as bn,watch; from video_tabs.notes import DATA
S0=bn.SCALE; COL=np.arange(-130.,520.,1.); ACR=np.linspace(.1,.9,24)                       # the straightened neck: a column per mm from 130 mm left of the nut on
def flat(g,H):
    Y=(ACR-.5)[:,None]*np.maximum(43+13*COL/485,20)[None]; p=H@np.stack([np.tile(COL,24),Y.ravel(),np.ones(24*len(COL))]); p=p[:2]/p[2]; return cv2.remap(g,p[0].reshape(24,-1).astype("float32"),p[1].reshape(24,-1).astype("float32"),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype("float32")
def lines(Z,rows=slice(None)):
    """how much each column looks like a wire: a thin line right across the board, or these rows of it (median of the frames, so hands go)"""
    z=np.median(np.stack(Z),0)[rows]; d=np.abs(z-cv2.blur(z,(9,1))); d=np.minimum(d,30); e=np.sort(d,0)[len(d)//6:].mean(0); return (e-cv2.blur(e[None],(61,1))[0])/(e.std()+1e-6)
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
def astray(e):
    """how far, in frets, the lines really are from where the label puts them: 80th percentile over frets 1..18"""
    pk=[c for c in range(1,len(COL)-1) if e[c]>=e[c-1] and e[c]>e[c+1] and e[c]>.8]; x=-12*np.log2(np.clip(1-COL[pk]/S0,.2,1.5)); return float(np.percentile([np.min(np.abs(x-n)) if len(x) else 1. for n in range(1,19)],80))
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
def label(k,Q,net,many=12):
    """everything a clip says: its board as our own eye and the wires place it (H0, numbers still open), how well every (shift, last fret) fits the board's ends, how well every shift fits the tab, by clock and by way of counting"""
    c=cv2.VideoCapture(str(video(k))); r=float(c.get(5)); I=np.unique(np.linspace(0,len(Q)-1,min(many,len(Q))).astype(int)); Q=[Q[i] for i in I]; W={30.:(Q,frames(k,Q))}
    if abs(r-30)>.5 and max(q["n"] for q in Q)<c.get(7): own=[dict(q,shown=q["n"]/r) for q in Q]; W[round(r,2)]=(own,frames(k,own))
    wide=lambda P:[(q,cv2.resize(f,(1280,int(round(1280*f.shape[0]/f.shape[1])))) if f.shape[1]!=1280 else f) for q,f in P]; W={c:wide(P) for c,(_,P) in W.items()}; P=W[30.]; B=[bn.look(net,f,bar=.3) for _,f in P[::2]]; ok=[b for b in B if b is not None]
    if not ok: return dict(why="not found")
    C=np.array([b.at(np.array([2,14,2,14]),np.array([0,0,1,1])) for b in ok]).reshape(len(ok),-1); m=int(np.argmin([np.median(np.abs(C-c).max(1)) for c in C])); near=np.abs(C-C[m]).max(1)<25; H=ok[m].H
    G=[cv2.cvtColor(f,cv2.COLOR_BGR2GRAY) for _,f in P[::2]]; e=lines([flat(g,H) for g in G]); b=fit(e); H1=bent(H,b[1:]); e=lines([flat(g,H1) for g in G]); b2=fit(e); H1=bent(H1,b2[1:]); e=lines([flat(g,H1) for g in G]); E=ends(e,(0,0,0)); tab={}
    for c,P in W.items():
        T=hands([f for _,f in P])
        for rel in ((False,True) if Q[0]["capo"] else (False,)): tab[c,rel]={s:tabfit(H1,[q for q,_ in P],T,s,rel) for s in range(-4,5)}
    return dict(H0=H1/np.linalg.norm(H1),astray=astray(e),wires=b2[0],still=float(near.mean()),E=E,tab=tab,size=P[0][1].shape[:2],capo=Q[0]["capo"])
def own_(o,way): return o["tab"].get(way,o["tab"].get((30.,way[1]),next(iter(o["tab"].values()))))
def way_ok(t,s):
    """the clip's own few notes must not speak for another fret"""
    return t[s][1]<4 or t[s][0]<=min(v[0] for v in t.values())+.12
def decide(R):
    """{clip: dict(shift, last, clock, counts from the capo, ok)}: one song is one guitar, so its clips agree on the last fret, the clock and the way of counting; the tab must then name the frets where fingers stand, clearly better than one fret off"""
    S={}; O={}
    for k,o in R.items():
        if "H0" in o and o["wires"]>=1.8: S.setdefault(song(k),[]).append(k)
    for g,K in S.items():
        fit_={l:np.mean([max(R[k]["E"][s,l] for s in range(-4,5)) for k in K]) for l in (18,19,20,21,22)}; best=None
        for l in fit_:
            for way in {w for k in K for w in R[k]["tab"]}:
                own=lambda k:R[k]["tab"].get(way,R[k]["tab"].get((30.,way[1]),next(iter(R[k]["tab"].values()))))
                sh={k:max(range(-4,5),key=lambda s:R[k]["E"][s,l]-.6*min(1.5,own(k)[s][0])*min(1,own(k)[s][1]/8)) for k in K}
                c=lambda d:(lambda v:(sum(m*n for m,n in v)/max(1,sum(n for _,n in v)),sum(n for _,n in v)))([own(k).get(sh[k]+d,(3.,0)) for k in K]); z,n=c(0); side=min(c(-1)[0],c(1)[0]); q=(float(np.mean([R[k]["E"][sh[k],l] for k in K]))-1.5*z,l,way,z,n,side-z)
                if best is None or q[0]>best[0]: best=q
                if q is best: keep=sh
        _,l,way,z,n,clear=best; ok=z<.6 and n>=25 and clear>.12
        for k in K: E=R[k]["E"]; s=keep[k]; m=E[s,l]-max(E[t,l] for t in range(-4,5) if t!=s); O[k]=dict(shift=s,last=l,clock=way[0],capo=way[1],ok=bool(ok and m>.06 and R[k].get("astray",0.)<=.15 and way_ok(own_(R[k],way),s)),song=(round(float(z),2),n,round(float(clear),2),round(float(best[0]),2)),margin=float(m))
    return O
def board_of(o,d): H=shifted(o["H0"],d["shift"]) if d["shift"] else o["H0"]; return bn.Board(H)
if __name__=="__main__":
    net=bn.load(str(DATA/"models/live/board.pt"))
    if sys.argv[1]=="check":
        L=labels("val"); U=rulers("val"); t=time.time(); c=DATA/"judge/guifir_auto_val.pkl"; R=pickle.load(open(c,"rb")) if c.exists() and "-f" not in sys.argv else {k:label(k,Q,net) for k,Q in L.items()}; pickle.dump(R,open(c,"wb")); O=decide(R); good=bad=0
        for k,Q in L.items():
            if k not in O: print("%-26s %s"%(k,R[k].get("why","wires unclear"))); continue
            d=O[k]; q=Q[len(Q)//2]; s=1280/q["size"][0]; n=np.arange(1,U[k][0]); p=place(q,43.,U[k][1],U[k][0])(n,.5)*s; z=board_of(R[k],d).fret(p); e=z[:,0]-n; w=[board_of(R[k],d).fret(place(q,43.,U[k][1],U[k][0])(n,v)*s)[:,0]-n for v in(.1,.9)]; r=max(np.abs(x[:18]).max() for x in w)<.5; good+=d["ok"] and r; bad+=d["ok"] and not r
            print("%-26s %s %s off %+.2f worst %.2f | shift %+d last %d (true %d) margin %.2f clock %s capo %d | song: tab %.2f of %d, clear %.2f, ends %.2f"%(k,"TAKE " if d["ok"] else "leave","right" if r else "WRONG",np.median(e),np.abs(e).max(),d["shift"],d["last"],U[k][0],d["margin"],d["clock"],d["capo"],*d["song"]),flush=True)
        print("taken: right %d, wrong %d, of %d | %.0f s"%(good,bad,len(L),time.time()-t))
    if sys.argv[1]=="make":
        nets=[bn.load(w) for w in sys.argv[3:] if w.endswith(".pt")] or [net]      # second round: FIRST.pt SECOND.pt, the trainings that each left half of the channels out; a channel is labelled by the one that never saw it
        from guifir import FOLD,series; f=DATA/f"guifir_auto{2+(len(nets)>1)}.pkl"; R=pickle.load(open(f,"rb")) if f.exists() else {}; L=labels("train"); t=time.time(); other=set() if "all" in sys.argv else {song(k) for p in("val","test") for k in labels(p)}; L={k:Q for k,Q in L.items() if song(k) not in other}
        for k,Q in L.items():
            if k in R: continue
            if time.time()-t>60*float(sys.argv[2]): break
            R[k]=label(k,Q[1:] if len(Q)>6 else Q,nets[0 if len(nets)==1 or series(k) in FOLD["first"] else 1])                          # the first label of a song's first clip is the same placeholder everywhere
        pickle.dump(R,open(f,"wb")); O=decide(R); print("left",sum(k not in R for k in L),"| looked at",len(R),"no neck",sum("H0" not in o for o in R.values()),"taken",sum(d["ok"] for d in O.values()),"of",len({song(k) for k,d in O.items() if d["ok"]}),"songs | %.0f s"%(time.time()-t))
