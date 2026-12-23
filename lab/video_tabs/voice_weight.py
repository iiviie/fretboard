"""How much say should string sound have next to the camera, and without one?   python voice_weight.py hear | sweep"""
import os; os.environ["OMP_NUM_THREADS"]="1"
import sys,pickle,numpy as np,soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from video_tabs import hear,finger; from video_tabs.eye import number_frets; from video_tabs.finger import assign; from video_tabs.notes import *
K=("killshot","reflections","zeher_yt","zeher_ig"); F=DATA/"judge/voiced.pkl"
def calibrate(ns,seen,l2=.02):
    """one correction per string, so that this song's string sounds agree with the strings the camera chose: a bright guitar makes every string sound like the next thinner one"""
    from scipy.optimize import minimize
    P=[(np.asarray(n["voice"]),q["string"]) for n,q in zip(ns,seen) if q.get("string") is not None]
    if len(P)<12: return np.zeros(6)
    V=np.stack([v for v,_ in P]); s=np.array([x for _,x in P]); ok=V>np.log(.0201); V=np.where(ok,V,-9.)
    def f(b): z=V+b; z=z-z.max(1,keepdims=True); return float((np.log(np.exp(z).sum(1))-z[np.arange(len(s)),s]).mean()+l2*(b**2).sum())
    return minimize(f,np.zeros(6),method="L-BFGS-B").x
def one(a):
    k,ns,w,cal=a
    if cal:
        finger.W["voice"]=0.; R=number_frets(pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")),[{**x,"how":x.get("how","pick")} for x in ns]); b=calibrate(ns,R[0][7]); ns=[{**n,"voice":np.asarray(n["voice"])+b} for n in ns]
    finger.W["voice"]=w; r=load(DATA/f"ref/{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"]); n=[{**x,"how":x.get("how","pick")} for x in ns]; b=score(r,assign([dict(x) for x in n]),span=sp)["tab"]["f"]; R=number_frets(pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")),[dict(x) for x in n]); s=score(r,R[0][7],span=sp); return k,w,b,s["tab"]["f"],s["note"]["f"],R[1][0]-R[0][0]
if __name__=="__main__":
    if sys.argv[1]=="hear":
        O={}
        for k in K: y,sr=sf.read(DATA/f"sep/megaguitar/{k}/guitar.wav",dtype="float32"); y=y.mean(1) if y.ndim>1 else y; n=hear.transcribe(y,sr,sorted((DATA/"models/live").glob("*.pth")))[0]; O[k]=hear.voices(n,y,sr,str(DATA/"models/live/tab.pt"))
        pickle.dump(O,open(F,"wb")); print({k:len(v) for k,v in O.items()})
    else:
        O=pickle.load(open(F,"rb")); W=[0,.03,.06,.1,.15,.25,.5,1.2]
        with ProcessPoolExecutor(3) as ex: R=[(*r,c) for c in (0,1) for r in ex.map(one,[(k,O[k],w,c) for w in W for k in K])]
        print("weight | sound only: "+" ".join("%-11s"%k for k in K)+" mean | with video: "+" ".join("%-11s"%k for k in K)+" mean | numbering margins")
        for c in (0,1):
          print("-- each song calibrates its string sound by the camera" if c else "-- string sound as it is")
          for w in W: q=[r for r in R if r[1]==w and r[6]==c]; print("%5.2f  |             "%w+" ".join("%-11.2f"%r[2] for r in q)+" %.3f |             "%np.mean([r[2] for r in q])+" ".join("%-11.2f"%r[3] for r in q)+" %.3f |"%np.mean([r[3] for r in q])," ".join("%.2f"%r[5] for r in q))
