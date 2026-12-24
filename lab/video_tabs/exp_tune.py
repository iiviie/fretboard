"""Is this guitar tuned down? A clip in standard tuning with its notes moved by k semitones is what a guitar tuned by k would sound like, with the same picture: every clip with known tuning tests every tuning.
python exp_tune.py table      each clip, camera, numbering: what the picture says, and what the fingering costs with the notes moved by -4..4        data/judge/tune.pkl
python exp_tune.py            how often the tuning is found, left out by song"""
import sys,os,json,pickle,time,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","1"); import numpy as np
from video_tabs import number,eye,watch; from video_tabs.notes import DATA
SHIFT=range(-4,5); OUTF=DATA/"judge/tune.pkl"
def table(heard,seen):
    """[per camera: [per numbering: (total without the notes' cost, [cost at each shift], ladder)]], and how many notes each camera has"""
    o=[]
    for idx,d in seen:
        if "sharp" not in d or d["sharp"] is None: continue
        at={int(f):i for i,f in enumerate(idx)}; ns=[dict(x,t=at[int(x["t"]*watch.FPS)]/watch.FPS+(x["t"]*watch.FPS)%1/watch.FPS) for x in heard if int(x["t"]*watch.FPS) in at]
        if len(ns)<6: continue
        F=number.features(d,ns,d["sharp"]); R=[]
        if not F or max(f["ladder"] for f in F)<number.NECK: continue
        F=sorted(F,key=number.total)[:8]
        for f in F: s=eye.seer(f["hand"]); R.append((number.total(f)-number.W["cost"]*f["cost"],[eye.bill([dict(x,midi=x["midi"]+k) for x in ns],s)[0] for k in SHIFT],f["ladder"],tuple(f["law"])))
        o.append((len(ns),f["known"],R))
    return o
if __name__=="__main__" and sys.argv[1:]==["table"]:
    import guifir_tab as g; from guifir import labels; O=pickle.load(open(OUTF,"rb")) if OUTF.exists() else {}
    for k in labels("val"):
        if k in O: continue
        t=time.time(); n,seen,_,box=pickle.load(open(g.D/f"{k}.look.pkl","rb")); V=pickle.load(open(g.D/f"{k}.votes_new.pkl","rb"))
        for (_,d),v in zip(seen,V): d["eye"]=v
        O[k]=table(pickle.load(open(g.D/f"{k}.hear.pkl","rb"))[0][1],seen); pickle.dump(O,open(OUTF,"wb")); print(k,len(O[k]),"%.0f s"%(time.time()-t),flush=True)
    for f in sorted((DATA/"seen3").glob("*.pkl")):
        k="reel "+f.stem
        if k in O: continue
        t=time.time(); n,seen,_=pickle.load(open(f,"rb")); h=DATA/f"heard7/{f.stem}.pkl"; h=h if h.exists() else DATA/f"heard6/{f.stem}.pkl"; O[k]=table(sorted((x for _,ns in pickle.load(open(h,"rb"))[0] for x in ns),key=lambda x:x["t"]),seen); pickle.dump(O,open(OUTF,"wb")); print(k,len(O[k]),"%.0f s"%(time.time()-t),flush=True)
