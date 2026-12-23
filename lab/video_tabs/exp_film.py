"""The four filmed clips with the old and the new numbering, same notes (data/judge/voiced.pkl), as tab.py joins them.   python exp_film.py"""
import os,sys,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
from video_tabs import hear,finger,views,sharp,watch; from video_tabs.notes import *
def join(seen,n,ns):
    fresh=lambda:[[dict(x) for x in ns]]; finger.W["voice"]=0.; done,hand,cams=views.fuse(seen,n,fresh()); on=lambda x:0<=int(x["t"]*watch.FPS)<len(hand) and np.isfinite(hand[int(x["t"]*watch.FPS)]).all(); K=[bool(cams) and on(x) for x in ns]
    if any(x.get("voice") is not None for x in ns):
        ok=hear.calibrate(ns,done[0],K)
        for x,k in zip(ns,K): x["voice"]=x["voice"]*(1. if k else 3.3 if ok else 8.)
        finger.W["voice"]=.15; done,hand,cams=views.fuse(seen,n,fresh())
    return done[0],cams
def one(a):
    k,new=a; cv2.setNumThreads(1); F=np.load(DATA/f"cache/{k}.frames.npy",mmap_mode="r"); d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); ns=[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge"/os.environ.get("VOICED","voiced.pkl"),"rb"))[k]]
    if new: F=np.asarray(F); T,V,_,r=sharp.stack(F,d); d["sharp"]=sharp.picture(T,V,d["strip"]); cv2.imwrite(str(DATA/f"necks/film_{k}.sharp.png"),d["sharp"])
    r=load(DATA/f"ref/{k}.json")["notes"]; sp=(r[0]["t"]-.1,r[-1]["off"]); n=len(d["joints"]); o,c=join([(np.arange(n),d)],n,ns); return k,new,score(r,o,span=sp)["tab"]["f"],c
if __name__=="__main__":
    K=("killshot","reflections","zeher_yt","zeher_ig")
    with ProcessPoolExecutor(3) as ex: R=list(ex.map(one,[(k,v) for v in (False,True) for k in K]))
    for k,v,f,c in R: print("%-12s %s tab %.3f  %s"%(k,"new" if v else "old",f,[{q:x[q] for q in ("law","margin","dots","wires","sure","no_neck") if q in x} for x in c]))
    print("mean old %.3f new %.3f"%tuple(np.mean([f for _,v,f,_ in R if v==w]) for w in (False,True)))
