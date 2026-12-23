"""Train the string listener on real players through random amps (GuitarSet, Guitar-TECHS players 1 and 2), some of it separated.
python train_strings.py TAKES      -> models/strings-a1.npz; judged on player 3 (never used)"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,time,warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import resample_poly
from video_tabs import strings as st; from video_tabs.notes import *
def rows(y,n):
    S=st.spectrum(y/(np.abs(y).max()+1e-9)); q=[x for x in n if x[4]!=4 and x[0]<len(y)/st.SR-.2]; return np.stack([st.cut(S,x[0],x[1],x[3]) for x in q]).astype("float16"),np.array([(x[2],x[3]) for x in q],"int16")
def amped(seed):
    import real; w,n,p,m=real.take(20_000_000+seed); return (*rows(resample_poly(w,1,2).astype("float32"),n),0) if len(n)>4 else None
def parted(a):
    d,i=a; z=np.load(d/"labels.npz"); n=z["notes"][z["take"]==i]; k=z["kept"][i]; n=[x for x in n if -10<k[min(int(x[0]*2),len(k)-1)]<90]; return (*rows(np.load(d/"audio.npy",mmap_mode="r")[i].astype("float32")/32000,n),1) if len(n)>4 else None
if __name__=="__main__":
    t0=time.time(); N=int(sys.argv[1]); D=[p.parent for p in sorted((DATA/"synth/r").glob("*/labels.npz"))]
    with ProcessPoolExecutor(6) as ex: R=[r for r in list(ex.map(amped,range(N),chunksize=8))+list(ex.map(parted,[(d,i) for d in D for i in range(20)])) if r]
    print("%d takes, %d notes, %.0f s"%(len(R),sum(len(r[0]) for r in R),time.time()-t0),flush=True)
    import torch,torch.nn as nn; torch.set_num_threads(5); X=torch.tensor(np.concatenate([r[0] for r in R]).astype("float32")); Y=np.concatenate([r[1] for r in R]); W=torch.tensor(np.concatenate([np.full(len(r[0]),1+2.*r[2]) for r in R]).astype("float32"))
    mu,sd=X.mean(0),X.std(0)+.05; X=(X-mu)/sd; O=torch.eye(60)[torch.tensor(np.clip(Y[:,1]-36,0,59).astype(int))]; P=torch.tensor(np.stack([st.possible(m) for m in range(128)]))[torch.tensor(Y[:,1].astype(int))]; T=torch.tensor(Y[:,0].astype(int)); ok=P[torch.arange(len(T)),T]>0; X,O,P,T,W=(v[ok] for v in (X,O,P,T,W))
    net=nn.Sequential(nn.Linear(st.DIM+60,384),nn.ReLU(),nn.Dropout(.35),nn.Linear(384,128),nn.ReLU(),nn.Dropout(.3),nn.Linear(128,6)); E=14; B=512; opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=.05); s=torch.optim.lr_scheduler.OneCycleLR(opt,2e-3,E*(len(X)//B+1)); g=torch.Generator().manual_seed(0)
    for e in range(E):
        tot=0
        for q in torch.randperm(len(X),generator=g).split(B):
            x=X[q]+torch.randn(len(q),st.DIM)*.25; z=net(torch.cat([x,O[q]],1)).masked_fill(P[q]==0,-1e4); l=(nn.functional.cross_entropy(z,T[q],reduction="none",label_smoothing=0.)*W[q]).mean(); opt.zero_grad(); l.backward(); opt.step(); s.step() if s.last_epoch<s.total_steps-1 else None; tot+=float(l)*len(q)
        if e%4==3 or e==E-1: print(e,"loss %.3f"%(tot/len(X)),"%.0f s"%(time.time()-t0),flush=True)
    L=[m for m in net if isinstance(m,nn.Linear)]; np.savez(sys.argv[2] if len(sys.argv)>2 else "data/models/strings-a1.npz",mu=mu.numpy(),sd=sd.numpy(),**{f"w{i}":l.weight.detach().numpy().T for i,l in enumerate(L)},**{f"b{i}":l.bias.detach().numpy() for i,l in enumerate(L)})
