"""The final exam: EGSet12 (12 electric guitar pieces, exact labels, never trained or tuned on) made to look like reels: an amp chain that
exists only here, a real reel's backing, AAC, our separator.   -> data/ref/egNN.json, data/sep/megaguitar/egNN/guitar.wav"""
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
    B=backings(); r=np.random.default_rng(12)
    for i in range(1,13):
        k=f"eg{i:02d}"; j=json.loads((D/f"{i:02d}.jams").read_text()); N=[]; s=5; A=[a for a in j["annotations"] if a["namespace"]=="note_midi"]
        for a in sorted(A,key=lambda a:int(a["annotation_metadata"]["data_source"])):
            q=int(a["annotation_metadata"]["data_source"]); N+=[(o["time"],o["time"]+o["duration"],int(round(o["value"])),q) for o in a["data"]]
        lows=[min([n[2] for n in N if n[3]==q],default=99) for q in range(6)]; print(k,"lowest per string",lows,end=" ")
        y,sr=sf.read(D/f"{i:02d}.wav",dtype="float32",always_2d=True); y=resample_poly(y.mean(1),147,160); g=rig(y,(i-1)%3); g=g/np.sqrt((g**2).mean()); b=None
        while b is None:
            f=B[r.integers(len(B))]; n=sf.info(f).frames
            if n<len(g): continue
            x,_=sf.read(f,start=int(r.integers(0,n-len(g)+1)),frames=len(g),dtype="float32",always_2d=True); e=np.sqrt((x**2).mean()); b=x/e if e>.01 else None
        m=g[:,None]+b*10**(-3/20); m=np.tanh(m/np.abs(m).max()*1.2); o=DATA/f"sep/megaguitar/{k}"; o.mkdir(parents=True,exist_ok=True); st=split(m.astype("float32"),o)
        sf.write(o/"guitar.wav",st,SR) if isinstance(st,np.ndarray) else None
        json.dump(dict(source="egset12",rig=(i-1)%3,notes=[dict(t=t,off=z,midi=p,string=5-q,fret=p-OPEN[5-q]) for t,z,p,q in sorted(N)]),open(DATA/f"ref/{k}.json","w")); print("rig",(i-1)%3,len(N),"notes",flush=True)
