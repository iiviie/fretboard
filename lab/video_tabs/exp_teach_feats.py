"""Activations of the frozen part of TabNet, cached so that the string side can learn in seconds -> data/teach/feats/<name>.npz
python exp_teach_feats.py MIN    resumable, stops by itself after MIN minutes
reels: once as they are and five times disturbed (loudness, tone, noise floor, shifted by -3..3 frets); test clips as they are; old material (r, s, h under data/synth): two windows a take, disturbed"""
import sys,time,json,zlib,warnings; warnings.simplefilter("ignore"); import numpy as np,torch,soundfile as sf
from evaluate import clip,DEV,HG,TEST; from video_tabs import tabnet as tn,teach; from video_tabs.notes import DATA
O=DATA/"teach/feats"; O.mkdir(parents=True,exist_ok=True); end=time.time()+60*float(sys.argv[1]); d="mps" if torch.backends.mps.is_available() else "cpu"; DEPTH=3; AGAIN=5; NEVER=("DhA0mkDBdEH","DhDJyn4AGzc")
net=tn.load(str(DATA/"models/live/tab.pt"),d); net.front.tone=3.; torch.manual_seed(0)
def feats(X,aug):
    o=[teach.below(net,torch.from_numpy(X[b:b+8]).to(d),DEPTH,aug) for b in range(0,len(X),8)]; return [torch.cat([q[i] for q in o]).half().cpu().numpy() for i in (0,1)]
def put(f,V): np.savez(f.with_suffix(".part.npz"),n=len(V),**{f"{k}{i}":v for i,q in enumerate(V) for k,v in q.items()}); f.with_suffix(".part.npz").rename(f)
def late(): return time.time()>end
for k in sorted(f.stem for f in (DATA/"seen").glob("*.pkl")):
    f=O/f"{k}.npz"
    if f.exists(): continue
    if late(): print("time is up"); sys.exit(0)
    y,sr=sf.read(DATA/f"rsep/{k}/guitar.flac",dtype="float32",always_2d=True)
    r=np.random.default_rng(zlib.crc32(k.encode())); y=y.mean(1); V=[]
    for v in range(1 if k in NEVER else 1+AGAIN):
        s=0 if v==0 else int(r.choice([-3,-2,-1,0,0,1,2,3])); X,at,T=teach.windows(y,sr,shift=s); z,l=feats(X,0. if v==0 else 1.); V.append(dict(z=z,loc=l,at=at,T=T,shift=s))
    put(f,V); print(k,z.shape,[q["shift"] for q in V],flush=True)
for k in [k for k in DEV+HG+TEST if not k.endswith("_di") and k!="avivi_both"]:
    f=O/f"{k}.npz"
    if f.exists(): continue
    if late(): print("time is up"); sys.exit(0)
    y,sr,*_=clip(k); X,at,T=teach.windows(y,sr); z,l=feats(X,0.); put(f,[dict(z=z,loc=l,at=at,T=T,shift=0)]); print(k,z.shape,flush=True)
for p in sorted((DATA/"synth").glob("[rsh]/*/labels.npz")):
    f=O/f"old_{p.parent.parent.name}{p.parent.name}.npz"
    if f.exists() or "test" in str(p): continue
    if late(): print("time is up"); sys.exit(0)
    z=np.load(p); A=np.load(p.parent/"audio.npy",mmap_mode="r"); r=np.random.default_rng(zlib.crc32(f.name.encode())); X,N=[],[]; n=int(round(8*tn.FPS))*tn.HOP
    for i in range(len(A)):
        k=z["kept"][i]; q=z["notes"][z["take"]==i]; q=q[(q[:,4]!=4)&(q[:,1]-q[:,0]>.02)]
        if np.median(np.where(k>90,0,k))<-14: continue
        y=np.asarray(A[i],"float32")/32000; l=tn.loud(y,n)
        for _ in range(2):
            a=int(r.integers(0,len(y)-n)); t=q[:,0]-a/tn.SR; on=(t>.1)&(t<7.5)&(k[np.minimum((q[:,0]*2).astype(int),len(k)-1)]>=-15); N+=[[len(X),t[j],q[j,1]-a/tn.SR,q[j,2],q[j,3]] for j in np.flatnonzero(on)]; X.append(y[a:a+n]/l)
    z,l=feats(np.stack(X),1.); np.savez(f.with_suffix(".part.npz"),z=z,loc=l,notes=np.array(N,"float32")); f.with_suffix(".part.npz").rename(f); print(f.name,z.shape,len(N),flush=True)
print("done")
