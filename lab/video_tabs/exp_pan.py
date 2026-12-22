import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,soundfile as sf,librosa
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from video_tabs import ear,pan
from video_tabs.notes import *
def sc(a):
    x,sr,rk=a; n=ear.transcribe(x.astype("float32"),sr,"models/ear-b1.onnx"); o=[]
    for q in rk: r=load(DATA/f"ref/{q}.json")["notes"]; s=score(r,n,span=(r[0]["t"]-.1,r[-1]["off"]))["note"]; o.append("%.3f (p %.2f r %.2f)"%(s["f"],s["p"],s["r"]))
    return o
def rd(k): return sf.read(DATA/f"sep/megaguitar/{k}/guitar.wav",dtype="float32")
def mask(y,which,b):
    S=pan.spec(y); L,R=np.abs(S)
    if which=="mid": M=S[0]+S[1]; D=np.abs(S[0]-S[1]); G=np.clip(1-b*D/(np.abs(M)+1e-9),.05,1)
    elif which=="left": M=S[0]; G=np.clip(1-b*R/(L+1e-9),.05,1)
    else: M=S[1]; G=np.clip(1-b*L/(R+1e-9),.05,1)
    return librosa.istft(M*G,n_fft=pan.NFFT,hop_length=pan.HOP,length=len(y))
if __name__=="__main__":
    for g in sorted(Path("data/sep/megaguitar").glob("*/guitar.wav")):
        y,_=sf.read(g,dtype="float32"); print("%-12s wide %.2f smaller side %.2f"%(g.parent.name,*pan.wide(y)),"TWO" if pan.two(y) else "")
    y,sr=rd("avivi"); print("spill",pan.spill(pan.spec(y))); J=[]
    A,B=pan.apart(y); J+=[("avivi auto L",A,sr,("avivi_g1","avivi_g2")),("avivi auto R",B,sr,("avivi_g2","avivi_g1"))]
    A,B=pan.apart(y,.35); J+=[("avivi .35 L",A,sr,("avivi_g1","avivi_g2")),("avivi .35 R",B,sr,("avivi_g2","avivi_g1"))]
    for b in (.5,.9): J+=[(f"avivi mask{b} L",mask(y,"left",b),sr,("avivi_g1","avivi_g2")),(f"avivi mask{b} R",mask(y,"right",b),sr,("avivi_g2","avivi_g1"))]
    for k in ("reflections","killshot","zeher_ig"):
        y,sr=rd(k); J+=[(f"{k} centre mask {b}",mask(y,"mid",b),sr,(k,)) for b in (0,.3,.6,.95)]
    with ProcessPoolExecutor(4) as ex:
        for j,o in zip(J,ex.map(sc,[(j[1],j[2],j[3]) for j in J])): print("%-28s"%j[0],*o)
