"""Same pitch struck again, or still ringing? Candidate signs measured against true notes (gt) and Astra's (named)."""
import sys; sys.path.insert(0,"."); import warnings; warnings.simplefilter("ignore")
import numpy as np,pickle
from concurrent.futures import ProcessPoolExecutor
from evaluate import *
from video_tabs import ear
import librosa
def f(k):
    y,sr,r,sp=clip(k); p={n:np.asarray(v,"float32") for n,v in ear.posteriors(y,sr,"models/ear-b1.onnx").items()}; n=ear.decode({q:v.copy() for q,v in p.items()})
    hop=int(sr/200); S=np.log1p(30*np.abs(librosa.stft(y,n_fft=1024,hop_length=hop))/np.percentile(np.abs(y),99)); fx=np.maximum(0,S[:,1:]-S[:,:-1]); fr=librosa.fft_frequencies(sr=sr,n_fft=1024); lo=fx[(fr>200)&(fr<1500)].mean(0); hi=fx[(fr>=1500)&(fr<7000)].mean(0); out=[]
    med=lambda z:np.median(z)+1e-6
    for x in n:
        if not sp[0]<=x["t"]<=sp[1]: continue
        prev=[z for z in n if z["midi"]==x["midi"] and -.02<x["t"]-z["off"]<.06 and z["t"]<x["t"]]
        if not prev: continue
        ok=any(q["midi"]==x["midi"] and abs(q["t"]-x["t"])<=.06 for q in r); t=int(x["t"]*ear.FPS); m=x["midi"]-ear.LOW; i=int(x["t"]*200); w=slice(max(0,i-8),i+9)
        other=any(z["midi"]!=x["midi"] and abs(z["t"]-x["t"])<.05 for z in n)
        N=p["note"][:,m]; out.append((group(k),ok,p["onset"][max(0,t-1):t+2,m].max(),N[max(0,t-5):t+1].min(),lo[w].max()/med(lo),hi[w].max()/med(hi),x["t"]-prev[-1]["t"],x["off"]-x["t"],other))
    return out
if __name__=="__main__":
    K=[f"gt0{i}_{v}" for i in range(1,7) for v in ("di","amp","mix")]+["killshot","reflections"]
    with ProcessPoolExecutor(4) as ex: R=[x for q in ex.map(f,K) for x in q]
    pickle.dump(R,open("data/repick.pkl","wb")); nm=("onset","note dip (low = gap)","flux low","flux high","since last","length","other note starts too")
    for g in sorted({x[0] for x in R})+["all"]:
        Q=[x for x in R if g in (x[0],"all")]; a=np.array([x[2:] for x in Q],float); ok=np.array([x[1] for x in Q]); print(g,"re-picks",len(Q),"true",ok.sum(),"false",(~ok).sum())
        if ok.sum()>3 and (~ok).sum()>3:
            for j,z in enumerate(nm): A,B=a[ok,j],a[~ok,j]; auc=(A[:,None]>B[None]).mean()+.5*(A[:,None]==B[None]).mean(); print("    %-24s auc %.2f  true %s false %s"%(z,auc,np.percentile(A,[10,50,90]).round(2),np.percentile(B,[10,50,90]).round(2)))
