import sys, itertools, pickle, numpy as np, soundfile as sf
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from video_tabs import lead, articulate
from video_tabs.notes import *
LEADS=["killshot","reflections","zeher_yt","zeher_ig"]
def ref(k):
    r=load(DATA/f"ref/{k[:4] if k[:2]=='gt' else k}.json")["notes"]; return r,(r[0]["t"]-.1,r[-1]["off"])
def path(k):
    return DATA/(f"audio/{k}.wav" if k[:2]=="gt" else f"sep/megaguitar/{k}/guitar.wav")
def sal(k):
    c=DATA/f"cache/{k}.sal.npz"
    if not c.exists():
        c.parent.mkdir(exist_ok=True); y,sr=sf.read(path(k)); y=y.mean(1) if y.ndim>1 else y
        import librosa; y=librosa.resample(y.astype("float32"),orig_sr=sr,target_sr=lead.SR); y/=np.percentile(abs(y),99.5)
        S=lead.salience(y); np.savez(c,S=S.astype("float16"),f=lead.flux(y))
    z=np.load(c); return z["S"].astype("float32"),z["f"]
def run(k,follow={},change=5.0,art={}):
    S,f=sal(k); p,E=lead.follow(S,**follow); tn=lead.tuning(p); q=lead.quantise(p,change,tn)
    f=np.pad(f,(0,max(0,len(p)-len(f))))[:len(p)]; f=f/(np.percentile(f,99)+1e-9)
    tr=dict(p=np.where(p>0,p-tn,p),q=q,f=f,E=E)
    r,sp=ref(k); n=articulate.notes(tr,**art); return score(r,n,span=sp),n
def job(a):
    k,cfgs=a; return [run(k,*c)[0] for c in cfgs]
def compare(cfgs,ks=LEADS):
    with ProcessPoolExecutor(4) as ex: R=list(ex.map(job,[(k,[c for _,c in cfgs]) for k in ks]))
    for i,(name,_) in enumerate(cfgs):
        f=[R[j][i]["note"]["f"] for j in range(len(ks))]
        print(f"{name:42s} mean {np.mean(f):.3f} |"," ".join(f"{k}:{R[j][i]['note']['p']:.2f}/{R[j][i]['note']['r']:.2f}={R[j][i]['note']['f']:.2f}(8va {R[j][i]['octave']['f']:.2f})" for j,k in enumerate(ks)),flush=True)
if __name__=="__main__":
    C=[(f"voice {v} jump {j}",(dict(voice=v,jump=j),5.0,{})) for v in(.32,.45,.55) for j in(1.6,3.0)]
    C+=[(f"v.45 repick {r} strong {s}",(dict(voice=.45),5.0,dict(repick=r,strong=s))) for r in(.6,.8,1.0) for s in(.55,.9)]
    compare(C)
