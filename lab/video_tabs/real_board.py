"""Real lessons for the board net, made and used on this Mac only: frames of reels whose neck is numbered for certain, each with the board's exact place.
Many frames together say what one alone cannot: the tracker follows the neck, sharp.py lays the frames on each other, number.py (or two readers) counts.
python real_board.py make [KEY...]   -> data/realboard/<key>.pkl        python real_board.py look OUT.jpg   one frame of each with the grid drawn on it"""
import os,sys,json,pickle,warnings; os.environ.setdefault("OMP_NUM_THREADS","1"); warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import follow,watch,sharp,count,frets,number,boardnet as bn; from video_tabs.notes import DATA
N=DATA/"necks"; O=DATA/"realboard"; O.mkdir(exist_ok=True)
def law_of(key,F,T):
    """the numbering known to be right, or None: read by people, else what number.py is sure of"""
    from exp_count import off
    f=F.get(key); t=T.get(key,{}).get("frets")
    if not f or isinstance(f,str): return None
    if t: ok=[q for q in f if (lambda a,b:abs(a)<.7 and b<.9)(*off(q["law"],key,t)) and q["ladder"]>=number.NECK]; return max(ok,key=lambda q:q["ladder"]) if ok else None
    q=sorted(f,key=number.total); return q[0] if q[0]["ladder"]>=number.NECK and number.chances([number.total(x) for x in q])[0]>=number.SURE else None
def to_frame(d,i,A2,A,X,Y):
    """points of the sharp picture (1600 x 160) in the raw frame i"""
    p=A@A2@np.stack([X,Y,np.ones_like(X)]); X,Y=p[0]/p[2],p[1]/p[2]; C,W,n=d["cut"],d["W"],d["cut"]["L"]; x=X*(n-1)/(sharp.L-1); y=Y*(W-1)/(sharp.H-1); j=np.clip(x,0,n-1).astype(int)
    for top,bot in reversed(C["bent"]): y=top[j]+(y/W-.2)/.6*(bot[j]-top[j])
    q=np.diag([C["fx"],C["fx"],1])@C["M"][i]@C["A"]@np.stack([x,y,np.ones_like(x)]); return np.stack([q[0]/q[2],q[1]/q[2]],1)
def rows(pic,law,run,lean):
    """top and bottom of the board on the sharp picture as lines over the 1000-wide strip, from how far its own wires reach"""
    g=cv2.cvtColor(cv2.resize(pic,(1000,160)),cv2.COLOR_BGR2GRAY).astype("float32"); Y=np.arange(160,dtype="float32"); n=np.arange(run[0],run[1]+1); x=count.law(law,n); ok=np.isfinite(x)&(x>8)&(x<992); n,x=n[ok],x[ok]; R=[]
    for v in x:
        q=np.clip(lean[0]*v+lean[1],-1.25,1.25)*96/160; X=(v+q*(Y-80)).astype("float32"); at=lambda o:cv2.remap(g,(X+o)[:,None],Y[:,None],cv2.INTER_LINEAR)[:,0]; R.append(np.abs(2*at(0)-at(-3)-at(3)))
    R=cv2.GaussianBlur(np.array(R),(9,1),0); R=np.minimum(R/(np.percentile(R,85,axis=1,keepdims=True)+3),1.); best=(-9,)
    for a0 in range(8,70,4):                                             # two straight lines between which the wires are, and outside of which they are not
        for a1 in range(8,70,4):
            for b0 in range(88,154,4):
                for b1 in range(88,154,4):
                    if abs((b1-a1)/(b0-a0)-1)>.45: continue
                    s=(x-x.min())/max(1,np.ptp(x)); t,b=a0+(a1-a0)*s,b0+(b1-b0)*s; m=(Y[None]>=t[:,None])&(Y[None]<=b[:,None]); z=(R*m).sum()/m.sum()-(R*~m).sum()/(~m).sum()+.0012*(b-t).mean()
                    if z>best[0]: best=(z,(t[0],t[-1]),(b[0],b[-1]),x.min(),x.max())
    _,t,b,u,v=best; f=lambda p:((p[1]-p[0])/(v-u),p[0]-(p[1]-p[0])/(v-u)*u); return f(t),f(b),float(best[0])
def one(a):
    key,q=a; follow.threads(1)
    try:
        k,c=key.rsplit("_",1); F=watch.frames(DATA/f"reels/{k}.mp4"); y0,y1,x0,x1=watch.picture_box(F); F=F[:,y0:y1,x0:x1]; idx,d=pickle.load(open(DATA/f"seen/{k}.pkl","rb"))[1][int(c)]; F=F[idx]; maps={}; T,V,at,r=sharp.stack(F,d,48,maps); P=sharp.picture(T,V,d["strip"],maps); A2=maps.pop("like",np.eye(3))
        s=cv2.resize(P,(1000,96),interpolation=cv2.INTER_AREA); lean=count.bars(s)[2]; law,run=q["law"],q["run"]; (ta,tb),(ba,bb),z=rows(P,law,run,lean); n=np.arange(max(0,run[0]),min(24,run[1])+.01,.5); H=[]; keep=[]; E=[]; bar=max(.3,np.median(r)-.15)
        for i,rr in zip(at,r):
            if r.max()>0 and rr<bar: continue
            X,Y,B=[],[],[]
            for v in (0.,.25,.5,.75,1.):
                x=count.law(law,n); y=(ta*x+tb)+((ba-ta)*x+bb-tb)*v; xx=x+np.clip(lean[0]*x+lean[1],-1.25,1.25)*(y*96/160-48); ok=np.isfinite(x)&(x>-20)&(x<1020); mm=bn.place(n[ok]); X+=list(xx[ok]*1.6); Y+=list(y[ok]); B+=list(np.stack([mm,(v-.5)*bn.width(mm)],1))
            p=to_frame(d,int(i),A2,maps[int(i)],np.array(X),np.array(Y)); h,_=cv2.findHomography(np.float32(B),np.float32(p),cv2.RANSAC,4.)
            if h is None: continue
            e=cv2.perspectiveTransform(np.float32(B)[None],h)[0]-p; size=np.hypot(*F.shape[1:3])
            E.append(float(np.median(np.hypot(*e.T)))); neck=np.hypot(*(p[0]-p[len(n)-1]))
            if E[-1]<max(1.5,.006*neck): H.append(h/np.linalg.norm(h)); keep.append(int(i))
        up=[(lambda q:q[1,1]-q[0,1])(cv2.perspectiveTransform(np.float32([[[230,-24],[230,24]]]),np.float32(h))[0]) for h in H]      # the player's low E string is the one nearer to their head
        if up and np.median(up)<0: H=[h@np.diag([1.,-1.,1.]) for h in H]
        seesbody=count.ends(tuple(law),(run[0],run[1]))[1]; nf=None
        if seesbody: nf={25:24,26:24,23:22}.get(run[1],run[1]) if run[1]>=19 else None
        J=[cv2.imencode(".jpg",F[i],[1,93])[1] for i in keep]; j={int(i):t for t,i in enumerate(at)}; pickle.dump(dict(key=key,jpg=J,H=np.array(H),run=run,nf=nf,open=[np.packbits(cv2.resize(V[j[i]].astype("uint8"),(400,40),interpolation=cv2.INTER_AREA)>0) for i in keep],low=float(abs(np.median(up))) if up else 0.,law=law,edges=((ta,tb),(ba,bb)),lean=lean,edge=z,shape=F.shape[1:3]),open(O/f"{key}.pkl","wb"))
        return f"{key} {len(H)} of {len(at)} frames, wires {run}, frets {nf}, edges {z:.2f}, off a flat board by {np.median(E) if E else -1:.1f} px, laid on each other {np.median(r):.2f}"
    except Exception as e: return f"{key} failed {type(e).__name__} {e}"
if __name__=="__main__":
    if sys.argv[1]=="make":
        F=pickle.load(open(DATA/"judge/number_f.pkl","rb")); T=json.loads((N/"truth.json").read_text()); K=sys.argv[2:] or sorted(F); Q=[(k,law_of(k,F,T)) for k in K]; print("no certain numbering:",[k for k,q in Q if q is None])
        with ProcessPoolExecutor(3) as ex:
            for s in ex.map(one,[(k,dict(law=q["law"],run=q["run"])) for k,q in Q if q]): print(s,flush=True)
    else:
        o=[]
        for f in sorted(O.glob("*.pkl")):
            z=pickle.load(open(f,"rb"))
            if not len(z["H"]): continue
            i=len(z["H"])//2; im=bn.drawn(cv2.imdecode(z["jpg"][i],1),bn.Board(z["H"][i]),top=z["nf"] or 24); k=300/max(im.shape[:2]); im=cv2.resize(im,None,fx=k,fy=k,interpolation=cv2.INTER_AREA); im=cv2.copyMakeBorder(im,0,300-im.shape[0],0,300-im.shape[1],cv2.BORDER_CONSTANT); cv2.putText(im,f.stem,(3,296),0,.35,(0,255,255),1,cv2.LINE_AA); o.append(im)
        o+=[np.zeros_like(o[0])]*(-len(o)%6); cv2.imwrite(sys.argv[2],np.vstack([np.hstack(o[i:i+6]) for i in range(0,len(o),6)]),[1,88])
