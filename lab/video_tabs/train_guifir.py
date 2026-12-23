"""The board net goes on learning: real acoustic and classical necks (guifir_pack.py) and drawings, on CUDA.   python train_guifir.py INIT.pt OUT STEPS PACK.pkl [--photos DIR] [--bs 32] [--lr 3e-4] [--real .5] [--leave WYBM]
--leave: channels (guifir.SERIES) not learned from; what is claimed for a channel comes from the weights that never saw it. GuiFiR's val clips are printed for the channels learned from and left out apart; its test clips are not here. The normalisation statistics stay as they are (they are what overflowed once)."""
import sys,time,pickle,argparse,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np,torch; from pathlib import Path
import train_board as tb; from video_tabs import boardnet as bn,boardsynth as bs
S,Q=bs.SIZE,bs.STEP
def grid(H,last,ins,cover):
    """labels (boardsynth.CHANNELS) for a real frame; H: board mm -> pixels of the square; cover: 0..1 where something may hide the board"""
    n=S//Q; a=(np.arange(2*n)+.5)*Q/2-.5; x,y=np.meshgrid(a,a); p=np.linalg.inv(H)@np.stack([x.ravel(),y.ravel(),np.ones(x.size)]); m0=H@np.array([200.,0,1.]); s=np.sign((np.linalg.inv(H)@(m0/m0[2]))[2]) or 1.; w=p[2]*s; ok=w>1e-9; X=np.where(ok,p[0]*s/np.where(ok,w,1),1e4).reshape(2*n,2*n); Y=np.where(ok,p[1]*s/np.where(ok,w,1),1e4).reshape(2*n,2*n)
    m=(X>=0)&(X<=bn.place(last+.2))&(np.abs(Y)<=bn.width(X)/2); four=lambda q:q.reshape(n,2,n,2).mean((1,3)); m=four(m.astype("float32")); X,Y=four(np.clip(X,-900,2000)),four(np.clip(Y,-900,900)); fr=np.clip(-12*np.log2(np.clip(1-X/bn.SCALE,.2,1.5)),-3,27); v=np.clip(Y/bn.width(X)+.5,-.5,1.5)
    gy,gx=np.gradient(fr); sl=np.sqrt(gx*gx+gy*gy)+1e-4; near=np.clip(np.round(fr),1,last); wire=np.exp(-.5*(np.abs(fr-near)/sl/.6)**2)*m; nut=np.exp(-.5*(np.abs(fr)/sl/.8)**2)*(np.abs(v-.5)<.55); L=np.zeros((8,n,n),"float32"); L[0]=m*ins; L[1]=fr; L[2]=v; L[3]=wire*ins; L[5]=nut*ins; L[6]=1-cover; L[7]=(fr>last-.3)&(fr<25.5)&(np.abs(v-.5)<.65)           # past the last fret we are sure of: no opinion
    return L
def skin(f):
    """where a hand may be: light and reddish boards look the same, so there the net is told nothing about wires (not that there are none)"""
    y=cv2.cvtColor(f,cv2.COLOR_BGR2YCrCb).astype(int); m=((y[...,1]>138)&(y[...,1]<180)&(y[...,2]>75)&(y[...,2]<130)).astype("uint8"); return cv2.GaussianBlur(cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((9,9),"uint8")).astype("float32"),(0,0),3)
class Real(torch.utils.data.IterableDataset):
    def __init__(s,P,seed,bs_):
        s.P=P; s.seed=seed; s.bs=bs_; C={}
        for i,p in enumerate(P): C.setdefault(p["series"],{}).setdefault(p["clip"].rsplit("_",1)[0],[]).append(i)
        s.C=[list(v.values()) for v in C.values()]; s.w=np.array([len(v)**.5 for v in s.C]); s.w/=s.w.sum()              # a channel (a guitar, a room, a camera) comes by the root of its songs, its songs equally often
    def one(s,r):
        g=s.C[r.choice(len(s.C),p=s.w)]; c=g[r.integers(len(g))]; z=s.P[c[r.integers(len(c))]]; im=cv2.imdecode(z["jpg"],1); h,w=im.shape[:2]; H=z["H"]; cov=skin(im)
        if r.random()<.5: im=im[:,::-1].copy(); H=np.array([[-1,0,w-1],[0,1,0],[0,0,1.]])@H; cov=cov[:,::-1].copy()                       # as if filmed in a mirror: the map H says it all
        P=bn.Board(H).at(np.arange(0,z["last"]+1),.5); mode=r.random(); c=P.mean(0); d=P[-1]-P[0]; full=np.hypot(*d); a=r.normal(0,.15) if r.random()<.8 else r.uniform(-1.6,1.6); k=S/max(h,w)*r.uniform(.8,1.5)
        if mode<.7:                                                             # often only a part of the neck, as in close-ups
            t=np.arctan2(d[1],d[0]); t=(t+np.pi/2)%np.pi-np.pi/2; i,j=sorted(r.integers(0,z["last"]+1,2)); i,j=(i,j) if j-i>=5 else (max(0,i-3),min(z["last"],i+5)); part=(0,z["last"]) if mode<.25 else (i,j); c=P[list(part)].mean(0); k=min(4.5,S/(np.hypot(*(P[part[1]]-P[part[0]]))+1e-6)*r.uniform(.65,1.25)); a=-t+r.normal(0,.08) if r.random()<.6 else a
        co,si=k*np.cos(a),k*np.sin(a); e=r.normal(0,.08,2)*S; A=np.array([[co,-si,S/2+e[0]-co*c[0]+si*c[1]],[si,co,S/2+e[1]-si*c[0]-co*c[1]],[0,0,1.]]); W=np.eye(3); W[2,:2]=r.normal(0,.00025,2); W=np.array([[1,0,S/2],[0,1,S/2],[0,0,1.]])@W@np.array([[1,0,-S/2],[0,1,-S/2],[0,0,1.]]); A=W@A
        if k<.7: im=cv2.GaussianBlur(im,(0,0),.35/k)
        x=cv2.warpPerspective(im,A,(S,S),flags=cv2.INTER_LINEAR); half=lambda q:cv2.resize(cv2.warpPerspective(q,A,(S,S)),(S//Q,S//Q),interpolation=cv2.INTER_AREA); L=grid(A@H,z["last"],half(np.ones((h,w),"float32")),half(cov)); return np.dstack([x[...,::-1],np.zeros((S,S),"uint8")]),L
    def __iter__(s):
        i=torch.utils.data.get_worker_info(); r=np.random.default_rng((s.seed,i.id if i else 0,int(time.time())))
        while True: b=[s.one(r) for _ in range(s.bs)]; yield torch.from_numpy(np.stack([x for x,_ in b])),torch.from_numpy(np.stack([l for _,l in b]).astype("float16"))
def judge(net,val):
    """GuiFiR val as guifir.py board scores it: found, counted right, every fret; clips by their frames together"""
    E={}; F=[]
    for z in val: b=bn.look(net,cv2.imdecode(z["jpg"],1)); e=None if b is None else b.fret(z["p"])[:,0]-z["n"]; F.append(e); E.setdefault(z["clip"],[]).append(np.nan if e is None else np.median(e))
    ok=[e is not None for e in F]; return dict(found=np.mean(ok),right=np.mean([e is not None and abs(np.median(e))<.5 for e in F]),every=np.mean([e is not None and np.abs(e).max()<.5 for e in F]),clips=sum(abs(np.nanmedian(v))<.5 for v in E.values() if np.isfinite(v).any()),of=len(E))
if __name__=="__main__":
    p=argparse.ArgumentParser(); p.add_argument("init"); p.add_argument("out"); p.add_argument("steps",type=int); p.add_argument("pack"); p.add_argument("--photos",default="/content/bg"); p.add_argument("--bs",type=int,default=32); p.add_argument("--lr",type=float,default=3e-4); p.add_argument("--real",type=float,default=.5); p.add_argument("--workers",type=int,default=5); p.add_argument("--every",type=int,default=500); p.add_argument("--leave",default=""); a=p.parse_args()
    D="cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"; torch.manual_seed(0); K=pickle.load(open(a.pack,"rb")); K["train"]=[z for z in K["train"] if z["series"] not in a.leave]; far=[z for z in K["val"] if z["series"] in a.leave or not any(t["series"]==z["series"] for t in K["train"])]; near=[z for z in K["val"] if not any(z is f for f in far)]; both=lambda:"unseen channels %s | seen %s"%tuple({k:round(float(v),3) for k,v in judge(net,q).items()} if q else "-" for q in (far,near)); print("photographs:",len(list(Path(a.photos).glob("*"))) if a.photos!="none" else "none wanted","| channels learned from:",sorted({z["series"] for z in K["train"]})); assert a.photos=="none" or any(Path(a.photos).glob("*")),"no photographs under "+a.photos
    cv2.setNumThreads(1)                                                        # the workers start before any picture work and before the graphics card is touched: begun later they hang
    n=round(a.bs*a.real); real=iter(torch.utils.data.DataLoader(Real(K["train"],int(time.time())%9973,n),batch_size=None,num_workers=a.workers,prefetch_factor=3)); draw=iter(torch.utils.data.DataLoader(tb.Draw(None if a.photos=="none" else a.photos,a.bs-n),batch_size=None,num_workers=a.workers,prefetch_factor=3)); next(real); next(draw)
    net=bn.load(a.init,D).eval(); [q.requires_grad_(True) for q in net.parameters()]; print(len(K["train"]),"real frames; before:",both(),flush=True)
    body=[q for k,q in net.named_parameters() if k.startswith("body.")]; rest=[q for k,q in net.named_parameters() if not k.startswith("body.")]; opt=torch.optim.AdamW([dict(params=body,lr=a.lr*.4),dict(params=rest,lr=a.lr)],weight_decay=.01); sch=torch.optim.lr_scheduler.LambdaLR(opt,lambda i:min(1,(i+1)/200)*max(.03,.5*(1+np.cos(np.pi*i/a.steps)))); start=0; last=Path(f"{a.out}_last.pt"); ema={k:v.detach().clone() for k,v in net.state_dict().items()}
    if last.exists(): z=torch.load(last,map_location=D,weights_only=False); net.load_state_dict(z["net"]); ema=z["ema"]; opt.load_state_dict(z["opt"]); sch.load_state_dict(z["sch"]); start=z["step"]
    M=[]; t0=time.time()
    for i in range(start+1,a.steps+1):
        x,l=next(real); y,m=next(draw)[:2]; x,l,y,m=x.to(D),l.to(D).float(),y.to(D),m.to(D).float(); x,l=tb.turned(torch.cat([x,y]),torch.cat([l,m])); x=torch.cat([tb.dirty(x[:n],much=.5),tb.dirty(x[n:])]); o=net(x)
        with torch.no_grad():                                                   # no opinion on the inlays of real necks (nobody wrote down where they are), nor on wires and nut where a hand may hide them
            l[:n,4]=o[:n,5].float().sigmoid(); c=l[:n,6]<.7; l[:n,3]=torch.where(c,o[:n,4].float().sigmoid(),l[:n,3]); l[:n,5]=torch.where(c,o[:n,6].float().sigmoid(),l[:n,5]); l[:n,6]=l[:n,6].clamp(min=.5)
        z,each=tb.loss(o,l); opt.zero_grad(set_to_none=True); z.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),10.); opt.step(); sch.step(); M.append([float(z.detach()),float(each["fret"]),float(each["mask"])]); assert np.isfinite(M[-1][0]),"no number any more"
        with torch.no_grad():
            k=min(.998,i/(i+20))
            for name,v in net.state_dict().items():
                if v.is_floating_point() and "running" not in name: ema[name].lerp_(v,1-k)
        if i%50==0: print(i,"loss %.3f fret %.3f mask %.3f | %.2f s/step"%(*np.mean(M[-50:],0),(time.time()-t0)/(i-start)),flush=True)
        if i%a.every==0 or i==a.steps:
            now={k:v.clone() for k,v in net.state_dict().items()}; tb.write(dict(net=now,ema=ema,opt=opt.state_dict(),sch=sch.state_dict(),step=i),last); net.load_state_dict(ema); bn.save(net,f"{a.out}_{i}.pt",step=i); print("STEP",i,"checked",both(),flush=True); net.load_state_dict(now)
    print("ALL DONE",flush=True)
