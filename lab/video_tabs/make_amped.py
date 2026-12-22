"""Fast training takes: the same guitars as make_split.py, not split, with a trace of band left in.  python make_amped.py SET FIRST SHARDS [PER]"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,time,warnings; warnings.simplefilter("ignore"); import numpy as np
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from scipy.signal import resample_poly
from make_split import backings,backing,generated,L,SR; from video_tabs.notes import DATA
def one(seed,B):
    r=np.random.default_rng(seed+9*10**8); u=r.random()
    if u<.68:
        import real; g,n,p,m=real.take(seed); n=np.array(n,"float32").reshape(-1,7); m=(str(m["style"]),str(m["drive"]))
    else: g,n,p,m=generated(seed,u>.92)
    g=np.pad(g,(0,max(0,L-len(g))))[:L]; g=g/(np.sqrt((g**2).mean())+1e-9)
    if B and r.random()<.55: b=backing(r,B).mean(1); e=np.sqrt((b**2).mean()); g=g+b/(e+1e-6)*10**(-r.uniform(12,34)/20)*(e>1e-4)
    if r.random()<.3: d=int(r.uniform(.004,.03)*SR); g[d:]+=r.uniform(.15,.4)*g[:-d].copy()
    y=resample_poly(g,1,2); return (y/np.abs(y).max()*30000).astype("int16"),n,p,m
if __name__=="__main__":
    s,a,k=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); PER=int(sys.argv[4]) if len(sys.argv)>4 else 120; B=backings()
    with ProcessPoolExecutor(int(os.environ.get("JOBS",3))) as ex:
        for i in range(a,a+k):
            t=time.time(); R=list(ex.map(partial(one,B=B),[110_000_000+i*1000+j for j in range(PER)],chunksize=4)); d=DATA/f"synth/{s}/{i:03d}"; d.mkdir(parents=True,exist_ok=True); np.save(d/"audio.npy",np.stack([r[0] for r in R]))
            np.savez_compressed(d/"labels.npz",notes=np.concatenate([r[1] for r in R]),take=np.concatenate([np.full(len(r[1]),j) for j,r in enumerate(R)]),pitch=np.stack([r[2] for r in R]),meta=np.array([r[3] for r in R])); print(s,i,sum(len(r[1]) for r in R),"notes %.0f s"%(time.time()-t),flush=True)
