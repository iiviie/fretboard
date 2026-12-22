"""What each blocker costs: replace one step at a time with the reference's answer."""
import sys; sys.path.insert(0,".")
import pickle,numpy as np,soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from video_tabs import ear,eye
from video_tabs.finger import assign
from video_tabs.notes import *
def near(ns,r,tol=.08):
    return [min((x for x in r if abs(x["t"]-n["t"])<=tol and x["midi"]==n["midi"]),key=lambda x:abs(x["t"]-n["t"]),default=None) for n in ns]
def f(k):
    y,sr=sf.read(DATA/f"sep/megaguitar/{k}/guitar.wav"); y=y.mean(1) if y.ndim>1 else y
    r=load(DATA/f"ref/{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"]); d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb"))
    n=ear.transcribe(y.astype("float32"),sr,"models/ear-b1.onnx"); T=lambda x:score(r,x,span=sp)["tab"]["f"]; o={}
    o["notes"]=score(r,n,span=sp)["note"]["f"]
    R=eye.number_frets(d,[dict(x) for x in n],top=60); o["now"]=T(R[0][7]); q=max(R,key=lambda q:T(q[7])); o["best numbering"]=T(q[7]); o["its rank"]=R.index(q)+1
    # a hand that is exactly where the reference's frets are
    t=np.array([x["t"] for x in r]); fr=np.array([x["fret"] for x in r],float); N=int(r[-1]["off"]*eye.watch.FPS)+20; h=np.full((N,2),np.nan)
    for i in range(N):
        w=fr[(np.abs(t-i/eye.watch.FPS)<.35)&(fr>0)]
        if len(w): h[i]=np.percentile(w,[15,85])
    o["true hand"]=T(assign([dict(x) for x in n],eye.seer(h)))
    rn=[dict(t=x["t"],off=x["off"],midi=x["midi"],how="pick",conf=1.) for x in r]
    Q=eye.number_frets(d,rn,top=60); o["true notes"]=T(Q[0][7]); o["true notes+best numbering"]=max(T(q[7]) for q in Q)
    return k,o
if __name__=="__main__":
    K=("killshot","reflections","zeher_yt","zeher_ig")
    with ProcessPoolExecutor(4) as ex: R=list(ex.map(f,K))
    for a in R[0][1]: print("%-28s"%a,*["%6.2f"%o[a] for _,o in R]," mean %.2f"%np.mean([o[a] for _,o in R]))
