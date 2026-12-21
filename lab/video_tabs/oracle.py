"""If a camera gave the hand's position with this much error, how many strings would come out right?"""
import numpy as np
from strings import *
def noisy(k,sd,rate=10,seed=0,cost=.5):
    r=[n for n in load(DATA/f"ref/{k}.json")["notes"]]; rng=np.random.default_rng(seed)
    t=np.array([n["t"] for n in r]); f=np.array([n["fret"] for n in r],float)
    def see(x):
        near=np.abs(t-x)<.6; fr=f[near&(f>0)]
        if not len(fr): return None
        c=np.median(fr)+rng.normal(0,sd)
        d=np.abs(np.arange(25)-c); v=cost*np.maximum(0,d-2); v[0]=0
        return np.tile(v,(6,1))
    return see
ks=["killshot","reflections","zeher_yt","zeher_ig"]+[f"gt{i:02d}" for i in range(1,13)]
base=[acc(k)[0] for k in ks]; print("no camera      clips %.2f  gt %.2f"%(np.mean(base[:4]),np.mean(base[4:])))
for sd in(0,1,2,3,4):
    a=[acc(k,noisy(k,sd))[0] for k in ks]; print(f"hand +-{sd} frets  clips {np.mean(a[:4]):.2f}  gt {np.mean(a[4:]):.2f}  ",[round(x,2) for x in a[:4]])
