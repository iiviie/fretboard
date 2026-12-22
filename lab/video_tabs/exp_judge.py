"""Models side by side, each at its own best settings on dev, never on the named clips' test half.   judge.py MODEL..."""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,itertools
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear
S=[dict(on=a,soft=b,held=h,ring=g) for a,b,h,g in itertools.product((.5,.6,.7,.8),(.4,.6),(.6,.7,.8),(0,.12))]
def reps(r): return [x for x in r if any(z["midi"]==x["midi"] and z["t"]<x["t"]-.03 and z["off"]>x["t"]-.06 for z in r)]
def f(a):
    m,k=a
    if isinstance(k,int):
        z=np.load(DATA/"synth/val3/labels.npz"); y=np.load(DATA/"synth/val3/audio.npy",mmap_mode="r")[k]/32000.; sr=ear.SR; r=[dict(t=float(n[0]),off=float(n[1]),midi=int(n[3]),string=int(n[2])) for n in z["notes"][z["take"]==k] if n[4]!=4]; r.sort(key=lambda n:n["t"]); sp=None; g="held takes"
    else: y,sr,r,sp=clip(k); g=group(k)
    p=ear.posteriors(y,sr,m); o=[]
    for s in S:
        n=ear.decode(p,**s); w=score(r,n,span=sp)["note"]; A=reps(r); B=reps(n); near=lambda x,q:any(z["midi"]==x["midi"] and abs(z["t"]-x["t"])<=.08 for z in q)
        o.append((w["f"],len(A),sum(near(x,n) for x in A),sum(not near(x,r) for x in B if sp is None or sp[0]<=x["t"]<=sp[1])))
    return m,g,k,o
if __name__=="__main__":
    J=[(m,k) for m in sys.argv[1:] for k in DEV+list(range(0,40,2))]; R={}
    with ProcessPoolExecutor(5) as ex:
        for m,g,k,o in ex.map(f,J,chunksize=2): R.setdefault(m,{}).setdefault(g,[]).append(o)
    for m,G in R.items():
        F={g:np.array(v,float) for g,v in G.items()}; av=np.mean([F[g][:,:,0].mean(0) for g in F if g!="held takes"],0); b=int(av.argmax())
        print(m,S[b],"dev mean %.3f"%av[b]); print("   ",{g:round(float(v[:,b,0].mean()),3) for g,v in F.items()}); print("    repeats found / false:",{g:"%d of %d / %d"%(v[:,b,2].sum(),v[:,b,1].sum(),v[:,b,3].sum()) for g,v in F.items()})
