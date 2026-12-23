"""Are the labels real? A struck string makes its own overtones jump. Measured on the clean direct recording, never on what our listeners say.
python ghosts.py gt|eg   -> data/ref/<clip>.real.json : for each note, how many dB its partials rise at the attack"""
import sys,json,numpy as np,soundfile as sf
from pathlib import Path
from scipy.signal import resample_poly
from video_tabs.notes import DATA,load
def rises(y,sr,r,n=2048):
    y=resample_poly(y,22050,sr) if sr!=22050 else y; w=np.hanning(n); f=np.arange(n//2+1)*22050/n; o=[]
    def spec(t): a=int(t*22050); x=y[max(0,a):max(0,a)+n]; return np.abs(np.fft.rfft(np.pad(x,(0,n-len(x)))*w))+1e-6
    top=np.percentile(np.abs(y),99.5)
    for q in r:
        f0=440*2**((q["midi"]-69)/12); H=[h for h in range(1,9) if h*f0<9000]; best=-99; lvl=-99
        for d in (-.02,0,.02,.04):
            t=q["t"]+d; A,B=spec(t-.093-.005),spec(t+.005); a=np.array([A[max(0,int(h*f0/22050*n)-1):int(h*f0/22050*n)+3].max() for h in H]); b=np.array([B[max(0,int(h*f0/22050*n)-1):int(h*f0/22050*n)+3].max() for h in H]); k=np.argsort(-b)[:4]; v=float(np.median(20*np.log10(b[k]/a[k]))); 
            if v>best: best=v; lvl=float(20*np.log10(b.max()/(top*n/4)))
        o.append((best,lvl))
    return np.array(o)
if __name__=="__main__":
    K=[f"gt{i:02d}" for i in range(1,13)] if sys.argv[1]=="gt" else [f"eg{i:02d}0" for i in range(1,13)]; Z=[]
    for k in K:
        r=load(DATA/f"ref/{k}.json")["notes"]; p=DATA/f"audio/{k}_di.wav" if k[:2]=="gt" else Path.home()/f"datasets/egset12/{k[2:4]}.wav"; y,sr=sf.read(p,dtype="float32",always_2d=True); R=rises(y.mean(1),sr,r); rnd=[dict(q,t=q["t"]+.31,midi=q["midi"]) for q in r]; C=rises(y.mean(1),sr,[q for q in rnd if not any(abs(q["t"]-x["t"])<.12 for x in r)]); (DATA/f"ref/{k}.real.json").write_text(json.dumps([round(float(a),1) for a,b in R])); Z+=[(a,b,q["off"]-q["t"],k) for (a,b),q in zip(R,r)]; Z+=[(a,b,-1,"rnd") for a,b in C]
    v=np.array([z[:3] for z in Z],float); rn=v[:,2]<0; print(sys.argv[1],(~rn).sum(),"labels; rise of the note's own overtones, dB (10/50/90 %)"); print("  at moments with no note: ",np.round(np.percentile(v[rn,0],[10,50,90]),1),rn.sum())
    for a,b in ((0,.06),(.06,.1),(.1,.2),(.2,.5),(.5,99)): s=~rn&(v[:,2]>=a)&(v[:,2]<b); s.any() and print("  length %.2f-%.2f: "%(a,b),np.round(np.percentile(v[s,0],[10,50,90]),1),s.sum(),"notes, rising under 3 dB: %.0f %%"%(100*(v[s,0]<3).mean()))
