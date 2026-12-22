"""Which string was it, given the right notes? The hand's logic alone, the string-from-sound model (Guitab, non-commercial) and both.
True strings exist for the gt clips only.   python exp_string.py"""
import os; os.environ["OMP_NUM_THREADS"]="2"
import sys,warnings; warnings.simplefilter("ignore"); import numpy as np
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from evaluate import clip,group,DEV,TEST; from video_tabs import finger; from video_tabs.notes import *
M=str(Path.home()/"datasets/models/guitab/guitab_%s.onnx"); FPS=22050/256
def tabs(y,sr,which="e25"):
    import librosa,onnxruntime as o
    y=librosa.resample(y,orig_sr=sr,target_sr=22050); c=np.abs(librosa.cqt(y,sr=22050,hop_length=256,fmin=librosa.note_to_hz("E1"),n_bins=288,bins_per_octave=36)); x=((librosa.amplitude_to_db(c,ref=c.max()+1e-9,top_db=80.)+80)/80).T.astype("float32")
    s=o.SessionOptions(); s.intra_op_num_threads=2; s=o.InferenceSession(M%which,s,providers=["CPUExecutionProvider"]); T=len(x); x=np.pad(x,((0,max(0,432-T)),(0,0))); P=np.zeros((len(x),6,21),"float32"); W=np.full((len(x),1,1),1e-6,"float32"); w=(np.hanning(434)[1:-1]+1e-3).astype("float32")[:,None,None]
    for a in sorted({*range(0,len(x)-431,216),len(x)-432}):
        t,_=s.run(None,{"x":x[None,a:a+432]}); t=np.exp(t[0]-t[0].max(-1,keepdims=True)); P[a:a+432]+=w*t/t.sum(-1,keepdims=True); W[a:a+432]+=w
    return (P/W)[:T,::-1]                                                 # strings counted from the high e, like ours
def heard(P,n):
    """cost per string and fret from what the note sounded like"""
    a=int(n["t"]*FPS)+1; b=max(a+3,min(int(n["off"]*FPS),a+26)); q=P[a:b].mean(0) if a<len(P) else np.full((6,21),1/21); C=np.zeros((6,23)); 
    v={s:q[s,n["midi"]-OPEN[s]+1] if 0<=n["midi"]-OPEN[s]<20 else 0 for s in range(6)}; z=sum(v.values())+.03
    for s in range(6): C[s]=-np.log(v[s]/z+.02)
    return C
def f(k):
    y,sr,r,sp=clip(k); f=DATA/f"judge/guitab_{k}.npy"
    if not f.exists(): np.save(f,tabs(y,sr).astype("float16"))
    P=np.load(f).astype("float32"); ns=[dict(t=n["t"],off=n["off"],midi=n["midi"]) for n in r]; H=[heard(P,n) for n in ns]; o={}
    ok=lambda S:float(np.mean([s==n["string"] for s,n in zip(S,r)])); multi=np.mean([sum(0<=n["midi"]-OPEN[s]<=22 for s in range(6))>1 for n in r])
    o["hand"]=ok([n["string"] for n in finger.assign(ns)]); o["sound"]=ok([min((s for s in range(6) if 0<=n["midi"]-OPEN[s]<=22),key=lambda s:h[s,0]) for n,h in zip(ns,H)])
    T=[n["t"] for n in ns]
    for w in (.15,.3,.6,1.2):
        def see(t):
            i=int(np.argmin(np.abs(np.array(T)-t))); return w*H[i]
        o[f"both {w}"]=ok([n["string"] for n in finger.assign(ns,see)])
    return k,o
if __name__=="__main__":
    K=[k for k in DEV+TEST]
    with ProcessPoolExecutor(4) as ex: R=dict(ex.map(f,K))
    G={}
    for k,v in R.items(): G.setdefault(group(k)+("" if k[:2]!="gt" else " dev" if k in DEV else " test"),[]).append(v)
    M_=list(next(iter(R.values()))); print("%-13s"%"","  ".join("%9s"%m for m in M_))
    for g,v in G.items(): print("%-13s"%g,"  ".join("%9.3f"%np.mean([x[m] for x in v]) for m in M_))
