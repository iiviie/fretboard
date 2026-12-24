"""Can the fingertips tell a guitar tuned down? For every clip numbered beyond doubt: the notes fingered as heard and moved by k semitones, and where each fret then lies between the lowest and highest finger.
python exp_tune_hand.py table | python exp_tune_hand.py"""
import sys,os,pickle,time,warnings; warnings.simplefilter("ignore"); os.environ.setdefault("OMP_NUM_THREADS","1"); import numpy as np
import tab; from video_tabs import watch,eye,finger; from video_tabs.notes import DATA
OUTF=DATA/"judge/tune_hand.pkl"; K=range(-3,4)
def one(heard,n,seen):
    done,hand,cams,_=tab.join(heard,n,seen); good=[c for c in cams if not c.get("no_neck")]
    if not good: return None
    on={int(f) for c in good if c["sure"] for f in seen[c["camera"]][0]}; R={}; finger.W["voice"]=0.
    for k in K:
        o=[]
        for _,ns in heard:
            a=finger.assign([dict(x,midi=x["midi"]+k,voice=None) for x in ns],eye.seer(hand))
            for x in a:
                i=int(round((x["t"]+.03)*watch.FPS))
                if i in on and i<len(hand) and np.isfinite(hand[i]).all(): o.append((x["t"],x["midi"],-1 if x.get("fret") is None else x["string"],-1 if x.get("fret") is None else x["fret"],*hand[i]))
        R[k]=np.array(o)
    return dict(notes=R,sure=all(c["sure"] for c in good),cams=len(good))
if sys.argv[1:]==["table"]:
    import guifir_tab as g; from guifir import labels; O=pickle.load(open(OUTF,"rb")) if OUTF.exists() else {}; J=[("val "+k,k) for k in labels("val")]+[("reel "+f.stem,f) for f in sorted((DATA/"seen3").glob("*.pkl"))]
    for name,k in J:
        if name in O: continue
        t=time.time()
        if name[:3]=="val":
            n,seen,_,_=pickle.load(open(g.D/f"{k}.look.pkl","rb")); h=[(a,b) for a,b,_ in pickle.load(open(g.D/f"{k}.hear.pkl","rb"))]
            for (_,d),v in zip(seen,pickle.load(open(g.D/f"{k}.votes_new.pkl","rb"))): d["eye"]=v
        else: n,seen,_=pickle.load(open(k,"rb")); h=DATA/f"heard7/{k.stem}.pkl"; h=pickle.load(open(h if h.exists() else DATA/f"heard6/{k.stem}.pkl","rb"))[0]
        O[name]=one(h,n,seen); pickle.dump(O,open(OUTF,"wb")); print(name,"%.0f s"%(time.time()-t),flush=True)
