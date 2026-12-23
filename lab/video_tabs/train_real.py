"""The board net goes on learning from real frames (real_board.py), on this Mac only, with drawings mixed in so that it forgets nothing.

python train_real.py train INIT.pt OUT FOLD [STEPS] [--minutes M]    FOLD 0 or 1: learns from the players of the other fold; "all": from everybody (for use, not for claims)
python train_real.py test WEIGHTS.pt FOLD [--frames N]               frames of the players of that fold
--minutes: stops in time and goes on with the same command (OUT_last.pt), so that others get their turn on the machine."""
import sys,json,time,pickle,argparse,threading,queue,warnings; warnings.simplefilter("ignore"); import cv2,numpy as np,torch
from pathlib import Path
import train_board as tb; from video_tabs import boardnet as bn,boardsynth as bs,count; from video_tabs.notes import DATA,private
O=DATA/"realboard"; S,Q=bs.SIZE,bs.STEP; LEAVE=set(private("leave"))                      # one counted from a single mark, one where no frame fits
def players():
    """{key: fold}: all reels of one player on the same side"""
    U={}
    for f in sorted(O.glob("*.pkl")):
        if f.stem in LEAVE: continue
        i=json.loads((DATA/f"reels/{f.stem.rsplit('_',1)[0]}.info.json").read_text()); u=i.get("uploader") or i.get("uploader_id") or f.stem; U.setdefault(u,[]).append(f.stem)
    side={}; n=[0,0]
    for u in sorted(U,key=lambda u:(-len(U[u]),u)): k=int(n[1]<n[0]); n[k]+=len(U[u]); side.update({q:k for q in U[u]})
    return side
def grid(H,z,ins):
    """labels (boardsynth.CHANNELS) of a real frame drawn with the map H, board mm -> pixels of the square"""
    n=S//Q; a=(np.arange(2*n)+.5)*Q/2-.5; x,y=np.meshgrid(a,a); G=np.linalg.inv(H); p=G@np.stack([x.ravel(),y.ravel(),np.ones(x.size)]); s=np.sign(G[2]@np.append(H@np.array([200.,0,1.])/(H@np.array([200.,0,1.]))[2],0)[:3]) or 1.; w=p[2]*s; ok=w>1e-9; X=np.where(ok,p[0]*s/np.where(ok,w,1),1e4).reshape(2*n,2*n); Y=np.where(ok,p[1]*s/np.where(ok,w,1),1e4).reshape(2*n,2*n)
    last=z["nf"] or z["known"]; W=bn.width(X); m=((X>=0)&(X<=bn.place(last+.35))&(np.abs(Y)<=W/2)); four=lambda q:q.reshape(n,2,n,2).mean((1,3)); m=four(m.astype("float32")); X,Y=four(X),four(Y); fr=np.clip(-12*np.log2(np.clip(1-X/bn.SCALE,.2,1.5)),-3,27); v=np.clip(Y/bn.width(X)+.5,-.5,1.5)
    (ta,tb_),(ba,bb)=z["edges"]; u=count.law(z["law"],fr); t=ta*u+tb_; b=ba*u+bb; vv=v if z.get("same",True) else 1-v; op=np.stack([np.unpackbits(z["o"])[:16000].reshape(40,400)]*1)[0].astype("float32"); uu=u+np.clip(z["lean"][0]*u+z["lean"][1],-1.25,1.25)*((t+vv*(b-t))*.6-48); seen=cv2.remap(op,np.nan_to_num(uu*.4,nan=-9).astype("float32"),np.nan_to_num((t+vv*(b-t))/4,nan=-9).astype("float32"),cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=1.)
    gy,gx=np.gradient(fr); sl=np.sqrt(gx*gx+gy*gy)+1e-4; near=np.clip(np.round(fr),1,last); wire=np.exp(-.5*(np.abs(fr-near)/sl/.6)**2)*m; nut=np.exp(-.5*(np.abs(fr)/sl/.8)**2)*(np.abs(v-.5)<.55); L=np.zeros((8,n,n),"float32"); L[0]=m*ins; L[1]=fr; L[2]=v; L[3]=wire*seen*ins; L[5]=nut*seen*ins; L[6]=seen
    if z["nf"] is None: L[7]=(fr>last+.2)&(fr<25.5)&(np.abs(v-.5)<.65)
    return L
class Real:
    def __init__(s,keys,seed=0):
        s.Z=[]; s.r=np.random.default_rng(seed)
        for k in keys:
            z=pickle.load(open(O/f"{k}.pkl","rb"))
            if len(z["H"]): h=z["H"][0]; q=cv2.perspectiveTransform(np.float32([[[230,-24],[230,24]]]),np.float32(h))[0]; s.Z.append(z)
    def sample(s):
        r=s.r; z=s.Z[r.integers(len(s.Z))]; i=int(r.integers(len(z["H"]))); im=cv2.imdecode(z["jpg"][i],1); h,w=im.shape[:2]; H=z["H"][i]; c=np.array([w/2,h/2]); k=S/max(h,w)
        P=bn.Board(H).at(np.arange(0,23),.5); ok=np.isfinite(P).all(1)&(P[:,0]>0)&(P[:,0]<w)&(P[:,1]>0)&(P[:,1]<h); a=r.normal(0,.12) if r.random()<.8 else r.uniform(-1.6,1.6)
        if r.random()<.5 and ok.sum()>4:                                 # as the second look sees it: the neck level and large
            p=P[ok]; c=p.mean(0); d=p[-1]-p[0]; k=min(S/(np.hypot(*d)+1e-6)*r.uniform(.6,1.3),3.5); t=np.arctan2(d[1],d[0]); t=(t+np.pi/2)%np.pi-np.pi/2
            if r.random()<.7: a=-t+r.normal(0,.05)
        else: k*=r.uniform(.7,1.35)
        co,si=k*np.cos(a),k*np.sin(a); e=r.normal(0,.09,2)*S; A=np.array([[co,-si,S/2+e[0]-co*c[0]+si*c[1]],[si,co,S/2+e[1]-si*c[0]-co*c[1]],[0,0,1.]])
        if k<.7: im=cv2.GaussianBlur(im,(0,0),.35/k)
        x=cv2.warpAffine(im,A[:2],(S,S),flags=cv2.INTER_LINEAR); ins=cv2.resize(cv2.warpAffine(np.ones((h,w),"float32"),A[:2],(S,S)),(S//Q,S//Q),interpolation=cv2.INTER_AREA); L=grid(A@H,dict(z,o=z["open"][i]),ins); return np.dstack([x[...,::-1],np.zeros((S,S),"uint8")]),L.astype("float16")
def test(net,keys,frames=6,show=True):
    T=[]
    for k in keys:
        z=pickle.load(open(O/f"{k}.pkl","rb"))
        if not len(z["H"]): continue
        E=[]; miss=0; I=np.unique(np.linspace(0,len(z["H"])-1,frames).astype(int)); n=np.arange(max(1,z["run"][0]),min(z["known"],z["run"][1])+1); f=0
        for i in I:
            im=cv2.imdecode(z["jpg"][i],1); h,w=im.shape[:2]; p=bn.Board(z["H"][i]).at(n,.5); ok=(p[:,0]>0)&(p[:,0]<w)&(p[:,1]>0)&(p[:,1]<h); b=bn.look(net,im)
            if b is None: miss+=1; continue
            q=b.fret(p[ok]); E.append(q[:,0]-n[ok]); f+=np.median(q[:,1])*0+(abs(np.median(q[:,1])-.5)<.3)
        off=np.array([np.median(e) for e in E]) if E else np.array([9.]); T.append((k,1-miss/len(I),float(np.median(off)),float(np.mean([np.abs(e).max()<.5 for e in E])) if E else 0.,float(np.mean(np.abs(off)<.5)),float(np.median(np.concatenate([np.abs(e) for e in E]))) if E else 9.))
        if show: print("%-16s found %.2f | frames say %+.2f | every fret within .5: %.2f, count right: %.2f | typical error %.2f"%T[-1],flush=True)
    a=np.array([t[1:] for t in T]); print("%d necks: found %.2f | numbered right by the frames together %d | every fret within .5 %.2f, count right %.2f of frames | typical error %.2f"%(len(T),a[:,0].mean(),(np.abs(a[:,1])<.5).sum(),a[:,2].mean(),a[:,3].mean(),np.median(a[:,4])),flush=True); return T
if __name__=="__main__":
    p=argparse.ArgumentParser(); p.add_argument("what"); p.add_argument("init"); p.add_argument("rest",nargs="*"); p.add_argument("--minutes",type=float,default=7); p.add_argument("--bs",type=int,default=10); p.add_argument("--lr",type=float,default=3e-4); p.add_argument("--frames",type=int,default=5); a=p.parse_args(); side=players(); D="mps" if torch.backends.mps.is_available() else "cpu"
    if a.what=="test": test(bn.load(a.init,D),[k for k,s in side.items() if a.rest[0] in ("all",str(s))],a.frames); sys.exit()
    out,fold=Path(a.rest[0]),a.rest[1]; steps=int(a.rest[2]) if len(a.rest)>2 else 2000; keys=[k for k,s in side.items() if fold=="all" or str(s)!=fold]; last=Path(f"{out}_last.pt"); t0=time.time(); torch.manual_seed(0); net=bn.load(a.init,D).eval()       # eval: the statistics of its normalisation layers stay as they are
    for q in net.parameters(): q.requires_grad_(True)
    body=[q for k,q in net.named_parameters() if k.startswith("body.")]; rest=[q for k,q in net.named_parameters() if not k.startswith("body.")]; opt=torch.optim.AdamW([dict(params=body,lr=a.lr*.4),dict(params=rest,lr=a.lr)],weight_decay=.01); sch=torch.optim.lr_scheduler.LambdaLR(opt,lambda i:float(min(1,(i+1)/100)*max(.03,.5*(1+np.cos(np.pi*min(1,i/steps)))))); start=0; ema={k:v.detach().clone() for k,v in net.state_dict().items()}
    if last.exists(): z=torch.load(last,map_location=D,weights_only=False); net.load_state_dict(z["net"]); ema={k:(v if "running" not in k else z["net"][k].clone()) for k,v in z["ema"].items()}; opt.load_state_dict(z["opt"]); sch.load_state_dict(z["sch"]); start=z["step"]
    R=[Real(keys,(start,i)) for i in range(2)]; q=queue.Queue(12); half=max(1,round(a.bs*.6))
    def feed(r):
        while True: b=[r.sample() for _ in range(half)]; q.put((torch.from_numpy(np.stack([x for x,_ in b])),torch.from_numpy(np.stack([l for _,l in b]))))
    for r in R: threading.Thread(target=feed,args=(r,),daemon=True).start()
    shelf=tb.Shelf(torch.utils.data.DataLoader(tb.Draw(None,8),batch_size=None,num_workers=1,prefetch_factor=2),192,12,D); M=[]; print(len(keys),"necks to learn from, step",start,flush=True)
    for i in range(start+1,steps+1):
        x,l=q.get(); x,l=x.to(D),l.to(D).float(); y,m,_=shelf.take(a.bs-half); n=len(x); x,l=tb.turned(torch.cat([x,y]),torch.cat([l,m.float()])); x=torch.cat([tb.dirty(x[:n],much=.4),tb.dirty(x[n:])]); o=net(x)
        with torch.no_grad(): l[:n,4]=o[:n,5].float().sigmoid()          # nobody wrote down where the inlays of the real necks are: no opinion
        z,each=tb.loss(o,l); opt.zero_grad(set_to_none=True); z.backward(); g=float(torch.nn.utils.clip_grad_norm_(net.parameters(),10.)); opt.step(); sch.step(); M.append([float(z.detach()),float(each["fret"]),float(each["mask"])]); assert np.isfinite(M[-1][0]),"no number any more"
        with torch.no_grad():
            k=min(.998,i/(i+20))
            for name,v in net.state_dict().items():
                if v.is_floating_point() and "running" not in name: ema[name].lerp_(v,1-k)
        if i%100==0 or i in (10,30): print(i,"loss %.3f fret %.3f mask %.3f | %.2f s/step"%(*np.mean(M[-100:],0),(time.time()-t0)/(i-start)),flush=True)
        if i==steps or time.time()-t0>a.minutes*60:
            tb.write(dict(net=net.state_dict(),ema=ema,opt=opt.state_dict(),sch=sch.state_dict(),step=i),last); net.load_state_dict(ema); bn.save(net,f"{out}_{'done' if i==steps else 'now'}.pt",step=i); print("saved step",i,flush=True); break
    import os; os._exit(0 if i==steps else 3)
