"""The final exam: EGSet12 (12 electric guitar pieces, exact labels, never trained or tuned on) made to look like reels: every piece through
all three settings of an amp chain that exists only here, over reels no training take uses, AAC, our separator.
-> data/ref/egNNr.json, data/sep/megaguitar/egNNr/guitar.wav   (r = 0 clean, 1 crunch, 2 high gain)   python make_exam.py FIRST LAST"""
import json,subprocess,numpy as np,soundfile as sf,tempfile
from pathlib import Path
from scipy.signal import butter,sosfilt,iirpeak,lfilter,resample_poly
from make_split import backings,split,SR; from video_tabs.notes import DATA,OPEN
D=Path.home()/"datasets/egset12"
def rig(y,gain):
    """0 clean, 1 crunch, 2 high gain: two triode-like stages, a tone stack with a scooped middle, a 12-inch speaker"""
    y=y/(np.percentile(np.abs(y),99.9)+1e-9); hp=lambda x,f,n=1:sosfilt(butter(n,f,"high",fs=SR,output="sos"),x); lp=lambda x,f,n=1:sosfilt(butter(n,f,"low",fs=SR,output="sos"),x)
    if gain:
        x=resample_poly(hp(y,(90,160)[gain-1]),4,1)
        for g,b in ((3.5,.12),(2.,-.2)) if gain==1 else ((14,.15),(7,-.25),(3,.1)): x=g*x+b; x=np.where(x>0,1-np.exp(-np.abs(x)),-np.tanh(np.abs(x))*.85); x=x-x.mean()
        y=resample_poly(x,1,4)
    b,a=iirpeak(2700,1.3,fs=SR); c,d=iirpeak(500,.8,fs=SR); y=y+1.1*lfilter(b,a,y)-(.45 if gain==2 else .15)*lfilter(c,d,y); return hp(lp(y,4600,4),85,2)
if __name__=="__main__":
    import sys; B=backings(exam=True); print(len(B),"held-out backings",flush=True)
    for i in range(int(sys.argv[1]),int(sys.argv[2])+1):
        j=json.loads((D/f"{i:02d}.jams").read_text()); N=[]
        for a in (a for a in j["annotations"] if a["namespace"]=="note_midi"): q=int(a["annotation_metadata"]["data_source"]); N+=[(o["time"],o["time"]+o["duration"],int(round(o["value"])),q) for o in a["data"]]
        y,sr=sf.read(D/f"{i:02d}.wav",dtype="float32",always_2d=True); y=resample_poly(y.mean(1),147,160); r=np.random.default_rng(1200+i); M=[]; W=[]
        for g in range(3):
            x=rig(y,g); x=x/np.sqrt((x**2).mean()); b=None
            while b is None:
                f=B[r.integers(len(B))]; n=sf.info(f).frames
                if n<len(x): continue
                z,_=sf.read(f,start=int(r.integers(0,n-len(x)+1)),frames=len(x),dtype="float32",always_2d=True); e=np.sqrt((z**2).mean()); b=z/e if e>.01 else None
            m=x[:,None]+b*10**(-3/20); M.append(np.tanh(m/np.abs(m).max()*1.2)); W.append(Path(f).parent.name)
        n=len(y); S=split(np.concatenate(M).astype("float32"),DATA/f"sep/megaguitar/eg{i:02d}_all")       # one call for the three, it is faster
        for g in range(3):
            k=f"eg{i:02d}{g}"; o=DATA/f"sep/megaguitar/{k}"; o.mkdir(parents=True,exist_ok=True); sf.write(o/"guitar.wav",S[g*n:(g+1)*n],SR)
            (DATA/f"ref/{k}.json").write_text(json.dumps(dict(source="egset12",rig=g,backing=W[g],notes=[dict(t=t,off=z,midi=p,string=5-q,fret=p-OPEN[5-q]) for t,z,p,q in sorted(N)])))
        print(i,len(N),"notes",W,flush=True)
