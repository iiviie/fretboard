import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear
C=[(h,g) for h in (.7,.8) for g in (0,.08,.12,.16,.2,.25)]
def f(a):
    k,s=a; y,sr,r,sp=clip(k)
    if s!="mega":
        g=[p for p in Path("data/sep2").rglob("guitar.*") if p.parent.name==k][0]; y,sr=sf.read(g,dtype="float32"); y=y.mean(1); y=y/(np.percentile(np.abs(y),99.8)+1e-9)
        if s=="mean": z,_,_,_=clip(k); m=min(len(y),len(z)); y=(y[:m]+z[:m])/2
    p=ear.posteriors(y,sr,"models/ear-b1.onnx"); return [[score(r,ear.decode(p,held=h,ring=g),span=sp)["note"][q] for q in "prf"] for h,g in C]
if __name__=="__main__":
    G=[f"gt0{i}_{v}" for i in range(1,7) for v in ("di","amp","mix")]; N=["killshot","reflections","zeher_yt","zeher_ig"]
    J=[(k,"mega") for k in G+N]+[(k,s) for s in ("kim","mean") for k in N]
    with ProcessPoolExecutor(6) as ex: R=np.array(list(ex.map(f,J)))
    for i,c in enumerate(C): print("held %.1f ring %.2f"%c,"| true notes f %.3f (p %.2f r %.2f)"%(R[:18,i,2].mean(),R[:18,i,0].mean(),R[:18,i,1].mean()),"| clips megaguitar",R[18:22,i,2].round(3),"%.3f"%R[18:22,i,2].mean(),"| kimmega",R[22:26,i,2].round(3),"%.3f"%R[22:26,i,2].mean(),"| mean of both %.3f"%R[26:30,i,2].mean())
