"""Teach TabNet's string side with strings the camera saw, and judge it on reels, players and songs it never learned from.
python exp_teach.py folds VARIANT MIN      each fold taught on the others (resumable) -> data/teach/folds/<variant>_<fold>.pt and .json
python exp_teach.py final VARIANT [SEED...]        all reels but NEVER, for as many steps as the folds wanted -> data/teach/side_<variant>.pt
variants: head (string and pick heads), one (and the last attention layer), two (and the last two); x at the end: without old material"""
import os,sys,json,time,zlib,warnings; warnings.simplefilter("ignore"); import numpy as np,torch,torch.nn.functional as F
from video_tabs import tabnet as tn,teach; from video_tabs.notes import *
P=DATA/"teach"; D="mps" if torch.backends.mps.is_available() else "cpu"
NEVER=("DhA0mkDBdEH","DhDJyn4AGzc","Dci4tjYoEWh","DdzyJm_P3aq")                                # the zeher clips themselves, and two covers of reflections: judged on, never learned from
SAME=dict(Tanya="C4Dwy3bN96v Cumd4UTgC9I",Mark="DCHLOo9NyN6 DECxP0ENv7e",BLSS="DMsgvUpS2KO DMvJoZjyHH9",Shinunoga="DMsgvUpS2KO DTqidwZDqHC Da5murNyDqC",Walls="DMiF0_UTCdt DaG_2UuNTvB",Adviteeya="DRj_ZzCgR8Z DRpChZDgQQ-",Attention="DRj_ZzCgR8Z Daz5LhBv3PA DbUAiAlsmRZ",Harrison="DXHyEj0k0eV DaKEvuGzKj0",
    chavenn="DaP70yzTzTd Df2trDEg97J DgISqxxzC5I",Snowman="Df2trDEg97J De7_O7Evstt",Somang="DdzyJm_P3aq De7_O7Evstt DfQiibPB8Cw",Reflections="Dci4tjYoEWh DdzyJm_P3aq",Pasin="DbGPU03M_bV DbLbeEWMMD7",Freaked="DbGPU03M_bV DbVwwQqMCd9",Muskan="DbVwwQqMCd9 Df4j_75sBDC",Loser="Dbt4JSyJug4 Dc_q3g-znT8",Doi="DdeZL0PxFVg DeWzYB-hg4Q Df90izkRYUH",Chokehold="Df90izkRYUH DgtqRC5hiYq",Zeher="DhA0mkDBdEH DhDJyn4AGzc")
NF=6
def groups(K):
    """reels that share a player or a song stay together; then six folds of about equally many reels"""
    g={k:k for k in K}
    for _ in range(9):
        for v in SAME.values():
            v=[k for k in v.split() if k in g]
            for k in v: g[k]=min(g[x] for x in v)
    G={}; [G.setdefault(g[k],[]).append(k) for k in K]; fold=[[] for _ in range(NF)]
    for v in sorted(G.values(),key=lambda v:(-len(v),v[0])): min(fold,key=len).extend(v)
    return fold
def reels():
    """{reel: labelled notes}, its neck surely numbered; one guitar, or one made wide by a stereo effect: then both sides play the same notes"""
    o={}
    for k,v in json.loads((P/"labels.json").read_text()).items():
        p=[q["notes"] for q in v["parts"]]
        if len(p[0])>=10 and (len(p)==1 or 2*len(match(*p))/(len(p[0])+len(p[1]))>.75): o[k]=p[0]
    return o
def certain(n): return max(n["q"])>=.9 and n["seen"] and bool(n["reach"])                    # one string clearly likelier, the hand itself found, and at a place that holds the note
def choices(n): return sum(0<=n["midi"]-o<=tn.FRETS for o in OPEN)
def feats(k,depth=3):
    """cached activations; depth 5: after all attention layers, for sides that only learn the heads (made by `deep`)"""
    z=np.load(P/f"feats{'' if depth==3 else depth}/{k}.npz"); return [{q:z[f"{q}{i}"] for q in ("z","loc","at","T","shift")} for i in range(int(z["n"]))]
def told_notes(ns,v,W=689):
    """rows (window, frame, frames long, pitch, weight, q0..q5) of one version of a reel: shifted by whole frets, faster by as much"""
    s=int(v["shift"]); f=2**(s/12); R=[]
    for n in ns:
        q=np.array(n["q"]); m=n["midi"]+s; ok=np.array([0<=m-o<=tn.FRETS and 0<=n["midi"]-o<=tn.FRETS for o in OPEN]); w=max(0.,(max(n["q"])-.5)*2)*min(1.,n["conf"]/.7)*n["seen"]*bool(n["reach"])
        if w<=0 or choices(n)<2 or (q*ok).sum()<.8: continue
        t=n["t"]/f*tn.FPS; ln=max(1,int(min(n["off"],n["t"]+.35)/f*tn.FPS)-round(t)); q=q*ok/(q*ok).sum()
        for i,a in enumerate(v["at"]):
            if 5<=t-a<=W-12: R.append([i,t-a,ln,m,w,*q])
    return np.array(R,"float32").reshape(-1,11)
class Pool:
    """windows with their notes, on the device in half precision"""
    def __init__(s): s.z,s.loc,s.n,s.p=[],[],[],[]
    def add(s,z,loc,R,share):
        for i in range(len(z)):
            r=R[R[:,0]==i]
            if len(r): s.z.append(torch.from_numpy(z[i])); s.loc.append(torch.from_numpy(loc[i])); s.n.append(r[:,1:]); s.p.append(share)
    def batch(s,r,bs):
        p=np.array(s.p)/np.sum(s.p); I=r.choice(len(s.z),bs,p=p); N=np.concatenate([np.c_[np.full(len(s.n[i]),j),s.n[i]] for j,i in enumerate(I)]).astype("float32"); return torch.stack([s.z[i] for i in I]).to(D).float(),torch.stack([s.loc[i] for i in I]).to(D).float(),torch.from_numpy(N).to(D)
def deep():
    """the same windows after the last attention layer -> data/teach/feats5"""
    net=tn.load(str(DATA/"models/live/tab.pt"),D); (P/"feats5").mkdir(exist_ok=True)
    @torch.no_grad()
    def up(z): o=[]; r=net.rot(z.shape[1],D); [o.append(net.layers[4](net.layers[3](torch.from_numpy(z[b:b+8]).to(D).float(),r),r).half().cpu().numpy()) for b in range(0,len(z),8)]; return np.concatenate(o)
    for f in sorted((P/"feats").glob("*.npz")):
        g=P/"feats5"/f.name
        if not g.exists() and "part" not in f.name: z=np.load(f); np.savez(g.with_suffix(".part.npz"),**{k:up(z[k]) if k=="z" or (k[0]=="z" and k[1:].isdigit()) else z[k] for k in z.files}); g.with_suffix(".part.npz").rename(g)
def pools(K,L,old=True,depth=3):
    a,b=Pool(),Pool()
    for k in K:
        V=feats(k,depth)
        if not V: continue
        R=[told_notes(L[k],v) for v in V]; n=max(1,sum(r[r[:,0]>=0,5].sum() for r in R)/len(R))
        for v,r in zip(V,R): a.add(v["z"],v["loc"],r,min(1.,n/40)/len(v["z"]))                                     # every reel counts the same, those with few labels less
    if old:
        for f in sorted((P/f"feats{'' if depth==3 else depth}").glob("old_*.npz")):
            z=np.load(f); N=z["notes"]; has=np.array([[0<=m-o<=tn.FRETS for o in OPEN] for m in N[:,4]]); q=np.eye(6)[N[:,3].astype(int)]; ok=(has.sum(1)>=2)&((q*has).sum(1)>0); t=N[:,1]*tn.FPS; R=np.c_[N[:,0],t,np.maximum(1,(np.minimum(N[:,2],N[:,1]+.35)*tn.FPS).astype(int)-np.round(t)),N[:,4],np.ones(len(N)),q][ok].astype("float32"); b.add(z["z"],z["loc"],R,1.)
    return a,b
def ce(side,z,loc,N):
    S,Q=side(z,loc); o,can=teach.told(S,Q,(N[:,1],N[:,2]),N[:,3].long(),N[:,0].long()); w=N[:,4]; return -((N[:,5:]*o.clamp(min=1e-5).log()).sum(1)*w).sum()/w.sum(),S
@torch.no_grad()
def hears(side,v):
    """chances of one clip from its cached windows"""
    side.eval(); S,Q=[],[]
    for b in range(0,len(v["z"]),8): s,q=side(torch.from_numpy(v["z"][b:b+8]).to(D).float(),torch.from_numpy(v["loc"][b:b+8]).to(D).float()); S.append(s.softmax(-1).cpu().numpy()); Q.append(q.sigmoid().cpu().numpy())
    return teach.stitch(np.concatenate(S),np.concatenate(Q),v["at"],int(v["T"]))
def names(p,ns): return np.asarray(tn.strings(p,[dict(t=n["t"],off=max(n["off"],n["t"]+.05),midi=n["midi"]) for n in ns])).reshape(-1,6)
def right(side,K,L):
    """{reel: (right, asked)} on certain labels where the pitch leaves a choice; and the mean loss there"""
    o={}; l=[]
    for k in K:
        c=CLEAN.get((k,side.depth)) or CLEAN.setdefault((k,side.depth),(feats(k,side.depth) or [None])[0]); ns=L[k]; j=[i for i,n in enumerate(ns) if certain(n) and choices(n)>=2]
        if c is None or len(j)<5: continue
        S=names(hears(side,c),ns)[j]; y=np.array([int(np.argmax(ns[i]["q"])) for i in j]); o[k]=(int((S.argmax(1)==y).sum()),len(j)); l.append(-np.log(S[np.arange(len(y)),y]+.02).mean())
    return o,float(np.mean(l))
CLEAN={}
def share(o): return float(np.mean([a/b for a,b in o.values()])),sum(a for a,_ in o.values())/max(1,sum(b for _,b in o.values()))
def learns(side,var):
    keep=dict(head=["hand","pick"],one=["layers.1","last","hand","pick"],two=[""])[var.rstrip("x")]
    for n,q in side.named_parameters(): q.requires_grad_(any(n.startswith(k) for k in keep))
    return [q for q in side.parameters() if q.requires_grad]
def teach_one(net,L,train,val,var,steps,every=50,seed=0):
    """(side, history of (step, loss on val, right on val)); the side returned is the one with the least loss on val, or the last if there is no val"""
    torch.manual_seed(seed); r=np.random.default_rng(seed); dp=5 if var.startswith("head") else 3; side=teach.Side(net,dp).to(D); first=teach.Side(net,dp).to(D).eval(); ps=learns(side,var); lr=dict(head=5e-4,one=2e-4,two=1e-4)[var.rstrip("x")]; opt=torch.optim.AdamW(ps,lr,weight_decay=.01,betas=(.9,.98)); a,b=pools(train,L,old=not var.endswith("x"),depth=dp); ema={k:v.detach().clone() for k,v in side.state_dict().items()}; H=[]; best=None
    def look(i):
        nonlocal best
        if not val: return
        now={k:v.clone() for k,v in side.state_dict().items()}; side.load_state_dict(ema); o,l=right(side,val,L); H.append((i,round(l,4),round(share(o)[0],4)))
        if best is None or l<best[0]-1e-4: best=(l,i,{k:v.clone() for k,v in ema.items()})
        side.load_state_dict(now)
    look(0)
    for i in range(1,steps+1):
        side.train(); [m.eval() for m in side.layers[:1]] if var.startswith("one") else None
        for g in opt.param_groups: g["lr"]=lr*min(1,i/30)
        z,loc,N=a.batch(r,12); l,_=ce(side,z,loc,N)
        if b.z:                                                                                    # what it knows from recordings with true strings, and its old opinion on every frame of them
            z,loc,N=b.batch(r,12); m,S=ce(side,z,loc,N); q=first(z,loc)[0].detach().softmax(-1); l=l+m+.5*(q*(q.clamp(min=1e-6).log()-S.log_softmax(-1))).sum(-1).mean()*6
        opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(ps,1.); opt.step()
        with torch.no_grad(): torch._foreach_lerp_(list(ema.values()),list(side.state_dict().values()),1-min(.98,i/(i+10)))
        if i%every==0: look(i)
        if best and i-best[1]>=200: break
    side.load_state_dict(best[2] if val else ema); return side.eval(),H,best[1] if val else steps
if __name__=="__main__":
    if sys.argv[1]=="deep": deep(); sys.exit(0)
    if "cpu" in sys.argv: D="cpu"
    L=reels(); K=[k for k in L if k not in NEVER and (P/f"feats/{k}.npz").exists() and feats(k)]; FO=groups(K); net=tn.load(str(DATA/"models/live/tab.pt"),D); (P/"folds").mkdir(exist_ok=True)
    if sys.argv[1]=="folds":
        var=sys.argv[2]; end=time.time()+60*(float(sys.argv[3]) if "cpu" in sys.argv else min(4.5,float(sys.argv[3]))); plain=teach.Side(net,5 if var.startswith("head") else 3).to(D)
        for i,te in sorted(enumerate(FO),key=lambda q:-q[0] if "back" in sys.argv else q[0]):
            f=P/f"folds/{var}_{i}.json"
            if f.exists(): continue
            if time.time()>end: print("time is up"); sys.exit(0)
            t=time.time(); va=FO[(i+1)%NF]; tr=[k for j,v in enumerate(FO) if j not in (i,(i+1)%NF) for k in v]; side,H,step=teach_one(net,L,tr,va,var,600); o,l=right(side,te,L); o0,l0=right(plain,te,L); teach.save(side,P/f"folds/{var}_{i}.pt",step=step,base=teach.print_of(net)); f.write_text(json.dumps(dict(step=step,history=H,after=o,before=o0,loss=(l0,l)))); print(var,i,"step",step,"loss %.3f -> %.3f"%(l0,l),"right, mean of reels %.3f -> %.3f, of notes %.3f -> %.3f"%(share(o0)[0],share(o)[0],share(o0)[1],share(o)[1]),"%.0f s"%(time.time()-t),H,flush=True)
    else:
        var=sys.argv[2]; st=[json.loads((P/f"folds/{var}_{i}.json").read_text())["step"] for i in range(NF)]; n=int(np.median(st)); print("steps wanted",st,"->",n)
        for z in [int(x) for x in sys.argv[3:] if x.isdigit()] or [0]: side,_,_=teach_one(net,L,K,[],var,max(n,1),seed=z); f=P/f"side_{var}{f'_s{z}' if z else ''}.pt"; teach.save(side,f,step=n,reels=K,seed=z,base=teach.print_of(net)); print("saved",f,len(K),"reels",flush=True)
