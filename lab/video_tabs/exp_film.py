"""The four filmed clips from the kept studies and notes (data/judge/<VOICED>, voiced3.pkl), numbered, joined and fingered exactly as tab.py does it.
python exp_film.py [loose]        loose: the straightened neck as it was before 2026-12-24, when its frames were often not laid on each other"""
import os,sys,pickle,warnings; os.environ["OMP_NUM_THREADS"]="1"; warnings.simplefilter("ignore"); import cv2,numpy as np
from concurrent.futures import ProcessPoolExecutor
import tab; from video_tabs import follow, sharp; from video_tabs.notes import *
def old_ridge(g): g=g.astype("float32"); m=cv2.blur(g,(31,31)); s=np.sqrt(cv2.blur((g-m)**2,(61,61)))+4; return np.clip((g-m)/s,-3,3)
def one(k):
    follow.threads(1); tab.VOICE=float(os.environ.get("VOICE",tab.VOICE)); F=np.load(DATA/f"cache/{k}.frames.npy"); d=pickle.load(open(DATA/f"cache/{k}.eye.pkl","rb")); ns=[{**x,"how":x.get("how","pick")} for x in pickle.load(open(DATA/"judge"/os.environ.get("VOICED","voiced3.pkl"),"rb"))[k]]
    if "loose" in sys.argv: sharp.ridge=old_ridge
    T,V,_,r=sharp.stack(F,d); d["sharp"]=sharp.picture(T,V,d["strip"]); cv2.imwrite(str(DATA/f"necks/film_{k}.sharp.png"),d["sharp"]); n=len(d["joints"]); seen=[(np.arange(n),d)]
    if "eye" in sys.argv: from video_tabs import find; d["eye"]=find.votes(F,d)
    R=load(DATA/f"ref/{k}.json")["notes"]; sp=(R[0]["t"]-.1,R[-1]["off"]); done,hand,cams,_=tab.join([("",ns)],n,seen); return k,score(R,done[0],span=sp),cams,tab.said(done,seen,cams),int((r>0).sum()),len(r)
if __name__=="__main__":
    with ProcessPoolExecutor(1,max_tasks_per_child=1) as ex: R=list(ex.map(one,("killshot","reflections","zeher_yt","zeher_ig")))
    for k,s,c,q,a,b in R: print("%-12s notes %.3f tab %.3f  %s, sure of %.2f, seen %.2f | %d of %d frames laid on each other | %s"%(k,s["note"]["f"],s["tab"]["f"],*q,a,b,[{v:x[v] for v in ("law","chance","wires","no_neck") if v in x} for x in c]))
    print("mean notes %.3f tab %.3f"%tuple(np.mean([s[v]["f"] for _,s,*_ in R]) for v in ("note","tab")))
