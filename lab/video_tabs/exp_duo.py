"""Models listening together: posteriors averaged. Settings picked on dev (mean over groups); the winner is then read once on the rest."""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,itertools
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear,bp,pan
import soundfile as sf
O,N="data/models/b1_12000.onnx","data/models/c1_5000.onnx"
G=[dict(on=a,soft=b,held=h,ring=g,again=.1) for a,b,h,g in itertools.product((.6,.7,.8),(.4,.6),(.7,.8),(0,.12))]
F=[dict(on=a,held=h,again=.07,fr=f,w=w,ring=g) for a,h,f,w,g in itertools.product((.45,.55,.65),(.7,.8),(.25,.35),(.35,.5),(0,.12))]
def get(k):
    if k.startswith("avivi"):
        y,sr=sf.read(DATA/"sep/megaguitar/avivi/guitar.wav",dtype="float32"); y=pan.apart(y)[k=="avivi_g2"]; r=load(DATA/f"ref/{k}.json")["notes"]; return y/(np.percentile(np.abs(y),99.8)+1e-9),sr,r,(r[0]["t"]-.1,r[-1]["off"])
    return clip(k)
def f(k):
    y,sr,r,sp=get(k); a,b=ear.posteriors(y,sr,O),ear.posteriors(y,sr,N); q=bp.posteriors(np.clip(y*.8,-1,1),sr); c={z:(a[z]+b[z])/2 for z in a}; o={}
    for n,p in dict(old=a,new=b,both=c).items():
        o[n]=[score(r,ear.decode(p,**s),span=sp)["note"]["f"] for s in G]; o[n+"+bp"]=[score(r,ear.decode({**p,"bp":q},**s),span=sp)["note"]["f"] for s in F]
    return k,o
if __name__=="__main__":
    T=["zeher_yt","zeher_ig","avivi_g1","avivi_g2"]; g_=lambda k:group(k)
    with ProcessPoolExecutor(5) as ex: R=dict(ex.map(f,DEV+T))
    for n in R[DEV[0]]:
        H={}
        for k in DEV: H.setdefault(g_(k),[]).append(R[k][n])
        M=np.mean([np.mean(v,0) for v in H.values()],0); b=int(M.argmax()); S=(F if "bp" in n else G)[b]
        print("%-8s dev %.3f"%(n,M[b]),{g:round(float(np.mean(v,0)[b]),3) for g,v in H.items()},"| not tuned on:",{k:round(R[k][n][b],3) for k in T},"mean %.3f"%np.mean([R[k][n][b] for k in T]),S)
